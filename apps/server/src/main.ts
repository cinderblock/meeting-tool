import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { startServer } from "./app.ts";
import { lanUrls } from "./net.ts";

const { values } = parseArgs({
  options: {
    data: { type: "string", default: "./data" },
    port: { type: "string", default: process.env.MEETING_PORT ?? "7790" },
    host: { type: "string", default: "0.0.0.0" },
    "public-url": { type: "string", default: process.env.MEETING_PUBLIC_URL },
    web: { type: "string" },
  },
});

const webDist = values.web ?? resolve(import.meta.dir, "../../web/dist");

const app = startServer({
  dataDir: resolve(values.data),
  port: Number(values.port),
  hostname: values.host,
  publicUrl: values["public-url"]?.replace(/\/$/, "") ?? null,
  webDist: (await Bun.file(resolve(webDist, "index.html")).exists())
    ? webDist
    : null,
  onRecoveryCode(code) {
    const lines = [
      "RECOVERY CODE: shown once. Keep it in the password vault.",
      "",
      code,
      "",
      "It re-pairs a chair device if every officer device is lost.",
    ];
    const width = Math.max(...lines.map((l) => l.length));
    const bar = "─".repeat(width + 4);
    const box = [
      `┌${bar}┐`,
      ...lines.map((l) => `│  ${l.padEnd(width)}  │`),
      `└${bar}┘`,
    ];
    console.log(["", ...box.map((l) => `  ${l}`), ""].join("\n"));
  },
});

console.log(`Meeting server on port ${app.port}`);
console.log(
  `  Host console (this machine only): http://localhost:${app.port}/host`,
);
for (const url of lanUrls(app.port)) console.log(`  On the network: ${url}`);
console.log(`  Data: ${resolve(values.data)}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.stop();
    process.exit(0);
  });
}
