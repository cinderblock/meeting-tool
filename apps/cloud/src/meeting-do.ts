import { DurableObject } from "cloudflare:workers";
import {
  CHECKIN_TTL_MS,
  MeetingEngine,
  type Actor,
  type CheckinLinkRequest,
  type CheckinLinkResponse,
  type ClientMessage,
  type DeckSlideInfo,
  type JoinRequest,
  type JoinResponse,
  type MeetingEvent,
  type MeetingExport,
  type RecordScope,
  type OfficerRole,
  type PairResponse,
  type ServerMessage,
  type Viewer,
} from "@meeting/core";
import { DurableObjectEventStore } from "./store.ts";
import { hashSecret, newId, newToken } from "./tokens.ts";

/** A signed-in account, as the Worker checked it. Never taken from a client. */
export interface Account {
  userId: string;
  name: string;
}

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; status: number };

/** What each socket carries through hibernation. */
interface Attachment {
  viewer: Viewer | null;
  /** The officer's account, so removing an officer can find their sockets. */
  userId: string | null;
}

/**
 * One meeting on Cloudflare: the same `MeetingEngine` the server runs, over
 * this object's own SQLite. A Durable Object handles one event at a time, so
 * it is the meeting's single writer, as the server's Hub is.
 *
 * Identity works as on the server, by device tokens sent in the socket's first
 * message, so the web app needs no second protocol. What differs is how an
 * officer's device earns one: an account the meeting lists as an officer,
 * instead of the host's pairing QR. Members join as on the server: by name
 * when the meeting is open, or with a check-in link an officer issued them.
 *
 * Sockets use the hibernation API, so an idle meeting costs nothing; after
 * waking, the constructor rebuilds the state from SQLite.
 */
export class MeetingDO extends DurableObject<Env> {
  private engine: MeetingEngine | null = null;
  private readonly store: DurableObjectEventStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new DurableObjectEventStore(ctx.storage);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS officer_token (
        hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS member_token (
        hash TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checkin_link (
        hash TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      );
    `);
    const started =
      ctx.storage.sql.exec("SELECT 1 FROM event LIMIT 1").toArray().length > 0;
    if (started) this.engine = MeetingEngine.load(this.store);
  }

  private get meeting(): MeetingEngine {
    return this.ensureCreated();
  }

  private ensureCreated(): MeetingEngine {
    if (!this.engine) throw new Error("This meeting hasn't been created.");
    return this.engine;
  }

  // ------------------------------------------------------------------- RPC

  async create(meetingId: string, title: string, at: number) {
    if (this.engine) throw new Error("This meeting already exists.");
    this.engine = MeetingEngine.create(this.store, meetingId, title, at);
  }

  /** A device token for an account the Worker found on the officer list. */
  async pairAccount(
    account: Account,
    role: OfficerRole,
  ): Promise<PairResponse> {
    this.ensureCreated();
    const token = newToken();
    this.ctx.storage.sql.exec(
      "INSERT INTO officer_token (hash, user_id, name, role, created_at) VALUES (?, ?, ?, ?, ?)",
      await hashSecret(token),
      account.userId,
      account.name,
      role,
      Date.now(),
    );
    return { token, deviceId: account.userId, role };
  }

  /** Ends every officer session of an account removed from the officer list. */
  async revokeOfficer(userId: string) {
    this.ctx.storage.sql.exec(
      "DELETE FROM officer_token WHERE user_id = ?",
      userId,
    );
    for (const ws of this.ctx.getWebSockets()) {
      const a = attachment(ws);
      if (a.viewer?.kind === "officer" && a.userId === userId) {
        send(ws, {
          t: "revoked",
          reason: "You're no longer an officer of this meeting.",
        });
        ws.serializeAttachment({
          viewer: { kind: "display" },
          userId: null,
        } satisfies Attachment);
      }
    }
    this.broadcast();
  }

  /** Joins by name, when the meeting is open to that (`config.joining`). */
  async join(req: JoinRequest): Promise<Outcome<JoinResponse>> {
    if (this.meeting.state.config.joining !== "open")
      return {
        ok: false,
        error:
          "This meeting uses check-in links. Ask at the check-in desk for yours.",
        status: 403,
      };
    const result = this.dispatch(
      { kind: "system" },
      {
        type: "participant.add",
        name: req.name,
        pronouns: req.pronouns ?? "",
        location: req.location,
      },
    );
    if (!result.ok) return { ok: false, error: result.error, status: 409 };
    const joined = result.events[0];
    if (joined?.type !== "participant.joined")
      throw new Error("Join produced no participant.");
    const participantId = joined.participant.id;
    return {
      ok: true,
      value: { token: await this.newMemberToken(participantId), participantId },
    };
  }

  /**
   * The check-in desk: a single-use link for one participant, for an officer's
   * device token. A new link for the same person cancels their old one and
   * signs out the devices it let in, so each person has one device at a time.
   */
  async issueCheckin(
    token: string,
    req: CheckinLinkRequest,
  ): Promise<Outcome<CheckinLinkResponse>> {
    const { viewer } = await this.authenticate(token);
    if (viewer.kind !== "officer")
      return {
        ok: false,
        error: "Only officers issue check-in links.",
        status: 403,
      };
    let participantId: string;
    if ("participantId" in req) {
      participantId = req.participantId;
      if (this.meeting.state.participants[participantId]?.removedAt !== null)
        return { ok: false, error: "No such participant.", status: 404 };
    } else {
      const result = this.dispatch(
        {
          kind: "officer",
          deviceId: viewer.deviceId,
          name: viewer.name,
          role: viewer.role,
        },
        {
          type: "participant.add",
          name: req.name,
          pronouns: req.pronouns ?? "",
          location: req.location,
        },
      );
      if (!result.ok) return { ok: false, error: result.error, status: 409 };
      const added = result.events[0];
      if (added?.type !== "participant.joined")
        throw new Error("Adding a participant produced no participant.");
      participantId = added.participant.id;
    }
    this.signOutMember(
      participantId,
      "The check-in desk gave you a new link. Open that one.",
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM checkin_link WHERE participant_id = ?",
      participantId,
    );
    const code = newToken();
    const now = Date.now();
    const expiresAt = now + CHECKIN_TTL_MS;
    this.ctx.storage.sql.exec(
      "INSERT INTO checkin_link (hash, participant_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
      await hashSecret(code),
      participantId,
      now,
      expiresAt,
    );
    this.broadcast();
    return {
      ok: true,
      value: {
        participantId,
        url: `${this.publicInfo().joinUrl}#checkin=${code}`,
        expiresAt,
      },
    };
  }

  /** Opening a check-in link: uses it up and gives this device the member's token. */
  async checkin(code: string): Promise<Outcome<JoinResponse>> {
    const now = Date.now();
    const used = this.ctx.storage.sql
      .exec<{ participant_id: string }>(
        "UPDATE checkin_link SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at > ? RETURNING participant_id",
        now,
        await hashSecret(code),
        now,
      )
      .toArray()[0];
    const participantId = used?.participant_id;
    if (
      !participantId ||
      this.meeting.state.participants[participantId]?.removedAt !== null
    )
      return {
        ok: false,
        error:
          "This check-in link was already used or has expired. Ask the check-in desk for a new one.",
        status: 403,
      };
    return {
      ok: true,
      value: { token: await this.newMemberToken(participantId), participantId },
    };
  }

  private async newMemberToken(participantId: string) {
    const token = newToken();
    this.ctx.storage.sql.exec(
      "INSERT INTO member_token (hash, participant_id, created_at) VALUES (?, ?, ?)",
      await hashSecret(token),
      participantId,
      Date.now(),
    );
    return token;
  }

  /**
   * Records a deck whose files the worker has stored, as the officer whose token this is.
   * Refused (and the worker removes the files) if the token isn't an officer's.
   */
  async addDeck(
    token: string,
    command: {
      deckId: string;
      title: string;
      fileName: string;
      itemId: string | null;
      slides: DeckSlideInfo[];
    },
  ): Promise<Outcome<null>> {
    const { viewer } = await this.authenticate(token);
    if (viewer.kind !== "officer")
      return { ok: false, error: "Only officers can add decks.", status: 403 };
    const result = this.dispatch(viewer, { type: "deck.add", ...command });
    if (!result.ok) return { ok: false, error: result.error, status: 409 };
    return { ok: true, value: null };
  }

  /**
   * Who may fetch a deck's files: `public` for anyone (layers, media), `notes` for its
   * speaker notes. Null when the deck doesn't exist in this meeting.
   */
  async deckAccess(
    deckId: string,
    token: string | null,
  ): Promise<{ notes: boolean } | null> {
    const deck = this.meeting.state.decks[deckId];
    if (!deck) return null;
    const { viewer } = await this.authenticate(token);
    return {
      notes:
        viewer.kind === "officer" ||
        (viewer.kind === "member" && viewer.participantId === deck.presenterId),
    };
  }

  /** The record, for a chair's device token; `null` for anyone else. */
  async record(
    token: string,
    scope: RecordScope,
  ): Promise<MeetingExport | null> {
    const viewer = await this.authenticate(token);
    if (viewer.viewer.kind !== "officer" || viewer.viewer.role !== "chair")
      return null;
    return this.meeting.export(Date.now(), scope);
  }

  // --------------------------------------------------------------- sockets

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 });
    }
    this.ensureCreated();
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({
      viewer: null,
      userId: null,
    } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(
        typeof data === "string" ? data : new TextDecoder().decode(data),
      );
    } catch {
      ws.close(1003, "Malformed message");
      return;
    }
    if (msg.t === "hello") {
      const { viewer, userId, rejected } = await this.authenticate(msg.token);
      ws.serializeAttachment({ viewer, userId } satisfies Attachment);
      send(ws, {
        t: "welcome",
        viewer,
        tokenRejected: rejected,
        now: Date.now(),
      });
      send(ws, { t: "public", info: this.publicInfo() });
      this.sendView(ws, new Map());
      return;
    }
    if (msg.t === "layout") {
      // The server shows these on its host console; there's no such console here.
      return;
    }
    if (msg.t === "cmd") {
      const viewer = attachment(ws).viewer;
      if (!viewer || viewer.kind === "display") {
        send(ws, {
          t: "result",
          id: msg.id,
          ok: false,
          error: "Join the meeting first.",
        });
        return;
      }
      const actor: Actor =
        viewer.kind === "officer"
          ? {
              kind: "officer",
              deviceId: viewer.deviceId,
              name: viewer.name,
              role: viewer.role,
            }
          : { kind: "member", participantId: viewer.participantId };
      const result = this.dispatch(actor, msg.command);
      send(
        ws,
        result.ok
          ? { t: "result", id: msg.id, ok: true }
          : { t: "result", id: msg.id, ok: false, error: result.error },
      );
      return;
    }
    ws.close(1003, "Unknown message");
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string) {
    ws.close(code, reason);
  }

  // -------------------------------------------------------------- internals

  private dispatch(actor: Actor, command: unknown) {
    const result = this.meeting.dispatch(actor, command, {
      now: Date.now(),
      newId,
    });
    if (result.ok) {
      for (const e of result.events) this.afterEvent(e);
      this.broadcast();
    }
    return result;
  }

  private afterEvent(e: MeetingEvent) {
    if (e.type === "deck.removed") {
      this.ctx.waitUntil(
        removeDeckFiles(this.env.DECKS, this.meeting.state.id, e.deckId),
      );
      return;
    }
    if (e.type === "meeting.restarted") {
      this.restarted(e.practiceRun);
      return;
    }
    if (e.type !== "participant.removed") return;
    this.ctx.storage.sql.exec(
      "DELETE FROM checkin_link WHERE participant_id = ?",
      e.id,
    );
    this.signOutMember(e.id, "An officer removed you from this meeting.");
  }

  /** A new run cleared every participant: sign everyone out, links included. */
  private restarted(practiceRun: number | null) {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM checkin_link");
      this.ctx.storage.sql.exec("DELETE FROM member_token");
    });
    const reason =
      practiceRun === null
        ? "Practice is over and the real meeting is about to begin. Please join again."
        : "The officers reset the practice run. Please join again.";
    for (const ws of this.ctx.getWebSockets()) {
      if (attachment(ws).viewer?.kind !== "member") continue;
      send(ws, { t: "revoked", reason });
      ws.serializeAttachment({
        viewer: { kind: "display" },
        userId: null,
      } satisfies Attachment);
    }
  }

  /** Ends every device session of a participant; their pages show `reason`. */
  private signOutMember(participantId: string, reason: string) {
    this.ctx.storage.sql.exec(
      "DELETE FROM member_token WHERE participant_id = ?",
      participantId,
    );
    for (const ws of this.ctx.getWebSockets()) {
      const v = attachment(ws).viewer;
      if (v?.kind === "member" && v.participantId === participantId) {
        send(ws, { t: "revoked", reason });
        ws.serializeAttachment({
          viewer: { kind: "display" },
          userId: null,
        } satisfies Attachment);
      }
    }
  }

  /** Resolves a device token. Unknown or stale tokens get a read-only view. */
  private async authenticate(
    token: string | null,
  ): Promise<{ viewer: Viewer; userId: string | null; rejected: boolean }> {
    if (!token)
      return { viewer: { kind: "display" }, userId: null, rejected: false };
    const hash = await hashSecret(token);
    const officer = this.ctx.storage.sql
      .exec<{
        user_id: string;
        name: string;
        role: OfficerRole;
      }>("SELECT user_id, name, role FROM officer_token WHERE hash = ?", hash)
      .toArray()[0];
    if (officer) {
      return {
        viewer: {
          kind: "officer",
          deviceId: officer.user_id,
          name: officer.name,
          role: officer.role,
        },
        userId: officer.user_id,
        rejected: false,
      };
    }
    const member = this.ctx.storage.sql
      .exec<{ participant_id: string }>(
        "SELECT participant_id FROM member_token WHERE hash = ?",
        hash,
      )
      .toArray()[0];
    if (
      member &&
      this.meeting.state.participants[member.participant_id]?.removedAt === null
    ) {
      return {
        viewer: { kind: "member", participantId: member.participant_id },
        userId: null,
        rejected: false,
      };
    }
    return { viewer: { kind: "display" }, userId: null, rejected: true };
  }

  private publicInfo() {
    const state = this.meeting.state;
    return {
      meetingTitle: state.title,
      joinUrl: `${new URL(this.env.BETTER_AUTH_URL).origin}/m/${state.id}/join`,
    };
  }

  private broadcast() {
    // Views depend only on the viewer, so build each distinct one once.
    const cache = new Map<string, string>();
    for (const ws of this.ctx.getWebSockets()) this.sendView(ws, cache);
  }

  private sendView(ws: WebSocket, cache: Map<string, string>) {
    const viewer = attachment(ws).viewer;
    if (!viewer) return;
    const key =
      viewer.kind === "officer"
        ? `o:${viewer.deviceId}:${viewer.role}`
        : viewer.kind === "member"
          ? `m:${viewer.participantId}`
          : "d";
    let json = cache.get(key);
    if (json === undefined) {
      json = JSON.stringify(this.meeting.view(viewer));
      cache.set(key, json);
    }
    // Splice the view in by hand so it's serialized once per viewer, not per socket.
    sendRaw(ws, `{"t":"view","now":${Date.now()},"view":${json}}`);
  }
}

function attachment(ws: WebSocket): Attachment {
  return ws.deserializeAttachment() as Attachment;
}

function send(ws: WebSocket, msg: ServerMessage) {
  sendRaw(ws, JSON.stringify(msg));
}

function sendRaw(ws: WebSocket, text: string) {
  try {
    ws.send(text);
  } catch (error) {
    // A socket that closed mid-broadcast: that client resyncs when it reconnects.
    console.warn("Dropped a message to a closed socket", error);
  }
}

/** Deletes a deck's files from R2 (decks/<meeting>/<deck>/...). */
export async function removeDeckFiles(
  bucket: R2Bucket,
  meetingId: string,
  deckId: string,
) {
  const prefix = `decks/${meetingId}/${deckId}/`;
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix, cursor });
    if (listed.objects.length)
      await bucket.delete(listed.objects.map((o) => o.key));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}
