import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "./db/schema.ts";
import { applyGrant, openLink, placeholderEmail, useLink } from "./links.ts";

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
 * What the register page sends as the passkey ceremony's `context`: the
 * registration link's token, and the name typed for a new account.
 */
const RegistrationContext = v.object({
  token: v.pipe(v.string(), v.minLength(20), v.maxLength(200)),
  name: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(80))),
});

function parseContext(context: string | null | undefined) {
  let data: unknown;
  try {
    data = JSON.parse(context ?? "");
  } catch {
    data = null;
  }
  const result = v.safeParse(RegistrationContext, data);
  if (!result.success)
    throw new APIError("BAD_REQUEST", {
      message: "Open your registration link again.",
    });
  return result.output;
}

const linkGone = () =>
  new APIError("BAD_REQUEST", {
    message:
      "This link was already used, has expired, or isn't complete. Ask for a new one.",
  });

/**
 * better-auth on D1. Accounts have passkeys and nothing else: no passwords and
 * no email. An account is made only through a registration link (see
 * ./links.ts): the passkey plugin's passkey-first registration takes the
 * link's token as its `context`, checks it before the ceremony, and uses it up
 * after, creating the account and applying any officer role it grants.
 *
 * Built per request, since Workers hand bindings to each request; construction
 * is cheap.
 */
export function createAuth(env: Env) {
  const baseURL = required(env, "BETTER_AUTH_URL");
  const db = drizzle(env.DB, { schema });
  return betterAuth({
    appName: "SV DSA meetings",
    secret: required(env, "BETTER_AUTH_SECRET"),
    baseURL,
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    plugins: [
      passkey({
        rpID: new URL(baseURL).hostname,
        rpName: "SV DSA meetings",
        origin: new URL(baseURL).origin,
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
        registration: {
          requireSession: false,
          // Before the ceremony, with no session: whose passkey this will be.
          async resolveUser({ context }) {
            const { token, name } = parseContext(context);
            const link = await openLink(db, token);
            if (!link) throw linkGone();
            if (link.kind === "device") {
              const [account] = await db
                .select({ name: schema.user.name })
                .from(schema.user)
                .where(eq(schema.user.id, link.userId))
                .limit(1);
              if (!account) throw linkGone();
              return { id: link.userId, name: account.name };
            }
            if (!name)
              throw new APIError("BAD_REQUEST", {
                message: "Enter your name.",
              });
            return { id: link.userId, name };
          },
          // After the passkey checks out: use the link up, make the account.
          async afterVerification({ ctx, user, context }) {
            const { token, name } = parseContext(context);
            // A device already signed in registers for its own account, not the link's.
            if ((await openLink(db, token))?.userId !== user.id)
              throw new APIError("BAD_REQUEST", {
                message:
                  "This device is signed in to another account. Sign out first, or accept the invite instead.",
              });
            const link = await useLink(db, token, user.id);
            if (!link) throw linkGone();
            if (link.kind === "invite") {
              await ctx.context.internalAdapter.createUser(
                {
                  id: link.userId,
                  name: name || link.name || "Member",
                  email: placeholderEmail(link.userId),
                  emailVerified: false,
                },
                { method: "registration-link" },
              );
            }
            await applyGrant(db, link, link.userId);
            return { userId: link.userId };
          },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = NonNullable<
  Awaited<ReturnType<Auth["api"]["getSession"]>>
>;
