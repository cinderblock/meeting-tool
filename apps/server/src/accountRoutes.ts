import type {
  AccountInfo,
  AccountMeetings,
  IssuedLink,
  PairResponse,
  RegistrationLinkInfo,
} from "@meeting/core";
import { DEVICE_TTL_MS, INVITE_TTL_MS, LINK_GONE } from "@meeting/accounts";
import * as v from "valibot";
import type { ServerAccounts } from "./accounts.ts";
import type { HostDb } from "./hostdb.ts";
import { body, HttpError, json } from "./http.ts";
import type { Hub } from "./hub.ts";

const secret = v.pipe(v.string(), v.minLength(20), v.maxLength(200));
const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const role = v.picklist(["chair", "facilitator"]);
const LinkSchema = v.strictObject({ token: secret });
const RegistrationSchema = v.strictObject({
  token: secret,
  name: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(80))),
});
const InviteSchema = v.strictObject({
  name: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(80))),
  role,
});
const CancelInviteSchema = v.strictObject({ id });
const OfficerSchema = v.strictObject({ userId: id, role });
const RemoveOfficerSchema = v.strictObject({ userId: id });
const TitleSchema = v.strictObject({
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
});

const OFF =
  "Accounts are off on this server: start it with a fixed public address (--public-url).";

export interface AccountContext {
  /** Null when the server has no fixed public address. */
  accounts: ServerAccounts | null;
  hub: Hub;
  host: HostDb;
}

/**
 * Passkey accounts on the server: better-auth at `/api/auth/*`, and the same
 * `/api/accounts/*` routes as the Cloudflare host, with one officer list for
 * the whole server. Null when the path isn't one of these.
 *
 * Sessions are cookies, so every call that changes something must come from
 * our own pages (the `Origin` check), as on the Cloudflare host.
 */
export async function accountRoute(
  req: Request,
  path: string,
  ctx: AccountContext,
): Promise<Response | null> {
  if (!path.startsWith("/api/auth/") && !path.startsWith("/api/accounts/"))
    return null;
  const { accounts, hub, host } = ctx;
  if (!accounts) throw new HttpError(404, OFF);
  const { auth, links, officers, origin } = accounts;
  const method = req.method;

  if (path.startsWith("/api/auth/")) return auth.handler(req);
  if (method !== "GET" && req.headers.get("origin") !== origin)
    throw new HttpError(403, "Wrong origin.");

  const me = await signedIn(req, accounts);
  const account = () => {
    if (!me) throw new HttpError(401, "Sign in first.");
    return me;
  };
  const chair = () => {
    const a = account();
    if (officers.role(a.id) !== "chair")
      throw new HttpError(403, "Only chairs manage officers.");
    return a;
  };
  const linkGone = () => new HttpError(404, LINK_GONE);

  if (path === "/api/accounts/me" && method === "GET") return json(me);

  // A link that adds a passkey to your own account, for another device.
  if (path === "/api/accounts/me/device-link" && method === "POST") {
    const { id: userId } = account();
    const { url, expiresAt } = links.issue({
      kind: "device",
      userId,
      createdBy: userId,
      ttlMs: DEVICE_TTL_MS,
    });
    return json({ url, expiresAt } satisfies IssuedLink);
  }

  // What a registration link is for, before the person makes a passkey.
  if (path === "/api/accounts/links/info" && method === "POST") {
    const { token } = await body(req, LinkSchema);
    const link = await links.open(token);
    if (!link) throw linkGone();
    return json({
      kind: link.kind,
      name:
        link.kind === "device"
          ? await links.accountName(link.userId)
          : link.name,
      grant: link.role ? { role: link.role, meeting: null } : null,
      expiresAt: link.expiresAt.getTime(),
    } satisfies RegistrationLinkInfo);
  }

  // Starts a passkey from a registration link. better-auth takes the link as a GET
  // query parameter; asking for it here, by POST, keeps the token out of request logs.
  if (path === "/api/accounts/links/passkey-options" && method === "POST") {
    const context = await body(req, RegistrationSchema);
    const inner = new URL(
      "/api/auth/passkey/generate-register-options",
      origin,
    );
    inner.searchParams.set("context", JSON.stringify(context));
    return auth.handler(new Request(inner.href, { headers: req.headers }));
  }

  // An invite accepted by the account signed in here, with no new passkey.
  if (path === "/api/accounts/links/accept" && method === "POST") {
    const { id: userId } = account();
    const { token } = await body(req, LinkSchema);
    const open = await links.open(token);
    if (!open) throw linkGone();
    if (open.kind !== "invite")
      throw new HttpError(
        409,
        "This link adds a passkey to an account. Open it on a device that isn't signed in.",
      );
    const link = await links.use(token, userId);
    if (!link) throw linkGone();
    await links.applyGrant(link, userId);
    // A changed role takes effect when they next open the console.
    endDevices(ctx, userId);
    return json({});
  }

  // The meeting this server is running, if you're one of its officers.
  if (path === "/api/accounts/meetings" && method === "GET") {
    const { id: userId } = account();
    const myRole = officers.role(userId);
    const state = hub.state;
    const record = host.listMeetings().find((m) => m.id === state.id);
    return json({
      meetings: myRole
        ? [
            {
              id: state.id,
              title: state.title,
              createdAt: record?.createdAt ?? 0,
              role: myRole,
              base: "",
              officersPath: "/api/accounts",
            },
          ]
        : [],
      host: "server",
    } satisfies AccountMeetings);
  }

  // The next meeting, replacing this one. Officers stay.
  if (path === "/api/accounts/meetings" && method === "POST") {
    const a = account();
    if (officers.role(a.id) !== "chair")
      throw new HttpError(403, "Only a chair starts a new meeting.");
    const { title } = await body(req, TitleSchema);
    hub.newMeeting(title);
    return json({ id: hub.state.id }, 201);
  }

  if (path === "/api/accounts/officers") {
    if (method === "GET") {
      chair();
      return json(officers.list());
    }
    if (method === "POST") {
      const a = chair();
      const { userId, role } = await body(req, OfficerSchema);
      if (userId === a.id)
        throw new HttpError(409, "Ask another chair to change your role.");
      if (!officers.setRole(userId, role))
        throw new HttpError(404, "They aren't an officer here.");
      endDevices(ctx, userId);
      return json(officers.list());
    }
    if (method === "DELETE") {
      const a = chair();
      const { userId } = await body(req, RemoveOfficerSchema);
      if (userId === a.id)
        throw new HttpError(
          409,
          "Add another chair, then ask them to remove you.",
        );
      officers.remove(userId);
      endDevices(ctx, userId);
      return json(officers.list());
    }
  }

  if (path === "/api/accounts/invites") {
    if (method === "POST") {
      const a = chair();
      const invite = await body(req, InviteSchema);
      const { url, expiresAt } = links.issue({
        kind: "invite",
        name: invite.name || null,
        role: invite.role,
        createdBy: a.id,
        ttlMs: INVITE_TTL_MS,
      });
      return json({ url, expiresAt } satisfies IssuedLink);
    }
    if (method === "DELETE") {
      chair();
      const { id: inviteId } = await body(req, CancelInviteSchema);
      links.cancel(inviteId);
      return json(officers.list());
    }
  }

  throw new HttpError(404, "Not found.");
}

/**
 * `POST /api/pair` with no pairing code: a signed-in officer's account opens
 * the console on this device, as on the Cloudflare host.
 */
export async function pairAccount(
  req: Request,
  ctx: AccountContext,
): Promise<PairResponse> {
  const { accounts, host } = ctx;
  if (!accounts)
    throw new HttpError(
      400,
      "Pair with the QR code on the host console, or start the server with --public-url for accounts.",
    );
  if (req.headers.get("origin") !== accounts.origin)
    throw new HttpError(403, "Wrong origin.");
  const me = await signedIn(req, accounts);
  if (!me) throw new HttpError(401, "Sign in first.");
  const role = accounts.officers.role(me.id);
  if (!role)
    throw new HttpError(403, "Your account isn't an officer on this server.");
  const { token, device } = host.createAccountDevice(
    me.id,
    me.name,
    role,
    Date.now(),
  );
  return { token, deviceId: device.id, role };
}

async function signedIn(
  req: Request,
  accounts: ServerAccounts,
): Promise<AccountInfo | null> {
  const session = await accounts.auth.api.getSession({ headers: req.headers });
  return session ? { id: session.user.id, name: session.user.name } : null;
}

/** Signs out the console on every device the account opened. */
function endDevices({ host, hub }: AccountContext, userId: string) {
  for (const deviceId of host.revokeAccountDevices(userId, Date.now()))
    hub.deviceRevoked(deviceId);
}
