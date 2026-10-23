import { existsSync, mkdirSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";
import * as v from "valibot";
import type {
  HostInfo,
  JoinResponse,
  PairResponse,
  PublicInfo,
  RecoverResponse,
} from "@meeting/core";
import { HostDb } from "./hostdb.ts";
import { Hub, type SocketData } from "./hub.ts";
import { clientAddress, isLocalRequest, lanUrls, RateLimiter } from "./net.ts";

export interface ServerOptions {
  dataDir: string;
  port: number;
  hostname: string;
  /** The public base URL (the tunnel's), used in join and pairing links. */
  publicUrl: string | null;
  /** Built web app to serve. `null` serves the API only (dev, tests). */
  webDist: string | null;
  /** Called once with the recovery code when it's first created. */
  onRecoveryCode?: (code: string) => void;
}

const JoinSchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  pronouns: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(40))),
  location: v.picklist(["room", "remote"]),
});
const PairSchema = v.strictObject({
  code: v.pipe(v.string(), v.minLength(10), v.maxLength(100)),
  deviceName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60)),
});
const RecoverSchema = v.strictObject({
  recoveryCode: v.pipe(v.string(), v.maxLength(100)),
});
const RoleSchema = v.strictObject({
  role: v.picklist(["chair", "facilitator"]),
});
const TitleSchema = v.strictObject({
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
});

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (error: string, status: number) => json({ error }, status);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function body<T>(
  req: Request,
  schema: v.GenericSchema<unknown, T>,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Expected a JSON body.");
  }
  const result = v.safeParse(schema, raw);
  if (!result.success)
    throw new HttpError(400, result.issues[0]?.message ?? "Invalid request.");
  return result.output;
}

export function startServer(options: ServerOptions) {
  mkdirSync(join(options.dataDir, "meetings"), { recursive: true });
  const host = new HostDb(join(options.dataDir, "host.sqlite"));
  const hub = new Hub(host, join(options.dataDir, "meetings"));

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

  let port = options.port;
  const baseUrl = () =>
    options.publicUrl ?? lanUrls(port)[0] ?? `http://localhost:${port}`;
  const webRoot = options.webDist ? resolve(options.webDist) : null;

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
    const ip = clientAddress(req, server);

    if (path === "/ws") {
      const ok = server.upgrade(req, {
        data: { viewer: null, lastView: null },
      });
      return ok ? undefined : fail("Expected a WebSocket upgrade.", 400);
    }

    if (path === "/api/public" && method === "GET") {
      return json({
        meetingTitle: hub.state.title,
        joinUrl: `${baseUrl()}/join`,
      } satisfies PublicInfo);
    }

    if (path === "/api/join" && method === "POST") {
      if (!joinLimit.allow(ip))
        return fail("Too many attempts. Wait a minute.", 429);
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

    if (path === "/api/pair" && method === "POST") {
      if (!pairLimit.allow(ip))
        return fail("Too many attempts. Wait a minute.", 429);
      const { code, deviceName } = await body(req, PairSchema);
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

    if (path === "/api/meetings/active/log" && method === "GET") {
      chair(req);
      return new Response(JSON.stringify(hub.log, null, 2), {
        headers: {
          "content-type": "application/json",
          "content-disposition": `attachment; filename="meeting-${hub.state.id}.json"`,
        },
      });
    }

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
    return {
      pairingUrl: pairing ? `${baseUrl()}/pair#code=${pairing.code}` : "",
      pairingExpiresAt: pairing?.expiresAt ?? 0,
      joinUrl: `${baseUrl()}/join`,
      lanUrls: lanUrls(port),
      recoveryCode: pendingRecovery,
      devices: host.listDevices(),
      meetings: host
        .listMeetings()
        .map((m) => ({ ...m, active: m.id === hub.state.id })),
    };
  }

  function serveStatic(path: string): Response {
    if (!webRoot) return fail("Not found.", 404);
    const file = normalize(join(webRoot, decodeURIComponent(path)));
    if (
      file.startsWith(webRoot + sep) &&
      existsSync(file) &&
      !file.endsWith(sep)
    ) {
      const f = Bun.file(file);
      if (f.size > 0 || path.includes(".")) {
        const immutable = path.startsWith("/assets/");
        return new Response(f, {
          headers: immutable
            ? { "cache-control": "public, max-age=31536000, immutable" }
            : {},
        });
      }
    }
    // Client-side routes all serve the app shell.
    return new Response(Bun.file(join(webRoot, "index.html")), {
      headers: { "cache-control": "no-cache" },
    });
  }

  const server = Bun.serve<SocketData>({
    port: options.port,
    hostname: options.hostname,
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

  return {
    server,
    hub,
    host,
    get port() {
      return port;
    },
    stop() {
      hub.close();
      server.stop(true);
      host.close();
    },
  };
}
