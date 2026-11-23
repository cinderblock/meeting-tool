/**
 * Only for `bun run auth:schema`: the better-auth CLI reads this file to
 * generate the Drizzle tables. The plugins must match `createAuth` in
 * ./auth.ts (they decide which tables exist); the database here is a stand-in
 * that is never queried.
 */
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

export const auth = betterAuth({
  database: drizzleAdapter({}, { provider: "sqlite" }),
  plugins: [passkey()],
});
