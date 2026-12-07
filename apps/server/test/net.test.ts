import { describe, expect, test } from "bun:test";
import { networkInterfaces } from "node:os";
import { parseIp, ProxyTrust } from "../src/net.ts";
import { bootTracked } from "./helpers.ts";

describe("parseIp", () => {
  test("reads IPv4, IPv6 and IPv4-mapped IPv6", () => {
    expect(parseIp("10.0.0.1")).toEqual({ bits: 0x0a000001n, v6: false });
    expect(parseIp("::ffff:10.0.0.1")).toEqual({
      bits: 0x0a000001n,
      v6: false,
    });
    expect(parseIp("::1")).toEqual({ bits: 1n, v6: true });
    expect(parseIp("fd00::1:2")?.bits).toBe((0xfd00n << 112n) | 0x10002n);
    expect(parseIp("fe80::1%eth0")?.bits).toBe((0xfe80n << 112n) | 1n);
  });

  test("refuses what isn't an address", () => {
    for (const bad of ["", "10.0.0", "10.0.0.256", "1::2::3", "g::1", "host"])
      expect(parseIp(bad)).toBeNull();
    expect(parseIp("1:2:3:4:5:6:7")).toBeNull();
  });
});

describe("ProxyTrust", () => {
  test("always trusts loopback, and nothing else by default", () => {
    const trust = new ProxyTrust();
    expect(trust.trusts("127.0.0.1")).toBe(true);
    expect(trust.trusts("::1")).toBe(true);
    expect(trust.trusts("::ffff:127.0.0.1")).toBe(true);
    expect(trust.trusts("172.20.0.2")).toBe(false);
    expect(trust.trusts(undefined)).toBe(false);
  });

  test("trusts the given addresses and ranges", () => {
    const trust = new ProxyTrust(["172.20.0.0/16", "10.1.2.3", "fd00::/8"]);
    expect(trust.trusts("172.20.255.4")).toBe(true);
    expect(trust.trusts("::ffff:172.20.0.9")).toBe(true);
    expect(trust.trusts("172.21.0.1")).toBe(false);
    expect(trust.trusts("10.1.2.3")).toBe(true);
    expect(trust.trusts("10.1.2.4")).toBe(false);
    expect(trust.trusts("fd12::5")).toBe(true);
    expect(trust.trusts("fe80::1")).toBe(false);
  });

  test("refuses an entry that isn't an address or range", () => {
    for (const bad of ["caddy", "10.0.0.0/33", "10.0.0.0/8/1", "::/129"])
      expect(() => new ProxyTrust([bad])).toThrow(
        "Not an IP address or CIDR range",
      );
  });
});

/** An address of this machine that isn't loopback, if it has one. */
const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((i) => i && i.family === "IPv4" && !i.internal)?.address;

describe.skipIf(!lanAddress)("a reverse proxy on another address", () => {
  test("is sent to HTTPS unless trusted", async () => {
    const lan = `http://${lanAddress}`;
    const { app } = bootTracked({ hostname: "0.0.0.0" });
    const direct = await fetch(`${lan}:${app.port}/api/public`, {
      redirect: "manual",
    });
    expect(direct.status).toBe(308);
    expect(direct.headers.get("location")).toBe(
      "https://meeting.example/api/public",
    );
    // Health checks answer however they arrive.
    expect((await fetch(`${lan}:${app.port}/health`)).status).toBe(200);

    const proxied = bootTracked({
      hostname: "0.0.0.0",
      trustedProxies: [`${lanAddress}/32`],
    });
    const res = await fetch(`${lan}:${proxied.app.port}/api/public`, {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-for": "198.51.100.7",
      },
    });
    expect(res.status).toBe(200);
    // Still not the host console: that's for this machine's own browser.
    const host = await fetch(`${lan}:${proxied.app.port}/api/host`);
    expect(host.status).toBe(403);
  });
});
