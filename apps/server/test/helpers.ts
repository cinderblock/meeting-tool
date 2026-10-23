import { afterEach, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HostInfo,
  MeetingView,
  RecoverResponse,
  ServerMessage,
} from "@meeting/core";
import { startServer, type ServerOptions } from "../src/app.ts";

export type App = ReturnType<typeof startServer>;
export const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

export function boot(
  dataDir = mkdtempSync(join(tmpdir(), "meeting-test-")),
  overrides: Partial<ServerOptions> = {},
) {
  let recovery: string | null = null;
  const app = startServer({
    dataDir,
    port: 0,
    hostname: "127.0.0.1",
    publicUrl: "https://meeting.example",
    webDist: null,
    onRecoveryCode: (code) => {
      recovery = code;
    },
    tunnel: { ignorePath: true },
    ...overrides,
  });
  const base = `http://127.0.0.1:${app.port}`;
  return { app, base, dataDir, recovery: () => recovery };
}

export function bootTracked(overrides: Partial<ServerOptions> = {}) {
  const b = boot(undefined, overrides);
  cleanups.push(() => rmSync(b.dataDir, { recursive: true, force: true }));
  cleanups.push(() => b.app.stop());
  return b;
}

export const post = (
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

/** A WebSocket client that tracks the latest view and awaits command results. */
export class Client {
  view: MeetingView | null = null;
  welcome: Extract<ServerMessage, { t: "welcome" }> | null = null;
  revoked: string | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    (r: { ok: boolean; error?: string }) => void
  >();
  private viewWaiters: (() => void)[] = [];

  private constructor(readonly ws: WebSocket) {
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as ServerMessage;
      if (msg.t === "welcome") this.welcome = msg;
      if (msg.t === "view") {
        this.view = msg.view;
        this.viewWaiters.splice(0).forEach((f) => f());
      }
      if (msg.t === "result") this.pending.get(msg.id)?.(msg);
      if (msg.t === "revoked") this.revoked = msg.reason;
    };
  }

  static async connect(base: string, token: string | null): Promise<Client> {
    const ws = new WebSocket(`${base.replace("http", "ws")}/ws`);
    await new Promise((r) => (ws.onopen = r));
    const client = new Client(ws);
    ws.send(JSON.stringify({ t: "hello", token }));
    await client.nextView();
    cleanups.push(() => ws.close());
    return client;
  }

  nextView(): Promise<void> {
    return new Promise((r) => this.viewWaiters.push(r));
  }

  async run(command: unknown): Promise<{ ok: boolean; error?: string }> {
    const id = this.nextId++;
    const result = new Promise<{ ok: boolean; error?: string }>((r) =>
      this.pending.set(id, r),
    );
    this.ws.send(JSON.stringify({ t: "cmd", id, command }));
    return result;
  }

  /** Waits until a view satisfies `predicate`. */
  async until(predicate: (v: MeetingView) => boolean) {
    for (let i = 0; i < 50 && !(this.view && predicate(this.view)); i++) {
      await Promise.race([this.nextView(), Bun.sleep(100)]);
    }
    expect(this.view && predicate(this.view)).toBe(true);
  }
}

export async function pairChair(base: string): Promise<string> {
  const pairing = (await (
    await post(`${base}/api/host/pairing`, { role: "chair" })
  ).json()) as HostInfo;
  const code = new URL(pairing.pairingUrl).hash.replace("#code=", "");
  const res = await post(`${base}/api/pair`, {
    code,
    deviceName: "Chair laptop",
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

export async function joinAs(base: string, name: string): Promise<string> {
  const res = await post(`${base}/api/join`, { name, location: "room" });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}
