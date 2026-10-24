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

  /** A trip home is under way and hasn't landed (or been interrupted). */
  const homing = useRef(false);

  // The glide is CSS (`scroll-behavior: smooth`) and so is the little
  // settle at the top (`[data-landed]`). CSS can't tell when a scroll has
  // finished, so this only marks the landing.
  const home = () => {
    const el = ref.current;
    if (!el || el.scrollTop === 0) return;
    homing.current = true;
    el.scrollTop = 0;
    // Without `scrollend` (older Safari), land when the glide should be done.
    if (!("onscrollend" in el)) setTimeout(() => landed(el), 600);
  };
  const landed = (el: HTMLElement) => {
    // Only the end of the trip home: not the end of a scroll it interrupted.
    if (!homing.current || el.scrollTop !== 0) return;
    homing.current = false;
    el.removeAttribute("data-landed");
    void el.offsetWidth; // Restart the animation if it's mid-bounce.
    el.setAttribute("data-landed", "");
  };

  useEffect(home, [resetKey]);

  useEffect(() => {
    const el = ref.current!;
    let last = Date.now();
    const scrolled = () => {
      last = Date.now();
      setAway(el.scrollTop > 40);
    };
    // A hand on the list cancels the bounce: they're steering now.
    const handled = () => {
      last = Date.now();
      homing.current = false;
    };
    const onEnd = () => landed(el);
    const hands = ["pointerdown", "wheel", "touchstart", "keydown"];
    el.addEventListener("scroll", scrolled, { passive: true });
    el.addEventListener("scrollend", onEnd);
    for (const e of hands) el.addEventListener(e, handled, { passive: true });
    const timer = setInterval(() => {
      if (el.scrollTop > 0 && Date.now() - last >= idleMs) home();
    }, 1000);
    return () => {
      clearInterval(timer);
      el.removeEventListener("scroll", scrolled);
      el.removeEventListener("scrollend", onEnd);
      for (const e of hands) el.removeEventListener(e, handled);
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
        onAnimationEnd={(e) => e.currentTarget.removeAttribute("data-landed")}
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
