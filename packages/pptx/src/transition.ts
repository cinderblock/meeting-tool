// <p:transition> → the engine's transition (type, subtype, direction), following
// LibreOffice's oox/source/ppt/slidetransition.cxx and slidetransitioncontext.cxx
// (MPL-2.0): the same element-to-type table, defaults and speeds.
import type { DeckTransition } from "@meeting/slideshow/format";
import { NS, attr, bool, num, path } from "./ooxml.ts";

type Mapped = Omit<DeckTransition, "durationMs" | "label">;

const eight: Record<string, string> = {
  d: "FromTop",
  l: "FromLeft",
  r: "FromRight",
  u: "FromBottom",
  lu: "FromBottomRight",
  ru: "FromBottomLeft",
  ld: "FromTopRight",
  rd: "FromTopLeft",
};
const corners: Record<string, string> = {
  lu: "FromBottomRight",
  ru: "FromBottomLeft",
  ld: "FromTopRight",
  rd: "FromTopLeft",
};
const orient = (v: string | undefined) =>
  v === "vert" ? "Vertical" : "Horizontal";

/** PowerPoint's names, for people. */
const labels: Record<string, string> = {
  pull: "Uncover",
  randomBar: "Random Bars",
  newsflash: "Newsflash",
  prstTrans: "Preset",
};

function map(el: Element): Mapped | undefined {
  const dir = attr(el, "dir");
  switch (el.localName) {
    case "blinds":
      return {
        type: "BlindWipe",
        subtype: orient(dir ?? "horz"),
        forward: true,
      };
    case "checker":
      return {
        type: "CheckerBoardWipe",
        subtype: (dir ?? "horz") === "vert" ? "Down" : "Across",
        forward: true,
      };
    case "comb":
      return {
        type: "PushWipe",
        subtype: (dir ?? "horz") === "vert" ? "CombVertical" : "CombHorizontal",
        forward: true,
      };
    case "randomBar":
      return {
        type: "RandomBarWipe",
        subtype: orient(dir ?? "horz"),
        forward: true,
      };
    case "cover":
      return { type: "SlideWipe", subtype: eight[dir ?? "l"], forward: true };
    case "pull":
      return { type: "SlideWipe", subtype: eight[dir ?? "l"], forward: false };
    case "push":
      return { type: "PushWipe", subtype: eight[dir ?? "l"], forward: true };
    case "wipe": {
      const d = dir ?? "l";
      return {
        type: "BarWipe",
        subtype: d === "u" || d === "d" ? "TopToBottom" : "LeftToRight",
        forward: !(d === "u" || d === "l"),
      };
    }
    case "cut":
      return bool(el, "thruBlk")
        ? {
            type: "BarWipe",
            subtype: "FadeOverColor",
            forward: true,
            fadeColor: "#000000",
          }
        : undefined;
    case "fade":
      return bool(el, "thruBlk")
        ? {
            type: "Fade",
            subtype: "FadeOverColor",
            forward: true,
            fadeColor: "#000000",
          }
        : { type: "Fade", subtype: "CrossFade", forward: true };
    case "split":
      return {
        type: "BarnDoorWipe",
        subtype: orient(attr(el, "orient") ?? "horz"),
        forward: (dir ?? "out") !== "in",
      };
    case "zoom":
      return { type: "Zoom", subtype: "Default", forward: true };
    case "wheel": {
      const spokes = num(el, "spokes") ?? 4;
      const sub =
        spokes >= 8
          ? "8Blade"
          : spokes >= 4
            ? "4Blade"
            : spokes === 3
              ? "3Blade"
              : spokes === 2
                ? "2BladeVertical"
                : "1Blade";
      return { type: "PineWheelWipe", subtype: sub, forward: true };
    }
    case "circle":
      return { type: "EllipseWipe", subtype: "Circle", forward: true };
    case "diamond":
      return { type: "IrisWipe", subtype: "Diamond", forward: true };
    case "dissolve":
      return { type: "Dissolve", subtype: "Default", forward: true };
    case "newsflash":
      return { type: "Zoom", subtype: "RotateIn", forward: true };
    case "plus":
      return { type: "FourBoxWipe", subtype: "CornersOut", forward: true };
    case "wedge":
      return { type: "FanWipe", subtype: "CenterTop", forward: true };
    case "strips":
      return {
        type: "SlideWipe",
        subtype: corners[dir ?? "lu"],
        forward: true,
      };
    case "random":
      // The engine has no random transition; a fade is the honest stand-in.
      return { type: "Fade", subtype: "CrossFade", forward: true };
    // p14 (PowerPoint 2010)
    case "vortex":
      return { type: "MiscShapeWipe", subtype: "Vertical", forward: true };
    case "ripple":
      return { type: "MiscShapeWipe", subtype: "Horizontal", forward: true };
    case "glitter":
      return { type: "MiscShapeWipe", subtype: "Diamond", forward: true };
    case "honeycomb":
      return { type: "MiscShapeWipe", subtype: "Heart", forward: true };
    case "flash":
      return {
        type: "Fade",
        subtype: "FadeOverColor",
        forward: true,
        fadeColor: "#FFFFFF",
      };
    case "prism":
      return {
        type: "MiscShapeWipe",
        subtype: bool(el, "isInverted") ? "CornersIn" : "CornersOut",
        forward: true,
      };
    // p15 / p159
    case "prstTrans": {
      const prst = attr(el, "prst");
      if (prst === "fallOver")
        return { type: "MiscShapeWipe", subtype: "LeftToRight", forward: true };
      if (prst === "airplane")
        return { type: "MiscShapeWipe", subtype: "Airplane", forward: true };
      return undefined;
    }
    case "morph": {
      const option = attr(el, "option");
      return {
        type: "Fade",
        subtype:
          option === "byWord"
            ? "MorphByWord"
            : option === "byChar"
              ? "MorphByCharacter"
              : "Morph",
        forward: true,
      };
    }
  }
  return undefined;
}

const SPEED_MS: Record<string, number> = { fast: 500, med: 750, slow: 1000 };

export interface SlideTransitionResult {
  transition?: DeckTransition;
  advanceAfterMs?: number;
  advanceOnClick: boolean;
  warning?: string;
}

/**
 * Reads the slide's transition. PowerPoint wraps newer transitions in
 * mc:AlternateContent with an older fallback; a newer one we can't play falls back to
 * what PowerPoint itself offers older readers.
 */
export function readTransition(slide: Element): SlideTransitionResult {
  const candidates: Element[] = [];
  for (let n = slide.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    if (e.localName === "transition" && e.namespaceURI === NS.p)
      candidates.push(e);
    else if (e.localName === "AlternateContent" && e.namespaceURI === NS.mc) {
      for (let b = e.firstChild; b; b = b.nextSibling) {
        if (b.nodeType !== 1) continue;
        const t = path(b as Element, "p:transition");
        if (t) candidates.push(t);
      }
    }
  }
  let warning: string | undefined;
  for (const t of candidates) {
    const effect = [...childElements(t)].find(
      (e) => e.localName !== "sndAc" && e.localName !== "extLst",
    );
    const advanceAfterMs = num(t, "advTm") ?? num(t, "p14:advTm");
    const advanceOnClick = attr(t, "advClick") !== "0";
    if (!effect) return { advanceAfterMs, advanceOnClick };
    const mapped = map(effect);
    if (!mapped) {
      warning = `Transition "${effect.localName}" isn't supported; using PowerPoint's fallback`;
      continue;
    }
    const dur = t.getAttributeNS(NS.p14, "dur");
    const spd = attr(t, "spd") ?? "fast";
    return {
      transition: {
        ...mapped,
        durationMs: dur ? Number(dur) : (SPEED_MS[spd] ?? 500),
        label:
          labels[effect.localName] ??
          effect.localName[0]!.toUpperCase() + effect.localName.slice(1),
      },
      advanceAfterMs,
      advanceOnClick,
      warning,
    };
  }
  return {
    advanceOnClick: true,
    warning: warning && `${warning}, and there is none`,
  };
}

function* childElements(el: Element) {
  for (let n = el.firstChild; n; n = n.nextSibling)
    if (n.nodeType === 1) yield n as Element;
}
