/**
 * The desktop app: the meeting server running in Electrobun's Bun process,
 * with the host console and the display in native windows. Everything else
 * (chair, members, the tunnel) works exactly as with the headless server.
 *
 * `MEETING_SELF_TEST=1` runs `selfTest.ts` against a throwaway data folder
 * and quits with its result (`bun run test:desktop`).
 */
import Electrobun, { PATHS, Utils } from "electrobun/bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DisplayTarget } from "@meeting/core";
import { startServer } from "../../server/src/app.ts";
import { dirAssets } from "../../server/src/web.ts";
import { DisplayWindows } from "./screens.ts";
import { Pages } from "./windows.ts";

const selfTest = process.env.MEETING_SELF_TEST === "1";
/** Fixed, because a named tunnel is configured in Cloudflare against it. */
const PORT = Number(process.env.MEETING_PORT ?? (selfTest ? 7792 : 7790));
const DISPLAY_SETTING = "desktop.display";

const dataDir = selfTest
  ? mkdtempSync(join(tmpdir(), "meeting-self-test-"))
  : join(Utils.paths.userData, "data");
const web = dirAssets(join(PATHS.VIEWS_FOLDER, "..", "web"));
const base = `http://localhost:${PORT}`;

const pages = new Pages(base);
let saveDisplay = (_: DisplayTarget) => {};
const screens = new DisplayWindows(pages, `${base}/display`, (t) =>
  saveDisplay(t),
);

let app: ReturnType<typeof startServer>;
try {
  app = startServer({
    dataDir,
    port: PORT,
    hostname: "127.0.0.1",
    publicUrl: null,
    web,
    screens,
  });
} catch (err) {
  const busy = (err as { code?: string }).code === "EADDRINUSE";
  console.error(err);
  await Utils.showMessageBox({
    type: "error",
    title: "The meeting can't start",
    message: busy
      ? `Something else is using port ${PORT}.`
      : "The meeting server didn't start.",
    detail: busy
      ? "Is another copy of the meeting app or server running? Close it and try again."
      : String(err),
  });
  process.exit(1);
}
saveDisplay = (t) =>
  app.host.setSetting(DISPLAY_SETTING, t === null ? null : JSON.stringify(t));

console.log(`Meeting app on ${base} · data in ${dataDir}`);

// Closing the console ends the meeting app. Closing the display doesn't.
const consoleWindow = pages.open({
  title: "SV DSA Meeting: host console",
  url: `${base}/host`,
  frame: { width: 1200, height: 860 },
});
consoleWindow.center();
consoleWindow.on("close", () => Utils.quit());

const saved = app.host.getSetting(DISPLAY_SETTING);
if (saved) screens.restore(JSON.parse(saved) as DisplayTarget);

Electrobun.events.on("before-quit", () => {
  // Stops cloudflared too, so no tunnel outlives the app.
  app.stop();
  console.log("Meeting server stopped.");
  if (selfTest) rmSync(dataDir, { recursive: true, force: true });
});

if (selfTest) {
  const { runSelfTest } = await import("./selfTest.ts");
  const ok = await runSelfTest({ base, consoleWindow, screens, pages, app });
  Utils.quit(ok ? 0 : 1);
}
