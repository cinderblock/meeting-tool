import type { Millis, Stopwatch } from "./types.ts";

export const stoppedClock = (): Stopwatch => ({
  runningSince: null,
  accumulatedMs: 0,
});

export function elapsed(clock: Stopwatch, now: Millis): number {
  return (
    clock.accumulatedMs +
    (clock.runningSince === null ? 0 : Math.max(0, now - clock.runningSince))
  );
}

export function startClock(clock: Stopwatch, now: Millis): Stopwatch {
  return clock.runningSince === null ? { ...clock, runningSince: now } : clock;
}

export function stopClock(clock: Stopwatch, now: Millis): Stopwatch {
  return clock.runningSince === null
    ? clock
    : { runningSince: null, accumulatedMs: elapsed(clock, now) };
}

/** `m:ss`, or `h:mm:ss` from an hour up. Negative values get a leading `-`. */
export function formatDuration(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0
    ? `${sign}${h}:${String(m).padStart(2, "0")}:${ss}`
    : `${sign}${m}:${ss}`;
}
