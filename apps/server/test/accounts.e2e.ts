/**
 * Passkey accounts on the self-hosted server, end to end: the operator's
 * `invite` command, registration in a real (headless) browser with a virtual
 * authenticator, the officer console opened with an account, invites, role
 * changes, removal and a second device.
 *
 *   bun run test:accounts     (at the repo root; builds the web app first)
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import type {
  AccountInfo,
  AccountMeetings,
  IssuedLink,
  OfficerList,
  PairResponse,
} from "@meeting/core";
import { startServer } from "../src/app.ts";
import { dirAssets } from "../src/web.ts";
import { Client } from "./helpers.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const DATA = mkdtempSync(join(tmpdir(), "meeting-accounts-e2e-"));

// A passkey is bound to the hostname, so the address is fixed before start.
const probe = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(),
});
const PORT = probe.port!;
probe.stop(true);
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `http://127.0.0.1:${PORT}`;

const app = startServer({
  dataDir: DATA,
  port: PORT,
  hostname: "127.0.0.1",
  publicUrl: ORIGIN,
  web: dirAssets(join(ROOT, "apps/web/dist")),
  tunnel: { ignorePath: true },
});

let browser: Browser;
beforeAll(async () => {
  for (const channel of ["chrome", "msedge", "chromium"]) {
    try {
      browser = await chromium.launch({ channel, headless: true });
      return;
    } catch {}
  }
  throw new Error("No Chrome, Edge or Chromium found");
});
afterAll(async () => {
  await browser?.close();
  app.stop();
  rmSync(DATA, { recursive: true, force: true });
});

/** The server's own command line, against this test's data. */
function cli(...args: string[]): string {
  const run = spawnSync(
    "bun",
    ["apps/server/src/main.ts", ...args, "--data", DATA],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, MEETING_PUBLIC_URL: ORIGIN },
    },
  );
  if (run.status !== 0)
    throw new Error(
      `meeting-server ${args.join(" ")}:\n${run.stdout}\n${run.stderr}`,
    );
  return run.stdout;
}

async function call<T>(
  path: string,
  init: { cookie?: string; body?: unknown; method?: string } = {},
) {
  const res = await fetch(`${BASE}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      origin: ORIGIN,
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...(init.body === undefined
        ? {}
        : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: res.status, data: (await res.json()) as T };
}

async function cookieOf(context: BrowserContext) {
  return (await context.cookies(ORIGIN))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

/** Opens a registration link with its own virtual authenticator and makes the passkey. */
async function register(url: string, name: string | null) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  if (name !== null) await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Create a passkey" }).click();
  const shown = page.locator(".error, .banner");
  await Promise.race([
    page.waitForURL(/\/meetings$/),
    shown
      .first()
      .waitFor()
      .then(async () => {
        throw new Error(
          `Registering ${name}: ${await shown.first().textContent()} ${errors.join(" | ")}`,
        );
      }),
  ]);
  const cookie = await cookieOf(context);
  const me = await call<AccountInfo | null>("/api/accounts/me", { cookie });
  if (!me.data) throw new Error(`No session after registering ${name}`);
  return { page, context, cookie, id: me.data.id };
}

const linkIn = (out: string) => out.match(/https?:\/\/\S+\/register#\S+/)![0];

test("officers sign in with passkeys and run the server's meetings", async () => {
  // The operator's command makes the first chair.
  const chair = await register(
    linkIn(cli("invite", "--name", "Chair Person")),
    "Chair Person",
  );
  const mine = await call<AccountMeetings>("/api/accounts/meetings", {
    cookie: chair.cookie,
  });
  expect(mine.data.host).toBe("server");
  expect(mine.data.meetings).toMatchObject([
    {
      id: app.hub.state.id,
      role: "chair",
      base: "",
      officersPath: "/api/accounts",
    },
  ]);

  // From the account page to the console, which opens with the account.
  await chair.page.getByRole("link", { name: "Officer console" }).click();
  await chair.page.waitForURL(/\/chair$/);
  await chair.page.waitForFunction(() =>
    localStorage.getItem("meeting.officerToken"),
  );
  expect(app.host.listDevices().some((d) => d.name === "Chair Person")).toBe(
    true,
  );

  // The chair invites a facilitator, who opens a console of their own.
  const invite = await call<IssuedLink>("/api/accounts/invites", {
    cookie: chair.cookie,
    body: { name: "Dee", role: "facilitator" },
  });
  expect(invite.status).toBe(200);
  const dee = await register(invite.data.url, "Dee");
  const paired = await call<PairResponse>("/api/pair", {
    cookie: dee.cookie,
    body: {},
  });
  expect(paired.data.role).toBe("facilitator");
  const deeConsole = await Client.connect(BASE, paired.data.token);
  expect(deeConsole.welcome?.viewer).toMatchObject({
    kind: "officer",
    role: "facilitator",
  });

  // A role change ends the console Dee has open; the next one has the new role.
  const promoted = await call<OfficerList>("/api/accounts/officers", {
    cookie: chair.cookie,
    body: { userId: dee.id, role: "chair" },
  });
  expect(promoted.data.officers.find((o) => o.userId === dee.id)?.role).toBe(
    "chair",
  );
  await Bun.sleep(100);
  expect(deeConsole.revoked).not.toBeNull();
  expect(
    (await Client.connect(BASE, paired.data.token)).welcome?.tokenRejected,
  ).toBe(true);
  expect(
    (await call<PairResponse>("/api/pair", { cookie: dee.cookie, body: {} }))
      .data.role,
  ).toBe("chair");

  // Removed, Dee can't open the console and runs no meetings.
  await call("/api/accounts/officers", {
    cookie: chair.cookie,
    method: "DELETE",
    body: { userId: dee.id },
  });
  expect(
    (await call("/api/pair", { cookie: dee.cookie, body: {} })).status,
  ).toBe(403);
  expect(
    (
      await call<AccountMeetings>("/api/accounts/meetings", {
        cookie: dee.cookie,
      })
    ).data.meetings,
  ).toEqual([]);

  // A chair can't demote or remove themselves.
  expect(
    (
      await call("/api/accounts/officers", {
        cookie: chair.cookie,
        body: { userId: chair.id, role: "facilitator" },
      })
    ).status,
  ).toBe(409);

  // A second device for the chair, from a link the chair makes.
  const deviceLink = await call<IssuedLink>("/api/accounts/me/device-link", {
    cookie: chair.cookie,
    body: {},
  });
  const laptop = await register(deviceLink.data.url, null);
  expect(laptop.id).toBe(chair.id);

  // Signing out, and back in with the passkey.
  await chair.page.goto(`${ORIGIN}/meetings`);
  await chair.page.getByRole("button", { name: "Sign out" }).click();
  await chair.page
    .getByRole("button", { name: "Sign in with a passkey" })
    .click();
  await chair.page.getByRole("heading", { name: "Meetings" }).waitFor();
  const again = await call<AccountInfo | null>("/api/accounts/me", {
    cookie: await cookieOf(chair.context),
  });
  expect(again.data?.id).toBe(chair.id);

  // The operator's list shows who's who, for `invite --device`.
  const listed = cli("accounts");
  expect(listed).toContain(`${chair.id}  chair  Chair Person`);
  expect(listed).toContain(`${dee.id}  (not an officer)  Dee`);
}, 120_000);
