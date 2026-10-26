import type { BrowserWindow } from "electrobun/bun";
import type { HostInfo } from "@meeting/core";
import type { startServer } from "../../server/src/app.ts";
import type { DisplayWindows } from "./screens.ts";
import type { Pages } from "./windows.ts";

/**
 * Drives the real windows the way the host console does, and checks what the
 * app did. Run by `bun run test:desktop`, or on the meeting laptop before a
 * meeting: windows will flash up on each screen.
 */
export async function runSelfTest(ctx: {
  base: string;
  consoleWindow: BrowserWindow;
  screens: DisplayWindows;
  pages: Pages;
  app: ReturnType<typeof startServer>;
}): Promise<boolean> {
  const { base, consoleWindow, screens, pages, app } = ctx;
  const failures: string[] = [];
  const check = (ok: boolean, what: string) => {
    console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Repeats `step` until `done`, for things that wait on a page loading. */
  const until = async (done: () => boolean, step = () => {}, ms = 15_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
      if (done()) return true;
      step();
    }
    return done();
  };
  const host = async (path = "", target?: unknown) => {
    const res = await fetch(`${base}/api/host${path}`, {
      method: target === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      body: target === undefined ? undefined : JSON.stringify({ target }),
    });
    return { status: res.status, info: (await res.json()) as HostInfo };
  };

  console.log("Self-test:");
  const { info } = await host();
  const monitors = info.screens?.monitors ?? [];
  check(monitors.length > 0, `lists the monitors (${monitors.length})`);
  check(info.dataDir.includes("meeting-self-test-"), "uses a throwaway folder");

  await host("/screens", "window");
  check(
    screens.window !== null && !screens.window.isFullScreen(),
    "shows the display in a window",
  );

  for (const [i, m] of monitors.entries()) {
    await host("/screens", { monitor: m.id });
    const fullscreen = await until(() => !!screens.window?.isFullScreen());
    check(fullscreen, `shows it fullscreen on screen ${i + 1}`);
  }

  const escaped = await until(
    () => screens.info().showing === "window",
    () =>
      screens.window?.webview.executeJavascript(
        `dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`,
      ),
  );
  check(escaped, "Esc on the display leaves fullscreen");

  const missing = await host("/screens", { monitor: -1 });
  check(missing.status === 409, "refuses a screen that isn't there");

  await host("/screens", null);
  check(screens.window === null, "turns the display off");
  check(
    app.host.getSetting("desktop.display") === null,
    "remembers the display is off",
  );

  // Starting with a remembered screen that's since been unplugged.
  screens.restore({ monitor: -1 });
  check(screens.info().showing === null, "forgets an unplugged screen");

  const linked = await until(
    () => pages.opened.some((u) => u.startsWith(`${base}/pair#code=`)),
    () =>
      consoleWindow.webview.executeJavascript(
        `document.querySelector('a[href*="/pair#code="]')?.click()`,
      ),
  );
  check(linked, `"pair this browser" opens in a new app window`);

  console.log(
    failures.length
      ? `SELF-TEST FAILED: ${failures.length} problem(s)`
      : "SELF-TEST PASSED",
  );
  return failures.length === 0;
}
