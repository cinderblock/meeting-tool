import type { ElectrobunConfig } from "electrobun";

export default {
  app: {
    name: "SV DSA Meeting",
    identifier: "org.sv-dsa.meeting-tool",
    version: "0.1.0",
  },
  build: {
    mainProcess: "bun",
    bun: { entrypoint: "src/main.ts" },
    // The built web app (`bun run build` at the root), served by the server.
    copy: { "../web/dist": "web" },
    mac: { bundleCEF: false },
    linux: { bundleCEF: false },
    win: { bundleCEF: false },
  },
} satisfies ElectrobunConfig;
