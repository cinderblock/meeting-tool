import { createPasskeyAuth } from "@meeting/accounts";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./db/schema.ts";
import { linkStore } from "./links.ts";

function required(env: Env, key: "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL") {
  const value = env[key];
  if (!value) {
    throw new Error(
      `${key} is not set. Copy .dev.vars.example to .dev.vars for local development.`,
    );
  }
  return value;
}

/**
 * Passkey accounts on D1 (`@meeting/accounts`), with this host's registration
 * links, whose invites grant a role in one meeting (./links.ts).
 *
 * Built per request, since Workers hand bindings to each request; construction
 * is cheap.
 */
export function createAuth(env: Env) {
  const db = drizzle(env.DB, { schema });
  return createPasskeyAuth({
    db,
    schema,
    appName: "SV DSA meetings",
    baseURL: required(env, "BETTER_AUTH_URL"),
    secret: required(env, "BETTER_AUTH_SECRET"),
    links: linkStore(db),
  });
}

export type { Session } from "@meeting/accounts";
