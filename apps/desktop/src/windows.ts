import Electrobun, { BrowserWindow, Utils } from "electrobun/bun";

/**
 * WebView2 opens a `target="_blank"` link in a bare popup of its own, and
 * Electrobun only reports Ctrl-clicks. So a plain click on such a link becomes
 * the Ctrl-click Electrobun reports, and lands in `onNewWindow` below.
 */
const NEW_WINDOW_LINKS = `addEventListener("click", (e) => {
  const a = e.target instanceof Element && e.target.closest("a[target=_blank]");
  if (!a || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, metaKey: true }));
}, true);`;

type Options = ConstructorParameters<typeof BrowserWindow>[0] & {
  title: string;
  url: string;
};

/**
 * App windows for the server's own pages. A link one of them opens in a new
 * tab goes to the system browser if it's a public address, or to a new app
 * window if it's another page on this computer, never replacing the page.
 */
export class Pages {
  /** Every page window opened from a link, for the self-test. */
  readonly opened: string[] = [];

  constructor(private readonly base: string) {}

  open(options: Options): BrowserWindow {
    const win = new BrowserWindow({ ...options, preload: NEW_WINDOW_LINKS });
    // `BrowserView.on` doesn't list this event, so it goes through the emitter
    // that `on` uses, by the same per-view name.
    Electrobun.events.on(`new-window-open-${win.webview.id}`, (event) =>
      this.#onNewWindow(event),
    );
    return win;
  }

  #onNewWindow(event: unknown) {
    const detail = (event as { data: { detail: string | { url: string } } })
      .data.detail;
    const url = typeof detail === "string" ? detail : detail.url;
    if (url.startsWith(`${this.base}/`)) {
      this.opened.push(url);
      this.open({
        title: "SV DSA Meeting",
        url,
        frame: { width: 1100, height: 800 },
      });
    } else if (/^https?:\/\//.test(url)) {
      Utils.openExternal(url);
    }
  }
}
