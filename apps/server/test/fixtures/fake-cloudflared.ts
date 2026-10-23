/**
 * Stands in for cloudflared in tests: prints what the real one prints on the
 * lines the tunnel manager reads, then stays up until killed.
 */
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("cloudflared version 2026.10.3 (built 2026-10-20-1200 UTC)");
  process.exit(0);
}
const log = (line: string) => console.error(`2026-10-23T20:00:00Z ${line}`);
if (args.includes("--url")) {
  log("INF Requesting new quick Tunnel on trycloudflare.com...");
  log("INF |  https://fuzzy-test-words.trycloudflare.com  |");
} else {
  // Named tunnels get their token from the environment, never argv.
  log(`INF token ${process.env.TUNNEL_TOKEN ? "present" : "missing"}`);
}
await Bun.sleep(30);
log(
  "INF Registered tunnel connection connIndex=0 location=sjc07 protocol=quic",
);
setInterval(() => {}, 60_000);

export {};
