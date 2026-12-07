import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  DisplayTarget,
  HostInfo,
  MeetingExport,
  PublicInfo,
  ServerMessage,
} from "@meeting/core";
import {
  boot,
  bootTracked,
  Client,
  cleanups,
  joinAs,
  pairChair,
  post,
} from "./helpers.ts";
import { embeddedAssets } from "../src/web.ts";

const FAKE_CLOUDFLARED = [
  process.execPath,
  join(import.meta.dir, "fixtures", "fake-cloudflared.ts"),
];

const hostInfo = async (base: string) =>
  (await (await fetch(`${base}/api/host`)).json()) as HostInfo;

async function eventually<T>(f: () => Promise<T>, ok: (t: T) => boolean) {
  let value = await f();
  for (let i = 0; i < 50 && !ok(value); i++) {
    await Bun.sleep(50);
    value = await f();
  }
  expect(ok(value)).toBe(true);
  return value;
}

/** A local stand-in for a Slack webhook, recording what it's sent. */
function fakeSlack() {
  const received: unknown[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      received.push(await req.json());
      return new Response("ok");
    },
  });
  cleanups.push(() => server.stop(true));
  return { url: `http://127.0.0.1:${server.port}/hook`, received };
}

describe("voting end to end", () => {
  test("a practice vote posts nothing to Slack", async () => {
    const { base, app } = bootTracked();
    const slack = fakeSlack();
    app.host.setSetting("slack.webhook", slack.url);
    const chair = await Client.connect(base, await pairChair(base));
    await joinAs(base, "Ana");
    await chair.until((v) => v.officer!.participants.length === 1);
    await chair.run({
      type: "participant.credential",
      id: chair.view!.officer!.participants[0]!.id,
      voting: true,
    });
    await chair.run({ type: "meeting.start" });
    const opened = await chair.run({ type: "vote.open", question: "Practice" });
    expect(opened.ok).toBe(true);
    await chair.until((v) => v.vote?.status === "open");
    const voteId = chair.view!.vote!.id;
    expect((await chair.run({ type: "vote.close", voteId })).ok).toBe(true);
    await chair.until((v) => v.vote?.status === "closed");
    await Bun.sleep(300);
    expect(slack.received).toEqual([]);
  });

  test("credential, vote, close: the display sees counts, then the result; Slack gets it", async () => {
    const { base, app } = bootTracked();
    const slack = fakeSlack();
    // The API only accepts hooks.slack.com; tests point it at the fake directly.
    app.host.setSetting("slack.webhook", slack.url);

    const chair = await Client.connect(base, await pairChair(base));
    // Only the real meeting's results go to Slack.
    expect((await chair.run({ type: "meeting.restart", real: true })).ok).toBe(
      true,
    );
    const ana = await Client.connect(base, await joinAs(base, "Ana"));
    const ben = await Client.connect(base, await joinAs(base, "Ben"));
    const display = await Client.connect(base, null);
    await chair.until((v) => v.officer!.participants.length === 2);
    for (const p of chair.view!.officer!.participants)
      expect(
        (
          await chair.run({
            type: "participant.credential",
            id: p.id,
            voting: true,
          })
        ).ok,
      ).toBe(true);
    await chair.run({ type: "meeting.start" });
    const opened = await chair.run({
      type: "vote.open",
      question: "Adopt the agenda as amended",
      threshold: "majority",
    });
    expect(opened.ok).toBe(true);
    await ana.until((v) => v.vote?.status === "open" && v.me!.canVote);
    const voteId = ana.view!.vote!.id;

    expect(
      (await ana.run({ type: "vote.cast", voteId, choice: "yes" })).ok,
    ).toBe(true);
    await display.until((v) => v.vote?.cast === 1);
    expect(display.view!.vote!.tally).toBeNull();
    await chair.until((v) => v.vote?.tally?.yes === 1);
    expect(chair.view!.officer!.notVoted.map((p) => p.name)).toEqual(["Ben"]);

    await ben.run({ type: "vote.cast", voteId, choice: "no" });
    await ben.run({ type: "vote.cast", voteId, choice: "yes" });
    expect((await chair.run({ type: "vote.close", voteId })).ok).toBe(true);
    await display.until((v) => v.vote?.result?.passed === true);
    expect(display.view!.vote!.result!.total).toEqual({
      yes: 2,
      no: 0,
      abstain: 0,
    });

    await eventually(
      async () => slack.received.length,
      (n) => n === 1,
    );
    const message = JSON.stringify(slack.received[0]);
    expect(message).toContain("Adopt the agenda as amended");
    expect(message).toContain("2 yes · 0 no · 0 abstain");
    // Never names, even though the server knows them.
    expect(message).not.toContain("Ana");
    const info = await hostInfo(base);
    expect(info.slack).toMatchObject({ configured: true, last: { ok: true } });
  });

  test("a secret vote with a hand count survives a restart; the export never links voter to choice", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "meeting-test-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const first = boot(dataDir);
    const slack = fakeSlack();
    first.app.host.setSetting("slack.webhook", slack.url);
    const chairToken = await pairChair(first.base);
    const chair = await Client.connect(first.base, chairToken);
    await chair.run({ type: "meeting.restart", real: true });
    const ana = await Client.connect(
      first.base,
      await joinAs(first.base, "Ana"),
    );
    await joinAs(first.base, "Cai");
    await chair.until((v) => v.officer!.participants.length === 2);
    for (const p of chair.view!.officer!.participants) {
      await chair.run({
        type: "participant.credential",
        id: p.id,
        voting: true,
      });
      if (p.name === "Cai")
        await chair.run({
          type: "participant.set_voting",
          id: p.id,
          method: "hand",
          room: "Main room",
        });
    }
    await chair.run({ type: "meeting.start" });
    await chair.run({
      type: "vote.open",
      question: "Elect a chair",
      mode: "secret",
    });
    await ana.until((v) => v.vote?.status === "open");
    const voteId = ana.view!.vote!.id;
    expect(
      (await ana.run({ type: "vote.cast", voteId, choice: "no" })).ok,
    ).toBe(true);
    await ana.until((v) => v.me!.voted && v.me!.ballot === null);
    const entered = await chair.run({
      type: "vote.hand_enter",
      voteId,
      room: "Main room",
      kind: "tally",
      tally: { yes: 1, no: 0, abstain: 0 },
      supersedes: null,
      note: "",
    });
    expect(entered.ok).toBe(true);
    await chair.run({ type: "vote.close", voteId });
    await chair.until((v) => v.vote?.status === "closed");
    const closed = chair.view!.vote!.result!;
    expect(closed.total).toEqual({ yes: 1, no: 1, abstain: 0 });
    await eventually(
      async () => slack.received.length,
      (n) => n === 1,
    );
    first.app.stop();

    const second = boot(dataDir);
    cleanups.push(() => second.app.stop());
    const again = await Client.connect(second.base, chairToken);
    expect(again.view!.voteHistory[0]!.result).toEqual(closed);
    const res = await fetch(`${second.base}/api/meetings/active/log`, {
      headers: { authorization: `Bearer ${chairToken}` },
    });
    const record = (await res.json()) as MeetingExport;
    expect(record.secretBallots).toEqual([{ voteId, choice: "no" }]);
    const castEvent = record.events.find((e) => e.type === "vote.secret_cast");
    expect(castEvent).toBeDefined();
    expect(JSON.stringify(castEvent)).not.toContain('"no"');
  });

  test("the Slack setting only takes an incoming-webhook URL", async () => {
    const { base } = bootTracked();
    const bad = await post(`${base}/api/host/slack`, {
      webhookUrl: "https://example.com/steal",
    });
    expect(bad.status).toBe(400);
    const good = await post(`${base}/api/host/slack`, {
      webhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
    });
    expect(((await good.json()) as HostInfo).slack.configured).toBe(true);
  });
});

describe("HTTPS only for phones", () => {
  test("with no HTTPS address there's no join link, and pairing is local-only", async () => {
    const { base } = bootTracked({ publicUrl: null });
    const info = (await (
      await fetch(`${base}/api/public`)
    ).json()) as PublicInfo;
    expect(info.joinUrl).toBeNull();
    const host = (await (
      await post(`${base}/api/host/pairing`, { role: "chair" })
    ).json()) as HostInfo;
    expect(host.pairingUrl).toBe("");
    expect(host.localPairingUrl).toStartWith("http://localhost:");
    expect(host.publicSource).toBe("none");
  });

  test("a fixed public URL is what phones get, pushed over the socket", async () => {
    const { base } = bootTracked();
    const ws = new WebSocket(`${base.replace("http", "ws")}/ws`);
    cleanups.push(() => ws.close());
    const got = new Promise<ServerMessage>((resolve) => {
      ws.onmessage = (e) => {
        const msg = JSON.parse(String(e.data)) as ServerMessage;
        if (msg.t === "public") resolve(msg);
      };
    });
    await new Promise((r) => (ws.onopen = r));
    ws.send(JSON.stringify({ t: "hello", token: null }));
    expect(await got).toMatchObject({
      info: { joinUrl: "https://meeting.example/join" },
    });
  });

  test("a request that reached a proxy over plain HTTP is sent to HTTPS", async () => {
    const { base } = bootTracked();
    const res = await fetch(`${base}/join?x=1`, {
      headers: { "x-forwarded-proto": "http", host: "meeting.example" },
      redirect: "manual",
    });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(
      "https://meeting.example/join?x=1",
    );
    const cf = await fetch(`${base}/api/public`, {
      headers: { "cf-visitor": '{"scheme":"https"}' },
    });
    expect(cf.status).toBe(200);
  });
});

describe("cloudflared", () => {
  test("a quick tunnel's address becomes the join link, live", async () => {
    const { base, app } = bootTracked({
      publicUrl: null,
      tunnel: { command: FAKE_CLOUDFLARED },
    });
    await app.ready;
    const display = await Client.connect(base, null);
    let joinUrl: string | null | undefined;
    display.ws.addEventListener("message", (e) => {
      const msg = JSON.parse(String(e.data)) as ServerMessage;
      if (msg.t === "public") joinUrl = msg.info.joinUrl;
    });

    const started = await post(`${base}/api/host/tunnel/start`, {
      mode: "quick",
    });
    expect(started.status).toBe(200);
    const info = await eventually(
      () => hostInfo(base),
      (i) => i.tunnel.state === "connected",
    );
    expect(info.tunnel.url).toBe("https://fuzzy-test-words.trycloudflare.com");
    expect(info.joinUrl).toBe(
      "https://fuzzy-test-words.trycloudflare.com/join",
    );
    expect(info.publicSource).toBe("tunnel");
    await eventually(
      async () => joinUrl,
      (u) => u?.endsWith("/join") === true,
    );

    await post(`${base}/api/host/tunnel/stop`, {});
    const stopped = await hostInfo(base);
    expect(stopped.tunnel.state).toBe("stopped");
    expect(stopped.joinUrl).toBeNull();
  });

  test("a named tunnel gets its token through the environment, not argv", async () => {
    const { base, app } = bootTracked({
      publicUrl: null,
      tunnel: { command: FAKE_CLOUDFLARED },
    });
    await app.ready;
    expect(
      (await post(`${base}/api/host/tunnel/start`, { mode: "named" })).status,
    ).toBe(409);
    const token = "eyJhIjoiZmFrZS1hY2NvdW50In0-fake-tunnel-token";
    await post(`${base}/api/host/tunnel/named`, {
      hostname: "meeting.example.org",
      token,
    });
    await post(`${base}/api/host/tunnel/start`, { mode: "named" });
    const info = await eventually(
      () => hostInfo(base),
      (i) => i.tunnel.state === "connected",
    );
    expect(info.joinUrl).toBe("https://meeting.example.org/join");
    expect(info.tunnel.log.join("\n")).toContain("token present");
    expect(info.tunnel.log.join("\n")).not.toContain(token);
    expect(JSON.stringify(info)).not.toContain(token);
    await post(`${base}/api/host/tunnel/stop`, {});
  });

  test("a download is installed only if its SHA-256 matches GitHub's digest", async () => {
    const asset = new TextEncoder().encode("not really cloudflared");
    const digest = new Bun.CryptoHasher("sha256").update(asset).digest("hex");
    let published = `sha256:${digest}`;
    const name =
      process.platform === "win32"
        ? "cloudflared-windows-amd64.exe"
        : process.platform === "darwin"
          ? null
          : `cloudflared-linux-${process.arch === "x64" ? "amd64" : process.arch}`;
    if (!name) return; // The macOS asset is a tarball; covered by hand.
    const releases: Bun.Server<undefined> = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const url = new URL(req.url);
        if (url.pathname === "/latest")
          return Response.json({
            tag_name: "2099.1.0",
            assets: [
              {
                name,
                browser_download_url: `http://127.0.0.1:${releases.port}/asset`,
                digest: published,
              },
            ],
          });
        return new Response(asset);
      },
    });
    cleanups.push(() => releases.stop(true));
    const { base, dataDir, app } = bootTracked({
      publicUrl: null,
      tunnel: {
        ignorePath: true,
        releasesApi: `http://127.0.0.1:${releases.port}/latest`,
      },
    });
    await app.ready;
    const exe = process.platform === "win32" ? ".exe" : "";
    const target = join(dataDir, "bin", `cloudflared-2099.1.0${exe}`);

    published = `sha256:${"0".repeat(64)}`;
    const refused = await post(`${base}/api/host/tunnel/install`, {});
    expect(refused.status).toBe(502);
    expect(((await refused.json()) as { error: string }).error).toContain(
      "Checksum mismatch",
    );
    expect(existsSync(target)).toBe(false);

    published = `sha256:${digest}`;
    const ok = await post(`${base}/api/host/tunnel/install`, {});
    expect(ok.status).toBe(200);
    expect(existsSync(target)).toBe(true);
    const info = (await ok.json()) as HostInfo;
    expect(info.tunnel.binary).toMatchObject({ path: target, managed: true });
    expect(info.tunnel.latest).toBe("2099.1.0");
  });
});

describe("layout reports", () => {
  test("a client's report of cropped text reaches the host console", async () => {
    const { base } = bootTracked();
    const display = await Client.connect(base, null);
    display.ws.send(
      JSON.stringify({
        t: "layout",
        page: "display/standard",
        viewport: "1280×720",
        issues: [
          {
            kind: "clipped",
            where: "section.d-panel > ol.d-queue",
            text: "Maria Guadalupe Hernández-Villanueva",
            overBy: 42,
          },
        ],
      }),
    );
    const info = await eventually(
      () => hostInfo(base),
      (i) => i.layout.length === 1,
    );
    expect(info.layout[0]).toMatchObject({
      page: "display/standard",
      clients: 1,
      issues: [{ kind: "clipped", overBy: 42 }],
    });
    await post(`${base}/api/host/layout/clear`, {});
    expect((await hostInfo(base)).layout).toEqual([]);
  });
});

describe("the single-file binary's web app", () => {
  test("embedded files are served with the right types; app routes get the shell", async () => {
    // Stand-ins for the files `bun build --compile` embeds, under names that
    // don't keep their extensions (as embedded ones don't).
    const dir = mkdtempSync(join(tmpdir(), "meeting-embed-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const at = (name: string, body: string) => {
      writeFileSync(join(dir, name), body);
      return join(dir, name);
    };
    const { base } = bootTracked({
      web: embeddedAssets({
        "/index.html": at("a", "<!doctype html><title>shell</title>"),
        "/assets/index-abc.js": at("b", "console.log(1)"),
      }),
    });
    const get = async (path: string) => {
      const res = await fetch(`${base}${path}`);
      return [res.status, res.headers.get("content-type"), await res.text()];
    };
    expect(await get("/assets/index-abc.js")).toEqual([
      200,
      "text/javascript;charset=utf-8",
      "console.log(1)",
    ]);
    expect((await get("/display"))[2]).toContain("shell");
    expect((await get("/"))[1]).toStartWith("text/html");
    expect((await get("/assets/gone-old.js"))[0]).toBe(404);
    expect((await get("/%E0%A4%A"))[2]).toContain("shell");
  });
});

describe("the desktop app's screens", () => {
  test("only the desktop app has them", async () => {
    const { base } = bootTracked();
    expect((await hostInfo(base)).screens).toBeNull();
    const res = await post(`${base}/api/host/screens`, { target: "window" });
    expect(res.status).toBe(404);
  });

  test("the host console moves the display between screens", async () => {
    let showing = null as DisplayTarget;
    const { base } = bootTracked({
      screens: {
        info: () => ({
          monitors: [{ id: 7, width: 1920, height: 1080, primary: true }],
          showing,
        }),
        show(target) {
          if (target && target !== "window" && target.monitor !== 7)
            throw new Error("That screen isn't connected any more.");
          showing = target;
        },
      },
    });
    expect((await hostInfo(base)).screens?.monitors).toHaveLength(1);

    const moved = await post(`${base}/api/host/screens`, {
      target: { monitor: 7 },
    });
    expect(((await moved.json()) as HostInfo).screens?.showing).toEqual({
      monitor: 7,
    });

    const gone = await post(`${base}/api/host/screens`, {
      target: { monitor: 8 },
    });
    expect(gone.status).toBe(409);
    expect(await gone.json()).toEqual({
      error: "That screen isn't connected any more.",
    });

    const bad = await post(`${base}/api/host/screens`, { target: "tv" });
    expect(bad.status).toBe(400);
    expect(showing).toEqual({ monitor: 7 });

    await post(`${base}/api/host/screens`, { target: null });
    expect((await hostInfo(base)).screens?.showing).toBeNull();
  });
});
