import { join } from "node:path";
import type { ServerWebSocket } from "bun";
import {
  decide,
  parseCommand,
  viewFor,
  type Actor,
  type ClientMessage,
  type Id,
  type MeetingEvent,
  type MeetingState,
  type PublicInfo,
  type ServerMessage,
  type Viewer,
} from "@meeting/core";
import type { HostDb } from "./hostdb.ts";
import { LayoutReports } from "./layoutReports.ts";
import { MeetingStore } from "./meetingStore.ts";
import { newId } from "./tokens.ts";

export interface SocketData {
  viewer: Viewer | null;
  /** The last view JSON sent, so unchanged views aren't re-sent. */
  lastView: string | null;
}

type Socket = ServerWebSocket<SocketData>;

export interface HubOptions {
  now?: () => number;
  /** Where members join, sent to every client. */
  publicInfo?: () => PublicInfo;
  /** Called after events are recorded, with the state they produced. */
  onEvents?: (events: MeetingEvent[], state: MeetingState) => void;
}

/**
 * Owns the active meeting: applies commands, keeps every connected client's
 * view current, and holds the in-memory-only data (`selfPriority`).
 */
export class Hub {
  private store: MeetingStore;
  private readonly sockets = new Set<Socket>();
  private selfPriority = new Set<Id>();
  private broadcastQueued = false;
  private readonly now: () => number;
  readonly layout = new LayoutReports();

  constructor(
    private readonly host: HostDb,
    private readonly meetingsDir: string,
    private readonly options: HubOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    const active = host.activeMeetingId;
    this.store = active
      ? MeetingStore.open(this.meetingPath(active))
      : this.createStore("Meeting");
  }

  get state(): MeetingState {
    return this.store.state;
  }

  get log() {
    return this.store.log();
  }

  private meetingPath(id: Id) {
    return join(this.meetingsDir, `${id}.sqlite`);
  }

  private createStore(title: string): MeetingStore {
    const id = newId();
    const at = this.now();
    const created: MeetingEvent = {
      type: "meeting.created",
      meetingId: id,
      title,
      at,
      actor: { kind: "system" },
    };
    const store = MeetingStore.create(this.meetingPath(id), created);
    this.host.addMeeting({ id, title, createdAt: at });
    this.host.activeMeetingId = id;
    return store;
  }

  /**
   * Starts a fresh meeting and makes it active. Member sessions belong to a
   * meeting, so everyone rejoins; officer devices carry over.
   */
  newMeeting(title: string) {
    const next = this.createStore(title);
    this.store.close();
    this.store = next;
    this.selfPriority = new Set();
    for (const ws of this.sockets) {
      if (ws.data.viewer?.kind === "member") {
        this.send(ws, {
          t: "revoked",
          reason: "A new meeting has started. Please join again.",
        });
        ws.data.viewer = { kind: "display" };
      }
    }
    this.scheduleBroadcast();
  }

  /** Applies a command for an actor. Used by sockets and the HTTP join route. */
  dispatch(
    actor: Actor,
    input: unknown,
  ): { ok: true; events: MeetingEvent[] } | { ok: false; error: string } {
    const parsed = parseCommand(input);
    if (!parsed.ok) return parsed;
    const command = parsed.command;
    const decision = decide(this.store.state, command, {
      actor,
      now: this.now(),
      newId,
      ephemeral: { selfPriority: this.selfPriority },
    });
    if (!decision.ok) return decision;
    this.store.append(decision.events);

    if (
      command.type === "stack.request" &&
      command.selfPriority &&
      this.store.state.config.selfPriorityEnabled
    ) {
      const requested = decision.events.find(
        (e) => e.type === "stack.requested",
      );
      if (requested?.type === "stack.requested")
        this.selfPriority.add(requested.entry.id);
    }
    for (const e of decision.events) {
      if (e.type === "meeting.renamed")
        this.host.renameMeeting(this.state.id, e.title);
      if (e.type === "participant.removed") this.removeMember(e.id, e.at);
    }
    this.scheduleBroadcast();
    this.options.onEvents?.(decision.events, this.store.state);
    return decision;
  }

  private removeMember(participantId: Id, at: number) {
    this.host.revokeMemberSessions(this.state.id, participantId, at);
    for (const ws of this.sockets) {
      const v = ws.data.viewer;
      if (v?.kind === "member" && v.participantId === participantId) {
        this.send(ws, {
          t: "revoked",
          reason: "An officer removed you from this meeting.",
        });
        ws.data.viewer = { kind: "display" };
      }
    }
  }

  /** Disconnects a device's sockets after it's unpaired. */
  deviceRevoked(deviceId: Id) {
    for (const ws of this.sockets) {
      const v = ws.data.viewer;
      if (v?.kind === "officer" && v.deviceId === deviceId) {
        this.send(ws, { t: "revoked", reason: "This device was unpaired." });
        ws.data.viewer = { kind: "display" };
      }
    }
    this.scheduleBroadcast();
  }

  // ---------------------------------------------------------------- sockets

  opened(ws: Socket) {
    this.sockets.add(ws);
  }

  closed(ws: Socket) {
    this.sockets.delete(ws);
    this.layout.forget(ws);
  }

  /** Tells every client the current public address (it changes with a quick tunnel). */
  broadcastPublic() {
    const info = this.options.publicInfo?.();
    if (!info) return;
    const msg = JSON.stringify({ t: "public", info } satisfies ServerMessage);
    for (const ws of this.sockets) if (ws.data.viewer) ws.send(msg);
  }

  message(ws: Socket, raw: string | Buffer) {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      ws.close(1003, "Malformed message");
      return;
    }
    if (msg.t === "hello") {
      const { viewer, rejected } = this.authenticate(msg.token);
      ws.data.viewer = viewer;
      ws.data.lastView = null;
      this.send(ws, {
        t: "welcome",
        viewer,
        tokenRejected: rejected,
        now: this.now(),
      });
      const info = this.options.publicInfo?.();
      if (info) this.send(ws, { t: "public", info });
      this.sendView(ws);
      return;
    }
    if (msg.t === "layout") {
      this.layout.report(ws, msg, this.now());
      return;
    }
    if (msg.t === "cmd") {
      const viewer = ws.data.viewer;
      if (!viewer || viewer.kind === "display") {
        this.send(ws, {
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
      this.send(
        ws,
        result.ok
          ? { t: "result", id: msg.id, ok: true }
          : { t: "result", id: msg.id, ok: false, error: result.error },
      );
    }
  }

  /** Resolves a token to a viewer. Unknown or stale tokens get a read-only view. */
  authenticate(token: string | null): { viewer: Viewer; rejected: boolean } {
    if (!token) return { viewer: { kind: "display" }, rejected: false };
    const device = this.host.deviceByToken(token);
    if (device) {
      this.host.touchDevice(device.id, this.now());
      return {
        viewer: {
          kind: "officer",
          deviceId: device.id,
          name: device.name,
          role: device.role,
        },
        rejected: false,
      };
    }
    const member = this.host.memberByToken(token);
    if (
      member &&
      member.meetingId === this.state.id &&
      this.state.participants[member.participantId]?.removedAt === null
    ) {
      return {
        viewer: { kind: "member", participantId: member.participantId },
        rejected: false,
      };
    }
    return { viewer: { kind: "display" }, rejected: true };
  }

  // ------------------------------------------------------------- broadcasts

  private scheduleBroadcast() {
    if (this.broadcastQueued) return;
    this.broadcastQueued = true;
    queueMicrotask(() => {
      this.broadcastQueued = false;
      // Views depend only on the viewer, so build each distinct one once.
      const cache = new Map<string, string>();
      for (const ws of this.sockets) this.sendView(ws, cache);
    });
  }

  private sendView(ws: Socket, cache = new Map<string, string>()) {
    const viewer = ws.data.viewer;
    if (!viewer) return;
    const key =
      viewer.kind === "officer"
        ? `o:${viewer.deviceId}`
        : viewer.kind === "member"
          ? `m:${viewer.participantId}`
          : "d";
    let json = cache.get(key);
    if (json === undefined) {
      json = JSON.stringify(
        viewFor(this.state, viewer, { selfPriority: this.selfPriority }),
      );
      cache.set(key, json);
    }
    if (json === ws.data.lastView) return;
    ws.data.lastView = json;
    // Splice the view in by hand so it's serialized once per viewer, not per socket.
    ws.send(`{"t":"view","now":${this.now()},"view":${json}}`);
  }

  private send(ws: Socket, msg: ServerMessage) {
    ws.send(JSON.stringify(msg));
  }

  close() {
    for (const ws of this.sockets) ws.close(1001, "Server shutting down");
    this.store.close();
  }
}
