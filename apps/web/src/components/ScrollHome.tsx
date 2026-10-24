import { useEffect, useRef, useState, type ReactNode } from "react";

/** How long a list may sit scrolled down, untouched, before it goes home. */
export const IDLE_MS = 20_000;

/**
 * A list that scrolls on a personal device (a phone, the chair's laptop)
 * instead of growing the page or hiding rows the way the room display has
 * to. It scrolls back to the top when `resetKey` changes (a new speaker) or
 * after it has been left alone for `idleMs`, so a glance at it always shows
 * who's next.
 */
export function ScrollHome({
  resetKey,
  idleMs = IDLE_MS,
  label,
  children,
}: {
  resetKey: unknown;
  idleMs?: number;
  /** What the list is, for screen readers: "Speaking stack". */
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);

  const home = () => {
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
  };

  useEffect(home, [resetKey]);

  useEffect(() => {
    const el = ref.current!;
    let last = Date.now();
    const touched = () => {
      last = Date.now();
      setAway(el.scrollTop > 40);
    };
    const events = ["scroll", "pointerdown", "wheel", "touchstart", "keydown"];
    for (const e of events) el.addEventListener(e, touched, { passive: true });
    const timer = setInterval(() => {
      if (el.scrollTop > 0 && Date.now() - last >= idleMs) home();
    }, 1000);
    return () => {
      clearInterval(timer);
      for (const e of events) el.removeEventListener(e, touched);
    };
  }, [idleMs]);

  return (
    <div className="scroll-home">
      <div
        ref={ref}
        className="scroll-list"
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        {children}
      </div>
      {away && (
        <button type="button" className="btn-small to-top" onClick={home}>
          ↑ Top
        </button>
      )}
    </div>
  );
}
