import { describe, expect, test } from "bun:test";
import type { AccountInfo, RegistrationLinkInfo } from "@meeting/core";
import { INVITE_TTL_MS } from "@meeting/accounts";
import { accountsDb, Links } from "../src/accounts.ts";
import { bootTracked, post } from "./helpers.ts";

// The passkey ceremonies themselves need a browser: see accounts.e2e.ts.

const ORIGIN = "https://meeting.example";
const fromUs = { origin: ORIGIN };

function invite(app: ReturnType<typeof bootTracked>["app"], name = "Ana") {
  const links = new Links(accountsDb(app.host), ORIGIN);
  const { url } = links.issue({
    kind: "invite",
    name,
    role: "chair",
    createdBy: null,
    ttlMs: INVITE_TTL_MS,
  });
  return new URL(url).hash.slice(1);
}

describe("accounts on the server", () => {
  test("are off without a fixed public address", async () => {
    const { base } = bootTracked({ publicUrl: null });
    const res = await fetch(`${base}/api/accounts/me`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toContain(
      "--public-url",
    );
    const pair = await post(`${base}/api/pair`, {});
    expect(pair.status).toBe(400);
  });

  test("a registration link says what it's for, and starts a passkey", async () => {
    const { app, base } = bootTracked();
    const token = invite(app);
    expect(
      (await (await fetch(`${base}/api/accounts/me`)).json()) as AccountInfo,
    ).toBeNull();

    const info = await post(
      `${base}/api/accounts/links/info`,
      { token },
      fromUs,
    );
    expect(info.status).toBe(200);
    expect((await info.json()) as RegistrationLinkInfo).toMatchObject({
      kind: "invite",
      name: "Ana",
      grant: { role: "chair", meeting: null },
    });

    // better-auth on bun:sqlite: the options come back with a challenge it stored.
    const options = await post(
      `${base}/api/accounts/links/passkey-options`,
      { token, name: "Ana" },
      fromUs,
    );
    expect(options.status).toBe(200);
    const json = (await options.json()) as {
      challenge: string;
      rp: { id: string };
    };
    expect(json.challenge.length).toBeGreaterThan(20);
    expect(json.rp.id).toBe("meeting.example");

    const gone = await post(
      `${base}/api/accounts/links/info`,
      { token: "x".repeat(43) },
      fromUs,
    );
    expect(gone.status).toBe(404);
  });

  test("changes need our origin and a session", async () => {
    const { base } = bootTracked();
    expect((await post(`${base}/api/accounts/me/device-link`, {})).status).toBe(
      403,
    );
    expect(
      (await post(`${base}/api/accounts/me/device-link`, {}, fromUs)).status,
    ).toBe(401);
    expect(
      (
        await post(
          `${base}/api/accounts/invites`,
          { role: "facilitator" },
          fromUs,
        )
      ).status,
    ).toBe(401);
    expect((await post(`${base}/api/pair`, {})).status).toBe(403);
    expect((await post(`${base}/api/pair`, {}, fromUs)).status).toBe(401);
  });
});
