import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEVICE_TTL_MS, INVITE_TTL_MS } from "@meeting/accounts";
import { accountsDb, Links, Officers } from "./accounts.ts";
import { startServer } from "./app.ts";
import { HostDb } from "./hostdb.ts";
import { lanUrls, ProxyTrust } from "./net.ts";
import type { WebAssets } from "./web.ts";

export interface Build {
  /** The web app: `--web <dir>` if given, else this build's own copy. */
  findWeb(dir: string | undefined): WebAssets | null;
  /** Where meetings are kept unless `--data` says otherwise. */
  defaultData: string;
  version: string;
}

/**
 * A fixed public address: HTTPS, since phones only get HTTPS, or plain HTTP to
 * localhost for development (browsers treat it as secure, so passkeys work).
 */
function publicUrlOption(value: string | undefined): string | null {
  const url = value?.replace(/\/$/, "") ?? null;
  if (
    url &&
    !url.startsWith("https://") &&
    !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)
  ) {
    console.error(
      "--public-url must be an https:// address: phones only get HTTPS.",
    );
    process.exit(2);
  }
  return url;
}

/** The host database, for the commands that work on the data folder directly. */
function openHost(data: string): HostDb {
  const dir = resolve(data);
  mkdirSync(dir, { recursive: true });
  return new HostDb(join(dir, "host.sqlite"));
}

const dataOption = (build: Build) => ({
  type: "string" as const,
  default: process.env.MEETING_DATA ?? build.defaultData,
});

const portOption = {
  type: "string" as const,
  default: process.env.MEETING_PORT ?? "7790",
};

const USAGE = `Usage:
  meeting-server [--data <dir>] [--port <n>] [--host <addr>] [--public-url <https://...>]
                 [--trusted-proxy <addr or CIDR>]... [--insecure-lan] [--web <dir>]
  meeting-server invite [--name <name>] [--role chair|facilitator] [--device <account id>]
  meeting-server accounts
  meeting-server health [--port <n>]

Run invite and accounts with the same --data and --public-url as the server
(or MEETING_DATA and MEETING_PUBLIC_URL). See the README.`;

/** The server's command line, shared by `bun src/main.ts` and the binary. */
export function main(build: Build) {
  const command = process.argv[2];
  if (command === "invite") return invite(build);
  if (command === "accounts") return listAccounts(build);
  if (command === "health") return health();
  if (command === "help" || command === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  serve(build);
}

/**
 * The operator's way in: a registration link, straight into the data folder.
 * That's how the first chair gets an account, and how someone locked out of
 * theirs gets a new passkey (`--device`). Prints the link once; only its hash
 * is stored.
 */
function invite(build: Build) {
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: {
      data: dataOption(build),
      "public-url": { type: "string", default: process.env.MEETING_PUBLIC_URL },
      name: { type: "string" },
      role: { type: "string", default: "chair" },
      device: { type: "string" },
    },
  });
  const publicUrl = publicUrlOption(values["public-url"]);
  if (!publicUrl) {
    console.error(
      "Accounts need the server's public address: --public-url or MEETING_PUBLIC_URL.",
    );
    process.exit(2);
  }
  const role = values.role;
  if (role !== "chair" && role !== "facilitator") {
    console.error("--role is chair or facilitator.");
    process.exit(2);
  }
  const host = openHost(values.data);
  const db = accountsDb(host);
  const links = new Links(db, new URL(publicUrl).origin);
  if (values.device) {
    const account = new Officers(db)
      .accounts()
      .find((a) => a.id === values.device);
    if (!account) {
      console.error(
        `No account ${values.device}. \`meeting-server accounts\` lists them.`,
      );
      process.exit(1);
    }
    const link = links.issue({
      kind: "device",
      userId: account.id,
      createdBy: null,
      ttlMs: DEVICE_TTL_MS,
    });
    printLink(`A new passkey for ${account.name}`, link);
  } else {
    const link = links.issue({
      kind: "invite",
      name: values.name ?? null,
      role,
      createdBy: null,
      ttlMs: INVITE_TTL_MS,
    });
    printLink(
      `Registration link for ${values.name ?? "a new officer"} (${role})`,
      link,
    );
  }
  host.close();
}

function printLink(what: string, link: { url: string; expiresAt: number }) {
  const until = new Date(link.expiresAt).toLocaleString(undefined, {
    timeZoneName: "short",
  });
  console.log(`\n${what}, valid until ${until}:\n\n  ${link.url}\n`);
}

/** Every account, with its id and role, for `invite --device`. */
function listAccounts(build: Build) {
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: { data: dataOption(build) },
  });
  const host = openHost(values.data);
  const accounts = new Officers(accountsDb(host)).accounts();
  host.close();
  if (accounts.length === 0) console.log("No accounts yet.");
  for (const a of accounts)
    console.log(`${a.id}  ${a.role ?? "(not an officer)"}  ${a.name}`);
}

/**
 * For a container's health check: exits 0 if the server on this machine
 * answers `/health`, 1 if not. The image has no shell or curl to do it.
 */
async function health() {
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: { port: portOption },
  });
  try {
    const res = await fetch(`http://127.0.0.1:${values.port}/health`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    process.exit(0);
  } catch (e) {
    console.error(`Unhealthy: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

/** `--trusted-proxy` entries, then `MEETING_TRUSTED_PROXIES` (comma-separated). */
function trustedProxies(flags: string[] | undefined): string[] {
  const fromEnv = (process.env.MEETING_TRUSTED_PROXIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...(flags ?? []), ...fromEnv];
}

function serve(build: Build) {
  const { values } = parseArgs({
    options: {
      data: dataOption(build),
      version: { type: "boolean", default: false },
      port: portOption,
      host: { type: "string", default: process.env.MEETING_HOST },
      "trusted-proxy": { type: "string", multiple: true },
      "public-url": { type: "string", default: process.env.MEETING_PUBLIC_URL },
      "insecure-lan": { type: "boolean", default: false },
      web: { type: "string" },
    },
  });

  if (values.version) {
    console.log(`meeting-server ${build.version}`);
    process.exit(0);
  }

  const publicUrl = publicUrlOption(values["public-url"]);
  const insecureLan = values["insecure-lan"];
  // Loopback only by default: other devices arrive through cloudflared or a
  // local HTTPS proxy, both of which connect from this machine.
  const hostname = values.host ?? (insecureLan ? "0.0.0.0" : "127.0.0.1");

  let trust: string[];
  try {
    trust = trustedProxies(values["trusted-proxy"]);
    new ProxyTrust(trust);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }

  const web = build.findWeb(values.web);
  if (!web)
    console.warn(
      "No built web app found (run `bun run build`): serving the API only.",
    );

  const app = startServer({
    dataDir: resolve(values.data),
    port: Number(values.port),
    hostname,
    publicUrl,
    insecureLan,
    trustedProxies: trust,
    web,
    onRecoveryCode(code) {
      const lines = [
        "RECOVERY CODE: shown once. Keep it in the password vault.",
        "",
        code,
        "",
        "It re-pairs a chair device if every officer device is lost.",
      ];
      const width = Math.max(...lines.map((l) => l.length));
      const bar = "─".repeat(width + 4);
      const box = [
        `┌${bar}┐`,
        ...lines.map((l) => `│  ${l.padEnd(width)}  │`),
        `└${bar}┘`,
      ];
      console.log(["", ...box.map((l) => `  ${l}`), ""].join("\n"));
    },
  });

  console.log(`Meeting server ${build.version} on port ${app.port}`);
  console.log(
    `  Host console (this machine only): http://localhost:${app.port}/host`,
  );
  if (publicUrl) console.log(`  Public: ${publicUrl}`);
  if (trust.length) console.log(`  Trusted proxies: ${trust.join(", ")}`);
  if (insecureLan) {
    for (const url of lanUrls(app.port))
      console.log(`  On the network (plain HTTP, development only): ${url}`);
  } else if (!publicUrl) {
    console.log(
      "  Phones need an HTTPS address: start the tunnel on the host console.",
    );
  }
  console.log(`  Data: ${resolve(values.data)}`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      app.stop();
      process.exit(0);
    });
  }
}
