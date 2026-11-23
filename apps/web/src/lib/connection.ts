import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  Command,
  LayoutIssue,
  MeetingView,
  PublicInfo,
  ServerMessage,
  Viewer,
} from "@meeting/core";
import { at } from "./base.ts";

export type ConnectionStatus = "connecting" | "open" | "reconnecting";

export interface Snapshot {
  status: ConnectionStatus;
  view: MeetingView | null;
  viewer: Viewer | null;
  /** The server rejected our token (expired, unpaired, removed). */
  tokenRejected: boolean;
  revoked: string | null;
  /** Where members join; pushed by the server, which may change it. */
  info: PublicInfo | null;
}

type Result = { ok: true } | { ok: false; error: string };

/**
 * One WebSocket to the meeting server. Reconnects with backoff, re-sends the
 * token on every connect, and tracks the server's clock so timers agree on
 * every screen in the room.
 */
export class Connection {
  private ws: WebSocket | null = null;
  private snapshot: Snapshot = {
    status: "connecting",
    view: null,
    viewer: null,
    tokenRejected: false,
    revoked: null,
    info: null,
  };
  private layoutReport: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly pending = new Map<number, (r: Result) => void>();
  private nextId = 1;
  private retry = 0;
  private running = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** serverNow - localNow, smoothed. */
  offset = 0;

  constructor(private token: string | null) {}

  /** Idempotent, so React's StrictMode double-mount is harmless. */
  start() {
    if (this.running) return;
    this.running = true;
    this.connect();
  }

  stop() {
    this.running = false;
    clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  private connect() {
    if (!this.running) return;
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${at("/ws")}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: "hello", token: this.token }));
      if (this.layoutReport) ws.send(this.layoutReport);
    };
    ws.onmessage = (e) =>
      this.receive(JSON.parse(String(e.data)) as ServerMessage);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      for (const resolve of this.pending.values()) {
        resolve({ ok: false, error: "Lost connection. Try again." });
      }
      this.pending.clear();
      this.update({ status: "reconnecting" });
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      this.retryTimer = setTimeout(
        () => this.connect(),
        delay + Math.random() * 300,
      );
    };
  }

  private receive(msg: ServerMessage) {
    switch (msg.t) {
      case "welcome":
        this.trackClock(msg.now);
        this.update({
          status: "open",
          viewer: msg.viewer,
          tokenRejected: msg.tokenRejected,
        });
        break;
      case "view":
        this.trackClock(msg.now);
        this.update({ view: msg.view, viewer: msg.view.viewer });
        break;
      case "result":
        this.pending.get(msg.id)?.(
          msg.ok ? { ok: true } : { ok: false, error: msg.error },
        );
        this.pending.delete(msg.id);
        break;
      case "revoked":
        this.update({ revoked: msg.reason });
        break;
      case "public":
        this.update({ info: msg.info });
        break;
    }
  }

  private trackClock(serverNow: number) {
    // Network delay makes each sample read slightly behind the server.
    // Keeping the largest recent offset tracks the least-delayed sample.
    const sample = serverNow - Date.now();
    this.offset =
      this.snapshot.view === null ? sample : Math.max(sample, this.offset - 50);
  }

  private update(changes: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...changes };
    for (const l of this.listeners) l();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  send(command: Command): Promise<Result> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, error: "Not connected yet." });
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      ws.send(JSON.stringify({ t: "cmd", id, command }));
    });
  }

  /** Tells the server about text that doesn't fit here. Resent on reconnect. */
  reportLayout(page: string, viewport: string, issues: LayoutIssue[]) {
    this.layoutReport = JSON.stringify({ t: "layout", page, viewport, issues });
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(this.layoutReport);
  }

  /** Reconnects with a different identity (after joining, pairing, leaving). */
  setToken(token: string | null) {
    if (token === this.token) return;
    this.token = token;
    this.update({
      tokenRejected: false,
      revoked: null,
      view: null,
      viewer: null,
    });
    // Closing triggers the reconnect, which says hello with the new token.
    this.ws?.close();
  }
}

/** Opens a connection for the life of the calling component. */
export function useConnection(token: string | null) {
  const [conn] = useState(() => new Connection(token));
  useEffect(() => {
    conn.start();
    return () => conn.stop();
  }, [conn]);
  useEffect(() => conn.setToken(token), [conn, token]);
  const snapshot = useSyncExternalStore(conn.subscribe, conn.getSnapshot);
  return { conn, ...snapshot };
}

/** Server-corrected time, re-rendering the caller every `intervalMs`. */
export function useNow(conn: Connection, intervalMs = 250): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return Date.now() + conn.offset;
}
