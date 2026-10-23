import { useEffect } from "react";
import type { Connection } from "./connection.ts";
import { findLayoutIssues } from "./layoutCheck.ts";

/**
 * Watches this page for layout problems and reports them to the server,
 * which shows them on the host console. In development it also logs them. Throttled: the display re-renders four times a
 * second for its clocks, and checking every frame would be wasteful.
 */
export function useLayoutWatch(conn: Connection | null, page: string) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = "";
    let lastRun = 0;
    const INTERVAL = 2000;

    const check = () => {
      timer = undefined;
      lastRun = Date.now();
      const issues = findLayoutIssues();
      const signature = JSON.stringify(
        issues.map((i) => [i.kind, i.where, i.text]),
      );
      if (signature === last) return;
      last = signature;
      conn?.reportLayout(
        page,
        `${innerWidth}×${innerHeight}`,
        issues.slice(0, 25),
      );
      if (import.meta.env.DEV && issues.length)
        console.warn(`[layout] ${issues.length} issue(s) on ${page}`, issues);
    };
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(
        check,
        Math.max(250, INTERVAL - (Date.now() - lastRun)),
      );
    };

    const resize = new ResizeObserver(schedule);
    resize.observe(document.documentElement);
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    // Web fonts change every measurement when they arrive.
    document.fonts?.ready.then(schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [conn, page]);
}
