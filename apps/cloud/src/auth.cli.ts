/**
 * Only for `bun run auth:schema`: the better-auth CLI reads this file to
 * generate the Drizzle tables. The options must match `createAuth` in
 * ./auth.ts (the plugins decide which tables exist); the database here is a
 * stand-in that is never queried.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";

export const auth = betterAuth({
  database: drizzleAdapter({}, { provider: "sqlite" }),
  plugins: [magicLink({ sendMagicLink: async () => {} })],
});
