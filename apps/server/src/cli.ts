import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { startServer } from "./app.ts";
import { lanUrls } from "./net.ts";
import type { WebAssets } from "./web.ts";

export interface Build {
  /** The web app: `--web <dir>` if given, else this build's own copy. */
  findWeb(dir: string | undefined): WebAssets | null;
  /** Where meetings are kept unless `--data` says otherwise. */
  defaultData: string;
  version: string;
}

/** The server's command line, shared by `bun src/main.ts` and the binary. */
export function main(build: Build) {
  const { values } = parseArgs({
    options: {
      data: { type: "string", default: build.defaultData },
      version: { type: "boolean", default: false },
      port: { type: "string", default: process.env.MEETING_PORT ?? "7790" },
      host: { type: "string" },
      "public-url": { type: "string", default: process.env.MEETING_PUBLIC_URL },
      "insecure-lan": { type: "boolean", default: false },
      web: { type: "string" },
    },
  });

  if (values.version) {
    console.log(`meeting-server ${build.version}`);
    process.exit(0);
  }

  const publicUrl = values["public-url"]?.replace(/\/$/, "") ?? null;
  if (publicUrl && !publicUrl.startsWith("https://")) {
    console.error(
      "--public-url must be an https:// address: phones only get HTTPS.",
    );
    process.exit(2);
  }
  const insecureLan = values["insecure-lan"];
  // Loopback only by default: other devices arrive through cloudflared or a
  // local HTTPS proxy, both of which connect from this machine.
  const hostname = values.host ?? (insecureLan ? "0.0.0.0" : "127.0.0.1");

  const web = build.findWeb(values.web);
  if (!web)
    console.warn(
      "No built web app found (run `bun run build`): serving the API only.",
    );

  const app = startServer({
    dataDir: resolve(values.data),
    port: Number(values.port),
    hostname,
    publicUrl,
    insecureLan,
    web,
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

  console.log(`Meeting server ${build.version} on port ${app.port}`);
  console.log(
    `  Host console (this machine only): http://localhost:${app.port}/host`,
  );
  if (publicUrl) console.log(`  Public: ${publicUrl}`);
  if (insecureLan) {
    for (const url of lanUrls(app.port))
      console.log(`  On the network (plain HTTP, development only): ${url}`);
  } else if (!publicUrl) {
    console.log(
      "  Phones need an HTTPS address: start the tunnel on the host console.",
    );
  }
  console.log(`  Data: ${resolve(values.data)}`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      app.stop();
      process.exit(0);
    });
  }
}
