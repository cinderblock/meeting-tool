import type { LayoutIssue } from "@meeting/core";

/**
 * Finds text that doesn't fit: clipped by an `overflow: hidden` box, cut
 * short with an ellipsis or line clamp, spilling out of its own box, or
 * making the whole page scroll sideways. The same check runs in the layout
 * tests (against stress data at many screen sizes) and live in every
 * client, which reports what it finds to the host console.
 *
 * Opt-outs are explicit: `data-overflow-ok` on an element (or an ancestor)
 * marks truncation that's deliberate, like a long meeting title in the
 * display's header. `data-fit-screen` marks a page that must fit the
 * viewport exactly, where even scrollable boxes count as cropping.
 */

const OK = "[data-overflow-ok]";
const FIT = "[data-fit-screen]";
const SKIP = new Set([
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "SCRIPT",
  "STYLE",
]);
/** Sub-pixel rounding shows up as 1px of "overflow". */
const SLACK = 1;

export function findLayoutIssues(root: Document = document): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  const win = root.defaultView!;
  const page = root.documentElement;
  const fitScreen = root.querySelector(FIT) !== null;

  if (page.scrollWidth > win.innerWidth + SLACK) {
    issues.push({
      kind: "page-scroll",
      where: "page (sideways)",
      text: culpritText(
        root.body,
        page.getBoundingClientRect(),
        win.innerWidth,
      ),
      overBy: page.scrollWidth - win.innerWidth,
    });
  }
  if (fitScreen && page.scrollHeight > win.innerHeight + SLACK) {
    issues.push({
      kind: "page-scroll",
      where: "page (down)",
      text: "",
      overBy: page.scrollHeight - win.innerHeight,
    });
  }

  for (const el of root.body.querySelectorAll<HTMLElement>("*")) {
    if (!(el instanceof win.HTMLElement) || SKIP.has(el.tagName)) continue;
    if (el.closest(OK)) continue;
    if (el.clientWidth === 0 && el.clientHeight === 0) continue;
    const cs = win.getComputedStyle(el);
    if (cs.visibility === "hidden") continue;

    const overX = el.scrollWidth - el.clientWidth;
    const overY = el.scrollHeight - el.clientHeight;
    const clipsX = cs.overflowX !== "visible";
    const clipsY = cs.overflowY !== "visible";
    const hiddenX = overX > SLACK && clipsX;
    const hiddenY = overY > SLACK && clipsY;

    if (hiddenX || hiddenY) {
      const scrolls = /auto|scroll/.test(cs.overflowX + cs.overflowY);
      // A scrolling list on a phone is fine; on the projector nobody can scroll.
      if (scrolls && !el.closest(FIT)) continue;
      const truncated =
        cs.textOverflow === "ellipsis" ||
        (cs.getPropertyValue("-webkit-line-clamp") || "none") !== "none";
      issues.push({
        kind: truncated ? "truncated" : "clipped",
        where: describe(el),
        text: culpritText(el, el.getBoundingClientRect()) || snippet(el),
        overBy: Math.max(hiddenX ? overX : 0, hiddenY ? overY : 0),
      });
      continue;
    }
    // Overflow left visible: only a problem when it's this element's own
    // text that doesn't fit (a long unbroken name in a button, say).
    if (overX > SLACK && !clipsX && hasOwnText(el)) {
      issues.push({
        kind: "spills",
        where: describe(el),
        text: snippet(el),
        overBy: overX,
      });
    }
  }
  // Report the innermost problem once, not every ancestor that clips it.
  return dedupe(issues);
}

function hasOwnText(el: Element): boolean {
  for (const n of el.childNodes)
    if (n.nodeType === 3 && n.textContent!.trim()) return true;
  return false;
}

function snippet(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** The first text inside `el` that reaches past `box`: what's actually cut off. */
function culpritText(el: Element, box: DOMRect, right = box.right): string {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = el.ownerDocument.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue;
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (
      r.right > right + SLACK ||
      r.bottom > box.bottom + SLACK ||
      r.left < box.left - SLACK
    ) {
      return n.textContent.replace(/\s+/g, " ").trim().slice(0, 80);
    }
  }
  return "";
}

/** `section.d-panel > ol.d-queue`, enough to find it in the source. */
export function describe(el: Element): string {
  const parts: string[] = [];
  for (
    let e: Element | null = el;
    e && e.tagName !== "BODY" && parts.length < 4;
    e = e.parentElement
  ) {
    const classes = [...e.classList].slice(0, 2);
    parts.unshift(
      e.tagName.toLowerCase() + classes.map((c) => `.${c}`).join(""),
    );
  }
  return parts.join(" > ");
}

function dedupe(issues: LayoutIssue[]): LayoutIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.kind}|${i.text}`;
    if (i.text && seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
