import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import * as v from "valibot";
import * as authSchema from "./auth-schema.ts";

/**
 * Accounts on either host: passkeys and nothing else (no passwords, no email).
 * An account is made only through a registration link. Each host keeps its own
 * links table, since the Cloudflare host's grant a role in one meeting and the
 * server's a role on the whole server; this package holds what they share, and
 * a {@link LinkStore} is the seam between them.
 */

export { authSchema };

export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
export const DEVICE_TTL_MS = 15 * 60_000;

/** better-auth needs an email per user; accounts here have none, so it's a reserved, unroutable one. */
export const placeholderEmail = (userId: string) => `${userId}@users.invalid`;

export const registrationUrl = (origin: string, token: string) =>
  `${origin}/register#${token}`;

/** What every host's registration link has. */
export interface LinkRecord {
  kind: "invite" | "device";
  /** For `device`, the account; for `invite`, the id the new account will have. */
  userId: string;
  /** The name the issuer gave an invite. */
  name: string | null;
}

/** A host's registration links: the only way to get an account. */
export interface LinkStore<L extends LinkRecord = LinkRecord> {
  /** The link if it's unused and unexpired; otherwise null. Doesn't use it up. */
  open(token: string): Promise<L | null>;
  /**
   * Uses the link up, in one statement that also checks it's still open, so two
   * devices racing on one link can't both succeed. Null if it wasn't open.
   */
  use(token: string, usedBy: string): Promise<L | null>;
  /** Gives the account whatever role the link grants, if any. */
  applyGrant(link: L, userId: string): Promise<void>;
  /** An existing account's name, for a `device` link. */
  accountName(userId: string): Promise<string | null>;
}

export interface PasskeyAuthOptions<L extends LinkRecord> {
  /** A Drizzle SQLite database holding {@link authSchema}'s tables. */
  db: Parameters<typeof drizzleAdapter>[0];
  /** The site's public origin. Passkeys are bound to its hostname. */
  baseURL: string;
  /** Signs session cookies. */
  secret: string;
  /** Shown by the device when it saves the passkey. */
  appName: string;
  links: LinkStore<L>;
  /** better-auth's schema, when the host's Drizzle schema object holds more tables. */
  schema?: Record<string, unknown>;
}

/**
 * What the register page sends as the passkey ceremony's `context`: the
 * registration link's token, and the name typed for a new account.
 */
export const RegistrationContext = v.object({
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

export const LINK_GONE =
  "This link was already used, has expired, or isn't complete. Ask for a new one.";
const linkGone = () => new APIError("BAD_REQUEST", { message: LINK_GONE });

/**
 * better-auth with the passkey plugin in passkey-first mode. The link's token
 * is the ceremony's `context`: checked before it, used up after it, creating
 * the account and applying any role the link grants.
 */
export function createPasskeyAuth<L extends LinkRecord>(
  options: PasskeyAuthOptions<L>,
) {
  const { links } = options;
  const url = new URL(options.baseURL);
  return betterAuth({
    appName: options.appName,
    secret: options.secret,
    baseURL: options.baseURL,
    database: drizzleAdapter(options.db, {
      provider: "sqlite",
      schema: options.schema ?? authSchema,
    }),
    plugins: [
      passkey({
        rpID: url.hostname,
        rpName: options.appName,
        origin: url.origin,
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
        registration: {
          requireSession: false,
          // Before the ceremony, with no session: whose passkey this will be.
          async resolveUser({ context }) {
            const { token, name } = parseContext(context);
            const link = await links.open(token);
            if (!link) throw linkGone();
            if (link.kind === "device") {
              const accountName = await links.accountName(link.userId);
              if (accountName === null) throw linkGone();
              return { id: link.userId, name: accountName };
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
            if ((await links.open(token))?.userId !== user.id)
              throw new APIError("BAD_REQUEST", {
                message:
                  "This device is signed in to another account. Sign out first, or accept the invite instead.",
              });
            const link = await links.use(token, user.id);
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
            await links.applyGrant(link, link.userId);
            return { userId: link.userId };
          },
        },
      }),
    ],
  });
}

export type PasskeyAuth = ReturnType<typeof createPasskeyAuth>;
export type Session = NonNullable<
  Awaited<ReturnType<PasskeyAuth["api"]["getSession"]>>
>;
