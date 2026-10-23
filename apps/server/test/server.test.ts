import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HostInfo,
  MeetingView,
  RecoverResponse,
  ServerMessage,
} from "@meeting/core";
import { startServer } from "../src/app.ts";

type App = ReturnType<typeof startServer>;
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function boot(dataDir = mkdtempSync(join(tmpdir(), "meeting-test-"))) {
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
  });
  const base = `http://127.0.0.1:${app.port}`;
  return { app, base, dataDir, recovery: () => recovery };
}

function bootTracked() {
  const b = boot();
  cleanups.push(() => rmSync(b.dataDir, { recursive: true, force: true }));
  cleanups.push(() => b.app.stop());
  return b;
}

const post = (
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
class Client {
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

async function pairChair(base: string): Promise<string> {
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

async function joinAs(base: string, name: string): Promise<string> {
  const res = await post(`${base}/api/join`, { name, location: "room" });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

describe("server", () => {
  test("a full flow: pair the chair, members join, the stack updates live", async () => {
    const { base } = bootTracked();
    const chairToken = await pairChair(base);
    const chair = await Client.connect(base, chairToken);
    expect(chair.welcome?.viewer.kind).toBe("officer");

    expect(
      (await chair.run({ type: "agenda.add", title: "New business" })).ok,
    ).toBe(true);
    await chair.until((v) => v.agenda.length === 1);
    const itemId = chair.view!.agenda[0]!.id;
    expect((await chair.run({ type: "agenda.activate", id: itemId })).ok).toBe(
      true,
    );

    const ana = await Client.connect(base, await joinAs(base, "Ana"));
    const display = await Client.connect(base, null);
    expect(ana.welcome?.viewer.kind).toBe("member");
    expect(display.welcome?.viewer.kind).toBe("display");

    expect((await ana.run({ type: "stack.request", kind: "speak" })).ok).toBe(
      true,
    );
    await display.until((v) => v.floor?.queue[0]?.person.name === "Ana");
    await ana.until((v) => v.me?.entries.length === 1);

    // Displays and members never get the officer section.
    expect(display.view!.officer).toBeNull();
    expect(ana.view!.officer).toBeNull();
    await chair.until((v) => v.officer?.participants.length === 1);

    expect((await chair.run({ type: "floor.give" })).ok).toBe(true);
    await display.until((v) => v.floor?.speaker?.person.name === "Ana");
  });

  test("members and displays can't issue officer commands", async () => {
    const { base } = bootTracked();
    const ana = await Client.connect(base, await joinAs(base, "Ana"));
    const display = await Client.connect(base, null);
    expect(await ana.run({ type: "agenda.add", title: "Mine" })).toMatchObject({
      ok: false,
      error: "Only officers can do that.",
    });
    expect(
      (await display.run({ type: "stack.request", kind: "speak" })).ok,
    ).toBe(false);
  });

  test("an unknown token is downgraded to a read-only display", async () => {
    const { base } = bootTracked();
    const client = await Client.connect(base, "not-a-real-token");
    expect(client.welcome).toMatchObject({
      viewer: { kind: "display" },
      tokenRejected: true,
    });
  });

  test("host routes refuse anything that came through the tunnel", async () => {
    const { base } = bootTracked();
    expect((await fetch(`${base}/api/host`)).status).toBe(200);
    const tunnelled = await fetch(`${base}/api/host`, {
      headers: { "cf-connecting-ip": "203.0.113.9" },
    });
    expect(tunnelled.status).toBe(403);
    const forwarded = await post(
      `${base}/api/host/pairing`,
      { role: "chair" },
      { "x-forwarded-for": "203.0.113.9" },
    );
    expect(forwarded.status).toBe(403);
  });

  test("pairing codes are single use", async () => {
    const { base } = bootTracked();
    const pairing = (await (
      await post(`${base}/api/host/pairing`, { role: "facilitator" })
    ).json()) as HostInfo;
    const code = new URL(pairing.pairingUrl).hash.replace("#code=", "");
    expect(
      (await post(`${base}/api/pair`, { code, deviceName: "A" })).status,
    ).toBe(200);
    expect(
      (await post(`${base}/api/pair`, { code, deviceName: "B" })).status,
    ).toBe(403);
  });

  test("the recovery code mints a chair pairing code; a wrong one doesn't", async () => {
    const { base, recovery } = bootTracked();
    expect(recovery()).toMatch(/^[A-Z0-9]{5}(-[A-Z0-9]{5}){3}$/);
    expect(
      (
        await post(`${base}/api/recover`, {
          recoveryCode: "AAAAA-BBBBB-CCCCC-DDDDD",
        })
      ).status,
    ).toBe(403);
    // Case and dashes don't matter.
    const res = await post(`${base}/api/recover`, {
      recoveryCode: recovery()!.toLowerCase().replaceAll("-", " "),
    });
    expect(res.status).toBe(200);
    const { pairingCode } = (await res.json()) as RecoverResponse;
    expect(
      (
        await post(`${base}/api/pair`, {
          code: pairingCode,
          deviceName: "New laptop",
        })
      ).status,
    ).toBe(200);
  });

  test("removing a participant revokes their session", async () => {
    const { base } = bootTracked();
    const chair = await Client.connect(base, await pairChair(base));
    const anaToken = await joinAs(base, "Ana");
    const ana = await Client.connect(base, anaToken);
    await chair.until((v) => v.officer?.participants.length === 1);
    const anaId = chair.view!.officer!.participants[0]!.id;
    expect(
      (await chair.run({ type: "participant.remove", id: anaId })).ok,
    ).toBe(true);
    await Bun.sleep(50);
    expect(ana.revoked).not.toBeNull();
    const again = await Client.connect(base, anaToken);
    expect(again.welcome?.tokenRejected).toBe(true);
  });

  test("the meeting and sessions survive a restart", async () => {
    const first = boot();
    cleanups.push(() =>
      rmSync(first.dataDir, { recursive: true, force: true }),
    );
    const chairToken = await pairChair(first.base);
    const chair = await Client.connect(first.base, chairToken);
    await chair.run({ type: "agenda.add", title: "Persisted" });
    await chair.until((v) => v.agenda.length === 1);
    chair.ws.close();
    first.app.stop();

    const second = boot(first.dataDir);
    cleanups.push(() => second.app.stop());
    expect(second.recovery()).toBeNull(); // Only ever shown once.
    const again = await Client.connect(second.base, chairToken);
    expect(again.welcome?.viewer.kind).toBe("officer");
    expect(again.view!.agenda[0]!.title).toBe("Persisted");
  });

  test("joining is validated and rate limited", async () => {
    const { base } = bootTracked();
    expect(
      (await post(`${base}/api/join`, { name: "", location: "room" })).status,
    ).toBe(400);
    expect(
      (await post(`${base}/api/join`, { name: "X", location: "moon" })).status,
    ).toBe(400);
    // A whole room behind one NAT address must get in...
    const statuses: number[] = [];
    for (let i = 0; i < 80; i++) {
      statuses.push(
        (await post(`${base}/api/join`, { name: `P${i}`, location: "remote" }))
          .status,
      );
    }
    expect(statuses.every((s) => s === 200)).toBe(true);
    // ...but a flood is cut off.
    for (let i = 0; i < 300; i++) {
      statuses.push(
        (await post(`${base}/api/join`, { name: `F${i}`, location: "remote" }))
          .status,
      );
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  });
});
