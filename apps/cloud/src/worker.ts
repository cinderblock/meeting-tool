import type {
  CloudAccount,
  CloudMeeting,
  CloudOfficer,
  OfficerRole,
} from "@meeting/core";
import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { createAuth, type Session } from "./auth.ts";
import * as schema from "./db/schema.ts";
import {
  deckFileType,
  filesToStore,
  isPublicDeckFile,
  unpackDeck,
} from "@meeting/slideshow/bundle";
import { removeDeckFiles, type Account } from "./meeting-do.ts";
import { newId } from "./tokens.ts";

export { MeetingDO } from "./meeting-do.ts";

const JoinSchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  pronouns: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(40))),
  location: v.picklist(["room", "remote"]),
});
const TitleSchema = v.strictObject({
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
});
const email = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.email(),
  v.maxLength(254),
);
const OfficerSchema = v.strictObject({
  email,
  role: v.picklist(["chair", "facilitator"]),
});
const RemoveOfficerSchema = v.strictObject({ email });

/** A failure with an HTTP status, turned into a JSON error response. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });

async function body<T extends v.GenericSchema>(
  req: Request,
  schema: T,
): Promise<v.InferOutput<T>> {
  let data: unknown;
  try {
    data = await req.json();
  } catch {
    throw new HttpError(400, "Expected a JSON body.");
  }
  const result = v.safeParse(schema, data);
  if (!result.success)
    throw new HttpError(400, result.issues[0]?.message ?? "Invalid request.");
  return result.output;
}

/**
 * The Cloudflare host: many meetings, each in its own Durable Object, with
 * better-auth accounts in D1. Routes:
 *
 * - `/api/auth/*`: better-auth (magic-link sign-in).
 * - `/api/cloud/...`: your account, your meetings, a meeting's officers.
 * - `/m/<id>/ws` and `/m/<id>/api/...`: one meeting's socket and API, the same
 *   protocol as the server's `/ws` and `/api/...`.
 * - Everything else: the web app's files; any page path gets `index.html`.
 */
export default {
  async fetch(req, env) {
    try {
      return await route(req, env);
    } catch (err) {
      if (err instanceof HttpError)
        return json({ error: err.message }, err.status);
      throw err;
    }
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const auth = createAuth(env);
  const db = drizzle(env.DB, { schema });
  const origin = new URL(env.BETTER_AUTH_URL).origin;

  if (path.startsWith("/api/auth/")) return auth.handler(req);

  // Cookies ride along on cross-site requests and WebSocket handshakes; only
  // our own pages may make state-changing calls or open a meeting's socket.
  const sameOrigin = req.headers.get("origin") === origin;
  const needsOrigin =
    req.method !== "GET" || req.headers.get("upgrade") === "websocket";
  if ((path.startsWith("/api/") || path.startsWith("/m/")) && needsOrigin) {
    if (!sameOrigin) throw new HttpError(403, "Wrong origin.");
  }

  let session: Session | null | undefined;
  const getSession = async () =>
    (session ??= await auth.api.getSession({ headers: req.headers }));
  const account = async (): Promise<Account> => {
    const s = await getSession();
    if (!s) throw new HttpError(401, "Sign in first.");
    return { userId: s.user.id, email: s.user.email, name: s.user.name };
  };
  const roleIn = async (meetingId: string, email: string) =>
    (
      await db
        .select({ role: schema.meetingOfficer.role })
        .from(schema.meetingOfficer)
        .where(
          and(
            eq(schema.meetingOfficer.meetingId, meetingId),
            eq(schema.meetingOfficer.email, email),
          ),
        )
        .limit(1)
    )[0]?.role ?? null;

  if (path === "/") return Response.redirect(`${url.origin}/meetings`, 302);

  // ------------------------------------------------------------ accounts

  if (path === "/api/cloud/me" && req.method === "GET") {
    const s = await getSession();
    const me: CloudAccount | null = s
      ? { id: s.user.id, email: s.user.email, name: s.user.name }
      : null;
    return json(me);
  }

  if (path === "/api/cloud/meetings" && req.method === "GET") {
    const me = await account();
    const rows = await db
      .select({
        id: schema.meeting.id,
        title: schema.meeting.title,
        createdAt: schema.meeting.createdAt,
        role: schema.meetingOfficer.role,
      })
      .from(schema.meetingOfficer)
      .innerJoin(
        schema.meeting,
        eq(schema.meeting.id, schema.meetingOfficer.meetingId),
      )
      .where(eq(schema.meetingOfficer.email, me.email))
      .orderBy(desc(schema.meeting.createdAt));
    return json(
      rows.map((r): CloudMeeting => ({
        ...r,
        createdAt: r.createdAt.getTime(),
      })),
    );
  }

  if (path === "/api/cloud/meetings" && req.method === "POST") {
    const me = await account();
    const { title } = await body(req, TitleSchema);
    const id = newId();
    const now = Date.now();
    await stub(env, id).create(id, title, now);
    await db.batch([
      db.insert(schema.meeting).values({
        id,
        title,
        createdBy: me.userId,
        createdAt: new Date(now),
      }),
      db.insert(schema.meetingOfficer).values({
        meetingId: id,
        email: me.email,
        role: "chair",
        addedBy: me.userId,
      }),
    ]);
    return json({ id } satisfies { id: string }, 201);
  }

  const officers = path.match(/^\/api\/cloud\/meetings\/([^/]+)\/officers$/);
  if (officers) {
    const meetingId = decodeURIComponent(officers[1]!);
    const me = await account();
    if ((await roleIn(meetingId, me.email)) !== "chair")
      throw new HttpError(403, "Only the meeting's chairs manage officers.");
    const list = async () =>
      json(
        (await db
          .select({
            email: schema.meetingOfficer.email,
            role: schema.meetingOfficer.role,
          })
          .from(schema.meetingOfficer)
          .where(eq(schema.meetingOfficer.meetingId, meetingId))
          .orderBy(schema.meetingOfficer.email)) satisfies CloudOfficer[],
      );
    if (req.method === "GET") return list();
    if (req.method === "POST") {
      const { email, role } = await body(req, OfficerSchema);
      if (email === me.email)
        throw new HttpError(409, "Ask another chair to change your role.");
      await db
        .insert(schema.meetingOfficer)
        .values({ meetingId, email, role, addedBy: me.userId })
        .onConflictDoUpdate({
          target: [
            schema.meetingOfficer.meetingId,
            schema.meetingOfficer.email,
          ],
          set: { role },
        });
      // A changed role takes effect when they next open the console.
      await stub(env, meetingId).revokeOfficer(email);
      return list();
    }
    if (req.method === "DELETE") {
      const { email } = await body(req, RemoveOfficerSchema);
      if (email === me.email)
        throw new HttpError(
          409,
          "Add another chair, then ask them to remove you.",
        );
      await db
        .delete(schema.meetingOfficer)
        .where(
          and(
            eq(schema.meetingOfficer.meetingId, meetingId),
            eq(schema.meetingOfficer.email, email),
          ),
        );
      await stub(env, meetingId).revokeOfficer(email);
      return list();
    }
  }

  // ------------------------------------------------------------- meetings

  const scoped = path.match(/^\/m\/([^/]+)(\/.*)?$/);
  if (scoped) {
    const meetingId = decodeURIComponent(scoped[1]!);
    const rest = scoped[2] ?? "/";
    // Check the index first, so a made-up id never creates a Durable Object.
    const known = await db
      .select({ id: schema.meeting.id })
      .from(schema.meeting)
      .where(eq(schema.meeting.id, meetingId))
      .limit(1);
    if (known.length === 0) throw new HttpError(404, "No such meeting.");
    const meeting = stub(env, meetingId);

    if (rest === "/ws") return meeting.fetch(req);

    if (rest === "/api/join" && req.method === "POST") {
      const me = await account();
      const result = await meeting.join(me, await body(req, JoinSchema));
      if (!result.ok) throw new HttpError(result.status, result.error);
      return json(result.value);
    }

    if (rest === "/api/pair" && req.method === "POST") {
      const me = await account();
      const role: OfficerRole | null = await roleIn(meetingId, me.email);
      if (!role)
        throw new HttpError(
          403,
          "Your account isn't an officer of this meeting.",
        );
      return json(await meeting.pairAccount(me, role));
    }

    if (rest === "/api/decks" && req.method === "POST") {
      return json(await uploadDeck(req, env, meetingId, meeting));
    }
    const deckFile = rest.match(/^\/api\/decks\/([\w-]{1,64})\/(.+)$/);
    if (deckFile && req.method === "GET") {
      const deckId = deckFile[1]!;
      const file = decodeURIComponent(deckFile[2]!);
      const token =
        req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
      const access = await meeting.deckAccess(deckId, token);
      if (!access) throw new HttpError(404, "No such deck.");
      const key =
        file === "notes"
          ? access.notes
            ? "notes.json"
            : null
          : isPublicDeckFile(file)
            ? file
            : null;
      if (!key)
        throw new HttpError(
          file === "notes" ? 403 : 404,
          file === "notes"
            ? "Only officers and the presenter can see the notes."
            : "Not found.",
        );
      const object = await env.DECKS.get(`decks/${meetingId}/${deckId}/${key}`);
      if (!object) throw new HttpError(404, "Not found.");
      return new Response(object.body, {
        headers: {
          "content-type": deckFileType(key),
          "cache-control":
            key === "notes.json"
              ? "private, no-store"
              : "public, max-age=31536000, immutable",
          "content-security-policy":
            "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
          "x-content-type-options": "nosniff",
        },
      });
    }

    if (rest === "/api/meetings/active/log" && req.method === "GET") {
      const token =
        req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      const record = await meeting.record(token);
      if (!record) throw new HttpError(403, "Only the chair can do that.");
      return new Response(JSON.stringify(record, null, 2), {
        headers: {
          "content-type": "application/json",
          "content-disposition": `attachment; filename="meeting-${meetingId}.json"`,
          "cache-control": "no-store",
        },
      });
    }

    if (rest.startsWith("/api/")) throw new HttpError(404, "Not found.");
  }

  if (path.startsWith("/api/")) throw new HttpError(404, "Not found.");
  return env.ASSETS.fetch(req);
}

function stub(env: Env, meetingId: string) {
  return env.MEETING.get(env.MEETING.idFromName(meetingId));
}

/**
 * A deck compiled in an officer's browser: checked, unpacked into R2 under
 * decks/<meeting>/<deck>/, then recorded by the meeting as that officer. A Worker has
 * about 128 MB of memory and holds the upload and its unpacked files at once, so decks
 * here are capped well below the meeting computer's limit.
 */
async function uploadDeck(
  req: Request,
  env: Env,
  meetingId: string,
  meeting: ReturnType<typeof stub>,
): Promise<{ deckId: string }> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Pair this device first.");
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > CLOUD_MAX_DECK_BYTES)
    throw new HttpError(
      413,
      "That deck is too large for this host (40 MB at most).",
    );
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > CLOUD_MAX_DECK_BYTES)
    throw new HttpError(
      413,
      "That deck is too large for this host (40 MB at most).",
    );
  let unpacked;
  try {
    unpacked = unpackDeck(bytes);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  const deckId = newId();
  const prefix = `decks/${meetingId}/${deckId}/`;
  for (const [path, data] of filesToStore(unpacked))
    await env.DECKS.put(prefix + path, data, {
      httpMetadata: { contentType: deckFileType(path) },
    });
  const result = await meeting.addDeck(token, {
    deckId,
    title: unpacked.meta.title,
    fileName: unpacked.meta.fileName,
    itemId: unpacked.meta.itemId,
    slides: unpacked.slides,
  });
  if (!result.ok) {
    await removeDeckFiles(env.DECKS, meetingId, deckId);
    throw new HttpError(result.status, result.error);
  }
  return { deckId };
}

const CLOUD_MAX_DECK_BYTES = 40 * 1024 * 1024;
