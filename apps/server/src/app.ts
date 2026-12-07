import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import type {
  CheckinLinkResponse,
  DisplayTarget,
  HostInfo,
  JoinResponse,
  PairResponse,
  PublicInfo,
  RecoverResponse,
  ScreensInfo,
  SlackStatus,
} from "@meeting/core";
import { MAX_BUNDLE_BYTES } from "@meeting/slideshow/bundle";
import {
  accountRoute,
  pairAccount,
  type AccountContext,
} from "./accountRoutes.ts";
import { serverAccounts } from "./accounts.ts";
import { DeckFiles } from "./decks.ts";
import { HostDb } from "./hostdb.ts";
import { body, fail, HttpError, json } from "./http.ts";
import { Hub, type SocketData } from "./hub.ts";
import {
  clientAddress,
  forwardedScheme,
  isLocalRequest,
  lanUrls,
  ProxyTrust,
  RateLimiter,
} from "./net.ts";
import { isSlackWebhook, postToSlack, voteResultMessage } from "./slack.ts";
import { newId } from "./tokens.ts";
import { TunnelManager, type TunnelOptions } from "./tunnel.ts";
import type { WebAssets } from "./web.ts";

export interface ServerOptions {
  dataDir: string;
  port: number;
  hostname: string;
  /**
   * A fixed public HTTPS base URL: a named tunnel's hostname, or a local HTTPS
   * proxy on the same name. Takes precedence over the managed tunnel's address.
   */
  publicUrl: string | null;
  /**
   * Development only: serve plain HTTP to other devices on the network and
   * link phones to it. Off, phones only ever get an HTTPS address, and plain
   * HTTP from another device is redirected there.
   */
  insecureLan?: boolean;
  /**
   * Addresses or CIDR ranges a reverse proxy connects from, besides loopback:
   * Caddy or nginx in another container, say. See `ProxyTrust`.
   */
  trustedProxies?: string[];
  /** Tests: how the tunnel manager finds cloudflared and releases. */
  tunnel?: Pick<TunnelOptions, "command" | "releasesApi" | "ignorePath">;
  /** Built web app to serve. `null` serves the API only (dev, tests). */
  web: WebAssets | null;
  /** Called once with the recovery code when it's first created. */
  onRecoveryCode?: (code: string) => void;
  /** The desktop app's monitors and display window. Absent when headless. */
  screens?: ScreenControl;
}

export interface ScreenControl {
  info(): ScreensInfo;
  /** Throws an `Error` with a message for the host console if it can't. */
  show(target: DisplayTarget): void;
}

const JoinSchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  pronouns: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(40))),
  location: v.picklist(["room", "remote"]),
});
const CheckinLinkSchema = v.union([
  v.strictObject({ participantId: v.pipe(v.string(), v.maxLength(64)) }),
  JoinSchema,
]);
const CheckinSchema = v.strictObject({
  code: v.pipe(v.string(), v.minLength(20), v.maxLength(200)),
});
const PairSchema = v.union([
  v.strictObject({
    code: v.pipe(v.string(), v.minLength(10), v.maxLength(100)),
    deviceName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60)),
  }),
  // No code: the signed-in account's (see accountRoutes.ts).
  v.strictObject({}),
]);
const RecoverSchema = v.strictObject({
  recoveryCode: v.pipe(v.string(), v.maxLength(100)),
});
const RoleSchema = v.strictObject({
  role: v.picklist(["chair", "facilitator"]),
});
const TitleSchema = v.strictObject({
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
});
const TunnelStartSchema = v.strictObject({
  mode: v.picklist(["quick", "named"]),
});
const TunnelNamedSchema = v.strictObject({
  /** Omit to keep the stored token. */
  token: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(20), v.maxLength(4000)),
  ),
  hostname: v.pipe(v.string(), v.trim(), v.maxLength(253)),
});
const ScreensSchema = v.strictObject({
  target: v.union([
    v.strictObject({ monitor: v.pipe(v.number(), v.integer()) }),
    v.literal("window"),
    v.null(),
  ]),
});
const SlackSchema = v.strictObject({
  webhookUrl: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500))),
});

export function startServer(options: ServerOptions) {
  const trust = new ProxyTrust(options.trustedProxies);
  mkdirSync(join(options.dataDir, "meetings"), { recursive: true });
  const host = new HostDb(join(options.dataDir, "host.sqlite"));
  let port = options.port;

  /** The HTTPS address: fixed, or the tunnel's once it's connected. */
  const httpsBase = () => options.publicUrl ?? tunnel.publicUrl;
  /** Where phones are sent. Never plain HTTP unless `insecureLan`. */
  const phoneBase = () =>
    httpsBase() ?? (options.insecureLan ? (lanUrls(port)[0] ?? null) : null);
  const publicInfo = (): PublicInfo => {
    const base = phoneBase();
    return {
      meetingTitle: hub.state.title,
      joinUrl: base ? `${base}/join` : null,
    };
  };

  let slackLast: SlackStatus["last"] = null;
  const slack = async (what: string, payload: unknown) => {
    const url = host.getSetting("slack.webhook");
    if (!url) return;
    const result = await postToSlack(url, payload);
    slackLast = {
      at: Date.now(),
      ok: result.ok,
      error: result.ok ? null : result.error,
      what,
    };
    if (!result.ok) console.warn(`Slack: ${result.error}`);
  };

  const decks = new DeckFiles(join(options.dataDir, "decks"));

  const hub = new Hub(host, join(options.dataDir, "meetings"), {
    publicInfo,
    onEvents(events, state) {
      for (const e of events) {
        if (e.type === "deck.removed") decks.remove(state.id, e.deckId);
        const corrected = e.type === "vote.result_revised";
        const vote =
          e.type === "vote.closed" || corrected ? state.votes[e.voteId] : null;
        // A practice vote is no result: nothing goes to Slack.
        if (vote && state.practiceRun === null)
          void slack(
            `${corrected ? "Corrected result" : "Result"}: ${vote.question.slice(0, 80)}`,
            voteResultMessage(state.title, vote, corrected),
          );
      }
    },
  });

  // Passkey accounts need a fixed hostname; see accounts.ts.
  const accountContext: AccountContext = {
    accounts: options.publicUrl
      ? serverAccounts(host, options.publicUrl)
      : null,
    hub,
    host,
  };

  let lastJoinUrl: string | null = null;
  const tunnel: TunnelManager = new TunnelManager({
    binDir: join(options.dataDir, "bin"),
    port: () => port,
    settings: {
      get: (k) => host.getSetting(k),
      set: (k, value) => host.setSetting(k, value),
    },
    onChange() {
      const joinUrl = publicInfo().joinUrl;
      if (joinUrl !== lastJoinUrl) {
        lastJoinUrl = joinUrl;
        hub.broadcastPublic();
      }
    },
    ...options.tunnel,
  });

  // Held in memory until someone acknowledges it on the host screen.
  let pendingRecovery = host.ensureRecoveryCode();
  if (pendingRecovery) options.onRecoveryCode?.(pendingRecovery);

  // Generous on purpose: behind the tunnel, every phone on the venue Wi-Fi
  // shares one public address, and a whole room joins in the first minutes.
  // This only stops a script flooding the participant list.
  const joinLimit = new RateLimiter(300, 60_000);
  const pairLimit = new RateLimiter(10, 60_000);
  // Global, not per address: recovery is rare, and a distributed guesser is the threat.
  const recoverLimit = new RateLimiter(5, 60_000);

  const officer = (req: Request) => {
    const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const device = token ? host.deviceByToken(token) : null;
    if (!device) throw new HttpError(401, "Pair this device first.");
    return device;
  };
  const chair = (req: Request) => {
    const device = officer(req);
    if (device.role !== "chair")
      throw new HttpError(403, "Only the chair can do that.");
    return device;
  };

  async function route(
    req: Request,
    server: Bun.Server<SocketData>,
  ): Promise<Response | undefined> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    const local = isLocalRequest(req, server);
    const ip = clientAddress(req, server, trust);

    // For container health checks and monitors: answers once the database does.
    if (path === "/health" && method === "GET") {
      host.getSetting("active_meeting");
      return json({ ok: true });
    }

    // HTTPS only for every device but this one. A request straight from the
    // network (not through the tunnel or a trusted proxy) goes to the HTTPS
    // address; one that reached a proxy over plain HTTP is sent back as HTTPS.
    if (!trust.trusts(server.requestIP(req)?.address) && !options.insecureLan) {
      const base = httpsBase();
      if (base && method === "GET" && path !== "/ws")
        return Response.redirect(`${base}${path}${url.search}`, 308);
      return fail("Use the meeting's HTTPS address.", 403);
    }
    if (forwardedScheme(req) === "http") {
      const hostHeader = req.headers.get("host");
      if (hostHeader && method === "GET")
        return Response.redirect(
          `https://${hostHeader}${path}${url.search}`,
          308,
        );
      return fail("Use HTTPS.", 403);
    }

    if (path === "/ws") {
      const ok = server.upgrade(req, {
        data: { viewer: null, lastView: null },
      });
      return ok ? undefined : fail("Expected a WebSocket upgrade.", 400);
    }

    if (path === "/api/public" && method === "GET") {
      return json(publicInfo());
    }

    if (path === "/api/join" && method === "POST") {
      if (!joinLimit.allow(ip))
        return fail("Too many attempts. Wait a minute.", 429);
      if (hub.state.config.joining !== "open")
        return fail(
          "This meeting uses check-in links. Ask at the check-in desk for yours.",
          403,
        );
      const req2 = await body(req, JoinSchema);
      const result = hub.dispatch(
        { kind: "system" },
        {
          type: "participant.add",
          name: req2.name,
          pronouns: req2.pronouns ?? "",
          location: req2.location,
        },
      );
      if (!result.ok) return fail(result.error, 409);
      const joined = result.events[0];
      if (joined?.type !== "participant.joined")
        return fail("Join failed.", 500);
      const token = host.createMemberSession(
        hub.state.id,
        joined.participant.id,
        Date.now(),
      );
      return json({
        token,
        participantId: joined.participant.id,
      } satisfies JoinResponse);
    }

    // The check-in desk: one participant's single-use link. A new one for the same
    // person cancels the old link and signs out the devices it let in.
    if (path === "/api/checkin-links" && method === "POST") {
      const device = officer(req);
      const joinUrl = publicInfo().joinUrl;
      if (!joinUrl)
        return fail(
          "There's no public address for phones yet. Start the tunnel on the host page first.",
          409,
        );
      const request = await body(req, CheckinLinkSchema);
      let participantId: string;
      if ("participantId" in request) {
        participantId = request.participantId;
        if (hub.state.participants[participantId]?.removedAt !== null)
          return fail("No such participant.", 404);
      } else {
        const result = hub.dispatch(
          {
            kind: "officer",
            deviceId: device.id,
            name: device.name,
            role: device.role,
          },
          {
            type: "participant.add",
            name: request.name,
            pronouns: request.pronouns ?? "",
            location: request.location,
          },
        );
        if (!result.ok) return fail(result.error, 409);
        const added = result.events[0];
        if (added?.type !== "participant.joined")
          return fail("Adding them failed.", 500);
        participantId = added.participant.id;
      }
      const now = Date.now();
      hub.signOutMember(
        participantId,
        "The check-in desk gave you a new link. Open that one.",
        now,
      );
      const link = host.createCheckinLink(hub.state.id, participantId, now);
      return json({
        participantId,
        url: `${joinUrl}#checkin=${link.code}`,
        expiresAt: link.expiresAt,
      } satisfies CheckinLinkResponse);
    }

    if (path === "/api/checkin" && method === "POST") {
      if (!joinLimit.allow(ip))
        return fail("Too many attempts. Wait a minute.", 429);
      const { code } = await body(req, CheckinSchema);
      const used = host.redeemCheckinLink(code, Date.now());
      if (
        !used ||
        used.meetingId !== hub.state.id ||
        hub.state.participants[used.participantId]?.removedAt !== null
      )
        return fail(
          "This check-in link was already used or has expired. Ask the check-in desk for a new one.",
          403,
        );
      const token = host.createMemberSession(
        hub.state.id,
        used.participantId,
        Date.now(),
      );
      return json({
        token,
        participantId: used.participantId,
      } satisfies JoinResponse);
    }

    if (path === "/api/pair" && method === "POST") {
      if (!pairLimit.allow(ip))
        return fail("Too many attempts. Wait a minute.", 429);
      const pairing = await body(req, PairSchema);
      if (!("code" in pairing))
        return json(await pairAccount(req, accountContext));
      const { code, deviceName } = pairing;
      const redeemed = host.redeemPairingCode(code, deviceName, Date.now());
      if (!redeemed)
        return fail("That pairing code is invalid, used, or expired.", 403);
      return json({
        token: redeemed.token,
        deviceId: redeemed.device.id,
        role: redeemed.device.role,
      } satisfies PairResponse);
    }

    if (path === "/api/recover" && method === "POST") {
      if (!recoverLimit.allow("global"))
        return fail("Too many attempts. Wait a minute.", 429);
      const { recoveryCode } = await body(req, RecoverSchema);
      if (!host.checkRecoveryCode(recoveryCode))
        return fail("That recovery code is wrong.", 403);
      const { code } = host.createPairingCode("chair", Date.now());
      return json({ pairingCode: code } satisfies RecoverResponse);
    }

    if (path === "/api/session" && method === "GET") {
      const token =
        req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
      return json(hub.authenticate(token));
    }

    if (path === "/api/meetings" && method === "POST") {
      chair(req);
      const { title } = await body(req, TitleSchema);
      hub.newMeeting(title);
      return json({ id: hub.state.id });
    }

    // ------------------------------------------------------- slide decks
    if (path === "/api/decks" && method === "POST") {
      const device = officer(req);
      const length = Number(req.headers.get("content-length") ?? 0);
      if (length > MAX_BUNDLE_BYTES)
        return fail("That deck is too large.", 413);
      const bytes = new Uint8Array(await req.arrayBuffer());
      const meetingId = hub.state.id;
      const deckId = newId();
      let unpacked;
      try {
        unpacked = decks.store(meetingId, deckId, bytes);
      } catch (e) {
        return fail((e as Error).message, 400);
      }
      const result = hub.dispatch(
        {
          kind: "officer",
          deviceId: device.id,
          name: device.name,
          role: device.role,
        },
        {
          type: "deck.add",
          deckId,
          title: unpacked.meta.title,
          fileName: unpacked.meta.fileName,
          itemId: unpacked.meta.itemId,
          slides: unpacked.slides,
        },
      );
      if (!result.ok) {
        decks.remove(meetingId, deckId);
        return fail(result.error, 409);
      }
      return json({ deckId });
    }
    const deckFile = /^\/api\/decks\/([\w-]{1,64})\/(.+)$/.exec(path);
    if (deckFile && method === "GET") {
      const [, deckId, file] = deckFile;
      const deck = hub.state.decks[deckId!];
      if (!deck) return fail("No such deck.", 404);
      if (file === "notes") {
        // Speaker notes: officers, and the member presenting this deck.
        const token =
          req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
        const { viewer } = hub.authenticate(token);
        const allowed =
          viewer.kind === "officer" ||
          (viewer.kind === "member" &&
            viewer.participantId === deck.presenterId);
        if (!allowed)
          return fail(
            "Only officers and the presenter can see the notes.",
            403,
          );
        return decks.notes(hub.state.id, deck.id) ?? fail("No notes.", 404);
      }
      return (
        decks.serve(hub.state.id, deck.id, decodeURIComponent(file!)) ??
        fail("Not found.", 404)
      );
    }

    if (path === "/api/meetings/active/log" && method === "GET") {
      chair(req);
      const scope = url.searchParams.get("scope") === "all" ? "all" : "run";
      return new Response(JSON.stringify(hub.export(scope), null, 2), {
        headers: {
          "content-type": "application/json",
          "content-disposition": `attachment; filename="meeting-${hub.state.id}.json"`,
        },
      });
    }

    const accountResponse = await accountRoute(req, path, accountContext);
    if (accountResponse) return accountResponse;

    // ------------------------------------------------- host machine only
    if (path.startsWith("/api/host")) {
      if (!local) return fail("Only available on the host machine.", 403);

      if (path === "/api/host" && method === "GET") {
        return json(hostInfo(null));
      }
      if (path === "/api/host/pairing" && method === "POST") {
        const { role } = await body(req, RoleSchema);
        return json(hostInfo(host.createPairingCode(role, Date.now())));
      }
      if (path === "/api/host/recovery/ack" && method === "POST") {
        pendingRecovery = null;
        return json({ ok: true });
      }
      if (path === "/api/host/recovery/rotate" && method === "POST") {
        pendingRecovery = host.rotateRecoveryCode();
        return json({ recoveryCode: pendingRecovery });
      }
      if (path === "/api/host/tunnel/install" && method === "POST") {
        try {
          await tunnel.install();
        } catch (err) {
          return fail((err as Error).message, 502);
        }
        return json(hostInfo(null));
      }
      if (path === "/api/host/tunnel/check" && method === "POST") {
        try {
          await tunnel.checkLatest();
        } catch (err) {
          return fail((err as Error).message, 502);
        }
        return json(hostInfo(null));
      }
      if (path === "/api/host/tunnel/start" && method === "POST") {
        const { mode } = await body(req, TunnelStartSchema);
        try {
          tunnel.start(mode);
        } catch (err) {
          return fail((err as Error).message, 409);
        }
        return json(hostInfo(null));
      }
      if (path === "/api/host/tunnel/stop" && method === "POST") {
        tunnel.stop();
        return json(hostInfo(null));
      }
      if (path === "/api/host/tunnel/named" && method === "POST") {
        const { token, hostname } = await body(req, TunnelNamedSchema);
        try {
          tunnel.configureNamed(token ?? null, hostname);
        } catch (err) {
          return fail((err as Error).message, 400);
        }
        return json(hostInfo(null));
      }
      if (path === "/api/host/slack" && method === "POST") {
        const { webhookUrl } = await body(req, SlackSchema);
        if (webhookUrl && !isSlackWebhook(webhookUrl))
          return fail(
            "That isn't a Slack incoming-webhook URL (https://hooks.slack.com/services/...).",
            400,
          );
        host.setSetting("slack.webhook", webhookUrl || null);
        slackLast = null;
        return json(hostInfo(null));
      }
      if (path === "/api/host/slack/test" && method === "POST") {
        if (!host.getSetting("slack.webhook"))
          return fail("Add a webhook first.", 409);
        await slack("Test message", {
          text: `Test from the meeting tool for "${hub.state.title}". Vote results will be posted here.`,
        });
        return json(hostInfo(null));
      }
      if (path === "/api/host/screens" && method === "POST") {
        const screens = options.screens;
        if (!screens) return fail("Only in the desktop app.", 404);
        const { target } = await body(req, ScreensSchema);
        try {
          screens.show(target);
        } catch (err) {
          return fail((err as Error).message, 409);
        }
        return json(hostInfo(null));
      }
      if (path === "/api/host/layout/clear" && method === "POST") {
        hub.layout.clear();
        return json(hostInfo(null));
      }
      const revoke = path.match(/^\/api\/host\/devices\/([a-z0-9]+)\/revoke$/);
      if (revoke && method === "POST") {
        if (!host.revokeDevice(revoke[1]!, Date.now()))
          return fail("No such device.", 404);
        hub.deviceRevoked(revoke[1]!);
        return json({ ok: true });
      }
    }

    if (path.startsWith("/api/")) return fail("Not found.", 404);
    return serveStatic(path);
  }

  function hostInfo(
    pairing: { code: string; expiresAt: number } | null,
  ): HostInfo {
    const base = phoneBase();
    return {
      pairingUrl: pairing && base ? `${base}/pair#code=${pairing.code}` : "",
      localPairingUrl: pairing
        ? `http://localhost:${port}/pair#code=${pairing.code}`
        : "",
      pairingExpiresAt: pairing?.expiresAt ?? 0,
      joinUrl: publicInfo().joinUrl,
      publicSource: options.publicUrl
        ? "fixed"
        : tunnel.publicUrl
          ? "tunnel"
          : "none",
      lanUrls: lanUrls(port),
      insecureLan: Boolean(options.insecureLan),
      tunnel: tunnel.status(),
      slack: {
        configured: Boolean(host.getSetting("slack.webhook")),
        last: slackLast,
      },
      layout: hub.layout.list(),
      recoveryCode: pendingRecovery,
      screens: options.screens?.info() ?? null,
      dataDir: options.dataDir,
      devices: host.listDevices(),
      meetings: host
        .listMeetings()
        .map((m) => ({ ...m, active: m.id === hub.state.id })),
    };
  }

  function serveStatic(path: string): Response {
    const web = options.web;
    if (!web) return fail("Not found.", 404);
    let file: Blob | null = null;
    try {
      file = path === "/" ? null : web.get(decodeURIComponent(path));
    } catch {
      // A malformed %-escape: not a file, so it gets the app shell.
    }
    if (file) {
      const immutable = path.startsWith("/assets/");
      return new Response(file, {
        headers: immutable
          ? { "cache-control": "public, max-age=31536000, immutable" }
          : {},
      });
    }
    // A stale hashed asset is gone for good; the app shell isn't it.
    if (path.startsWith("/assets/")) return fail("Not found.", 404);
    // Client-side routes all serve the app shell.
    return new Response(web.get("/index.html"), {
      headers: { "cache-control": "no-cache" },
    });
  }

  const server = Bun.serve<SocketData>({
    port: options.port,
    hostname: options.hostname,
    // Deck uploads (compiled in the browser, zipped) can be large.
    maxRequestBodySize: MAX_BUNDLE_BYTES,
    async fetch(req, server) {
      try {
        return await route(req, server);
      } catch (err) {
        if (err instanceof HttpError) return fail(err.message, err.status);
        console.error(err);
        return fail("Server error.", 500);
      }
    },
    websocket: {
      open: (ws) => hub.opened(ws),
      close: (ws) => hub.closed(ws),
      message: (ws, msg) => hub.message(ws, msg),
      maxPayloadLength: 64 * 1024,
    },
  });
  port = server.port ?? options.port;
  const ready = tunnel.init().catch((err) => {
    console.error("cloudflared:", err);
  });

  return {
    server,
    hub,
    host,
    tunnel,
    /** Resolves once cloudflared has been looked for (and restarted, if it was on). */
    ready,
    get port() {
      return port;
    },
    stop() {
      tunnel.shutdown();
      hub.close();
      server.stop(true);
      host.close();
    },
  };
}
