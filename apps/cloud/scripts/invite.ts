/**
 * The operator's way in: issues a registration link straight into D1 with
 * wrangler, for whoever can deploy the Worker. That's how the first chair gets
 * an account, and how someone locked out of theirs gets a new passkey.
 *
 *   bun run invite -- --name "Ana Ruiz"                      a new account, locally
 *   bun run invite -- --env svdsa-test --name "Ana Ruiz"     on that deployment
 *   bun run invite -- --env svdsa-test --device <user id>    a new passkey for an account
 *
 * Locally, `--persist-to <dir>` picks wrangler's state directory, as `wrangler dev` does.
 *
 * Prints the link once; only its hash is stored.
 */
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import wrangler from "../wrangler.jsonc";
import {
  DEVICE_TTL_MS,
  INVITE_TTL_MS,
  registrationUrl,
} from "@meeting/accounts";
import { hashSecret, newId, newToken } from "../src/tokens.ts";

const { values } = parseArgs({
  options: {
    env: { type: "string" },
    name: { type: "string" },
    device: { type: "string" },
    "persist-to": { type: "string" },
  },
});

type Config = { vars: { BETTER_AUTH_URL: string } };
const config: Config = values.env
  ? ((wrangler as { env?: Record<string, Config> }).env?.[values.env] ??
    fail(`wrangler.jsonc has no env "${values.env}".`))
  : (wrangler as Config);
const origin = new URL(config.vars.BETTER_AUTH_URL).origin;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!values.device && !values.name?.trim())
  fail(
    "Give --name for a new account, or --device <user id> for a new passkey.",
  );

const quote = (s: string | null) =>
  s === null ? "NULL" : `'${s.replaceAll("'", "''")}'`;
const token = newToken();
const kind = values.device ? "device" : "invite";
const expiresAt = Date.now() + (values.device ? DEVICE_TTL_MS : INVITE_TTL_MS);
const sql = `INSERT INTO registration_link (id, token_hash, kind, user_id, name, expires_at) VALUES (${[
  quote(newId()),
  quote(await hashSecret(token)),
  quote(kind),
  quote(values.device ?? newId()),
  quote(values.name?.trim() || null),
  String(expiresAt),
].join(", ")});`;

// `bun x` with no shell, so the SQL reaches wrangler as one argument.
const args = [
  "x",
  "wrangler",
  "d1",
  "execute",
  "meeting-cloud",
  values.env ? "--remote" : "--local",
  ...(values.env ? ["--env", values.env] : []),
  ...(values["persist-to"] ? ["--persist-to", values["persist-to"]] : []),
  "--command",
  sql,
];
const run = spawnSync(process.execPath, args, {
  cwd: new URL("..", import.meta.url),
  stdio: ["inherit", "pipe", "inherit"],
});
if (run.status !== 0) {
  console.error(run.stdout?.toString());
  fail("wrangler couldn't write the link.");
}

console.log(
  `\n${kind === "device" ? "New-passkey" : "Registration"} link, valid until ${new Date(expiresAt).toLocaleString()}:\n\n  ${registrationUrl(origin, token)}\n`,
);
