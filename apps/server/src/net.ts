import { networkInterfaces } from "node:os";
import type { Server } from "bun";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Headers a proxy or tunnel adds. cloudflared runs on this machine and so
 * connects from loopback: without this check, everyone on the internet would
 * count as "local".
 */
const PROXY_HEADERS = [
  "cf-connecting-ip",
  "cf-ray",
  "x-forwarded-for",
  "x-real-ip",
  "forwarded",
];

/** True only for a browser running on the host machine itself. */
export function isLocalRequest(req: Request, server: Server<unknown>): boolean {
  const ip = server.requestIP(req)?.address;
  if (!ip || !LOOPBACK.has(ip)) return false;
  return !PROXY_HEADERS.some((h) => req.headers.has(h));
}

/** The client's address, for rate limiting. Trusts the tunnel's header only from loopback. */
export function clientAddress(req: Request, server: Server<unknown>): string {
  const ip = server.requestIP(req)?.address ?? "unknown";
  if (LOOPBACK.has(ip)) {
    return req.headers.get("cf-connecting-ip") ?? ip;
  }
  return ip;
}

/**
 * How likely an address is to be the one phones on the venue network can
 * reach. Lower is better: home/venue ranges first, then larger private
 * ranges, then VPN-style carrier-grade NAT (Tailscale and friends) last.
 * Link-local addresses are useless to anyone else and are dropped.
 */
function addressRank(ip: string): number | null {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  if (a === 169 && b === 254) return null;
  if (a === 192 && b === 168) return 0;
  if (a === 10) return 1;
  if (a === 172 && b >= 16 && b <= 31) return 2;
  if (a === 100 && b >= 64 && b <= 127) return 4;
  return 3;
}

/**
 * `http://<address>:<port>` for each usable IPv4 interface, most likely
 * reachable first. A guess: machines with VPNs and virtual switches have many
 * candidates, which is why `--public-url` exists.
 */
export function lanUrls(port: number): string[] {
  const found: { ip: string; rank: number }[] = [];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      const rank = addressRank(a.address);
      if (rank !== null) found.push({ ip: a.address, rank });
    }
  }
  return found
    .sort((x, y) => x.rank - y.rank)
    .map(({ ip }) => `http://${ip}:${port}`);
}

/** A fixed-window rate limiter. Enough to stop a script hammering join or recovery. */
export class RateLimiter {
  private readonly hits = new Map<
    string,
    { windowStart: number; count: number }
  >();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const hit = this.hits.get(key);
    if (!hit || now - hit.windowStart >= this.windowMs) {
      this.hits.set(key, { windowStart: now, count: 1 });
      if (this.hits.size > 10_000) this.prune(now);
      return true;
    }
    hit.count++;
    return hit.count <= this.limit;
  }

  private prune(now: number) {
    for (const [key, hit] of this.hits) {
      if (now - hit.windowStart >= this.windowMs) this.hits.delete(key);
    }
  }
}
