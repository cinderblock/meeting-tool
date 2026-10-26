import { Screen, type BrowserWindow } from "electrobun/bun";
import type { DisplayTarget, ScreensInfo } from "@meeting/core";
import type { ScreenControl } from "../../server/src/app.ts";
import type { Pages } from "./windows.ts";

const same = (a: DisplayTarget, b: DisplayTarget) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The display's window: fullscreen on a chosen monitor, an ordinary window, or
 * none. The host console drives it through the server (`/api/host/screens`).
 */
export class DisplayWindows implements ScreenControl {
  #win: BrowserWindow | null = null;
  #showing: DisplayTarget = null;

  constructor(
    private readonly pages: Pages,
    private readonly url: string,
    /** Called whenever the choice changes, to restore it next time. */
    private readonly remember: (target: DisplayTarget) => void,
  ) {}

  /** The display's window, if it's showing. */
  get window(): BrowserWindow | null {
    return this.#win;
  }

  info(): ScreensInfo {
    return {
      // Left to right (then top to bottom), as they sit on the desk.
      monitors: Screen.getAllDisplays()
        .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
        .map((d) => ({
          id: d.id,
          // Real pixels, as the monitor's settings would show them.
          width: Math.round(d.bounds.width * d.scaleFactor),
          height: Math.round(d.bounds.height * d.scaleFactor),
          primary: d.isPrimary,
        })),
      showing: this.#showing,
    };
  }

  show(target: DisplayTarget) {
    if (same(target, this.#showing) && (target === null || this.#win)) return;

    let frame: { x?: number; y?: number; width: number; height: number };
    if (target === null || target === "window") {
      frame = { width: 1280, height: 720 };
    } else {
      const monitor = Screen.getAllDisplays().find(
        (d) => d.id === target.monitor,
      );
      if (!monitor) throw new Error("That screen isn't connected any more.");
      frame = monitor.bounds;
    }

    this.#close();
    this.#showing = target;
    this.remember(target);
    if (target === null) return;

    const fullscreen = target !== "window";
    const win = this.pages.open({
      title: "Meeting display",
      url: `${this.url}?app`,
      frame,
      titleBarStyle: fullscreen ? "hidden" : "default",
    });
    if (fullscreen) win.setFullScreen(true);
    else win.center();
    win.on("close", () => {
      // Closed by hand, not replaced by another choice.
      if (this.#win !== win) return;
      this.#win = null;
      this.#showing = null;
      this.remember(null);
    });
    this.#win = win;
  }

  /** Puts back a remembered choice, if that monitor is still connected. */
  restore(target: DisplayTarget) {
    try {
      this.show(target);
    } catch {
      this.show(null);
    }
  }

  #close() {
    const win = this.#win;
    this.#win = null;
    win?.close();
  }
}
