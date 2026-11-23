import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./db/schema.ts";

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
 * better-auth on D1, signing in by emailed magic link. Built per request,
 * since Workers hand bindings to each request; construction is cheap.
 *
 * No email sender is chosen yet (plan question 17), so outside development a
 * sign-in attempt fails loudly rather than silently sending nothing.
 */
export function createAuth(env: Env) {
  return betterAuth({
    secret: required(env, "BETTER_AUTH_SECRET"),
    baseURL: required(env, "BETTER_AUTH_URL"),
    database: drizzleAdapter(drizzle(env.DB, { schema }), {
      provider: "sqlite",
      schema,
    }),
    plugins: [
      magicLink({
        async sendMagicLink({ email, url }) {
          if (env.DEV_PRINT_MAGIC_LINKS === "true") {
            console.log(`\n  Sign-in link for ${email}:\n  ${url}\n`);
            return;
          }
          throw new Error(
            "No email sender is configured, so sign-in links can't be sent.",
          );
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = NonNullable<
  Awaited<ReturnType<Auth["api"]["getSession"]>>
>;
