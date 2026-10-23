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

/** `http://<address>:<port>` for each non-internal IPv4 interface. */
export function lanUrls(port: number): string[] {
  const urls: string[] = [];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4" && !a.internal)
        urls.push(`http://${a.address}:${port}`);
    }
  }
  return urls;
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
