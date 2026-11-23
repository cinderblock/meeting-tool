// The slide tree: slides in show order, each resolved through layout → master → theme,
// with shape geometry inherited from placeholders, text paragraphs, autofit and the
// transition. Enough to prove the inheritance chain, not a renderer.
import {
  NS,
  Package,
  children,
  child,
  elements,
  num,
  path,
  type Element,
} from "./ooxml.ts";

const EMU_PER_PX = 9525; // 96 dpi

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Paragraph {
  level: number;
  text: string;
}

export type Autofit =
  | { kind: "none" }
  | { kind: "shape" } // spAutoFit: the shape grows to the text
  | {
      kind: "shrink";
      fontScale: number;
      lineSpacingReduction: number;
      stored: boolean;
    };

export interface Shape {
  id: string;
  name: string;
  kind: "sp" | "pic" | "grpSp" | "graphicFrame" | "cxnSp" | "contentPart";
  placeholder?: { type: string; idx?: string };
  geometry?: string; // preset name, or 'custom'
  box?: Box; // px at 96 dpi
  boxFrom?: "slide" | "layout" | "master";
  paragraphs: Paragraph[];
  autofit?: Autofit;
  children?: Shape[];
}

export interface Transition {
  type: string; // fade, push, wipe, morph, ...
  option?: string; // dir, or morph's byObject/byWord/byChar
  durationMs?: number;
  speed?: string;
  advanceOnClick: boolean;
  advanceAfterMs?: number;
}

export interface Slide {
  index: number;
  part: string;
  layout: string;
  master: string;
  hidden: boolean;
  shapes: Shape[];
  transition?: Transition;
  timing?: Element;
}

export interface Deck {
  width: number;
  height: number;
  slides: Slide[];
  embeddedFonts: string[];
  pkg: Package;
}

export function readDeck(bytes: Uint8Array): Deck {
  const pkg = new Package(bytes);
  const presPart = rootRels(pkg).find(
    (r) => r.type === "officeDocument",
  )?.target;
  if (!presPart)
    throw new Error("Not a presentation: no officeDocument relationship");
  const pres = pkg.xml(presPart).documentElement!;
  const sz = path(pres, "p:sldSz");
  const rels = pkg.rels(presPart);

  const slides: Slide[] = [];
  for (const id of children(path(pres, "p:sldIdLst")!, NS.p, "sldId")) {
    const part = rels.get(id.getAttributeNS(NS.r, "id")!)!.target;
    slides.push(readSlide(pkg, part, slides.length + 1));
  }

  const embeddedFonts = children(
    path(pres, "p:embeddedFontLst") ?? pres,
    NS.p,
    "embeddedFont",
  ).map((f) => path(f, "p:font")?.getAttribute("typeface") ?? "?");

  return {
    width: num(sz, "cx")! / EMU_PER_PX,
    height: num(sz, "cy")! / EMU_PER_PX,
    slides,
    embeddedFonts,
    pkg,
  };
}

function rootRels(pkg: Package) {
  // The package's root relationships live at _rels/.rels.
  const out = [];
  for (const r of children(
    pkg.xml("_rels/.rels").documentElement!,
    NS.rel,
    "Relationship",
  ))
    out.push({
      type: r.getAttribute("Type")!.replace(/^.*\//, ""),
      target: r.getAttribute("Target")!.replace(/^\//, ""),
    });
  return out;
}

function readSlide(pkg: Package, part: string, index: number): Slide {
  const sld = pkg.xml(part).documentElement!;
  const layout = pkg.relOfType(part, "slideLayout")!.target;
  const master = pkg.relOfType(layout, "slideMaster")!.target;
  const inherit = {
    layout: placeholders(pkg, layout),
    master: placeholders(pkg, master),
  };
  return {
    index,
    part,
    layout,
    master,
    hidden: sld.getAttribute("show") === "0",
    shapes: readTree(path(sld, "p:cSld", "p:spTree")!, inherit),
    transition: readTransition(sld),
    timing: path(sld, "p:timing"),
  };
}

type PlaceholderMap = Map<string, Element>;

/** A layout's or master's placeholder shapes, keyed by idx and by type. */
function placeholders(pkg: Package, part: string): PlaceholderMap {
  const map: PlaceholderMap = new Map();
  const tree = path(pkg.xml(part).documentElement!, "p:cSld", "p:spTree");
  for (const sp of tree ? children(tree, NS.p, "sp") : []) {
    const ph = path(sp, "p:nvSpPr", "p:nvPr", "p:ph");
    if (!ph) continue;
    const type = ph.getAttribute("type") || "body";
    const idx = ph.getAttribute("idx");
    if (idx) map.set(`idx:${idx}`, sp);
    if (!map.has(`type:${type}`)) map.set(`type:${type}`, sp);
  }
  return map;
}

/** Match the way PowerPoint does: by idx first, then by type (title/body variants collapse). */
function findInherited(
  map: PlaceholderMap,
  ph: { type: string; idx?: string },
): Element | undefined {
  const byType = (t: string) => map.get(`type:${t}`);
  if (ph.type === "title" || ph.type === "ctrTitle")
    return byType(ph.type) ?? byType("title") ?? byType("ctrTitle");
  return (
    (ph.idx ? map.get(`idx:${ph.idx}`) : undefined) ??
    byType(ph.type) ??
    (ph.type === "subTitle" ? byType("body") : undefined)
  );
}

function readTree(
  tree: Element,
  inherit: { layout: PlaceholderMap; master: PlaceholderMap },
): Shape[] {
  const out: Shape[] = [];
  for (const el of elements(tree)) {
    const kind = el.localName as Shape["kind"];
    if (
      !["sp", "pic", "grpSp", "graphicFrame", "cxnSp", "contentPart"].includes(
        kind,
      )
    )
      continue;
    const nv = [...elements(el)].find((e) =>
      (e.localName ?? "").startsWith("nv"),
    );
    const cNvPr = nv && child(nv, NS.p, "cNvPr");
    const phEl = nv && path(nv, "p:nvPr", "p:ph");
    const placeholder = phEl
      ? {
          type: phEl.getAttribute("type") || "body",
          idx: phEl.getAttribute("idx") ?? undefined,
        }
      : undefined;

    const spPr = child(el, NS.p, kind === "grpSp" ? "grpSpPr" : "spPr");
    let box = xfrmBox(path(spPr, "a:xfrm") ?? path(el, "p:xfrm"));
    let boxFrom: Shape["boxFrom"] = box ? "slide" : undefined;
    let layoutSp: Element | undefined;
    let masterSp: Element | undefined;
    if (placeholder) {
      layoutSp = findInherited(inherit.layout, placeholder);
      masterSp = findInherited(inherit.master, placeholder);
      if (!box && layoutSp)
        [box, boxFrom] = [
          xfrmBox(path(layoutSp, "p:spPr", "a:xfrm")),
          "layout",
        ];
      if (!box && masterSp)
        [box, boxFrom] = [
          xfrmBox(path(masterSp, "p:spPr", "a:xfrm")),
          "master",
        ];
    }

    const txBody = child(el, NS.p, "txBody");
    const shape: Shape = {
      id: cNvPr?.getAttribute("id") ?? "?",
      name: cNvPr?.getAttribute("name") ?? "",
      kind,
      placeholder,
      geometry:
        path(spPr, "a:prstGeom")?.getAttribute("prst") ??
        (path(spPr, "a:custGeom") ? "custom" : undefined),
      box,
      boxFrom,
      paragraphs: txBody ? readParagraphs(txBody) : [],
    };
    if (txBody) {
      shape.autofit = readAutofit(path(txBody, "a:bodyPr"), [
        layoutSp,
        masterSp,
      ]);
    }
    if (kind === "grpSp") shape.children = readTree(el, inherit);
    out.push(shape);
  }
  return out;
}

function xfrmBox(xfrm: Element | undefined): Box | undefined {
  const off = xfrm && path(xfrm, "a:off");
  const ext = xfrm && path(xfrm, "a:ext");
  if (!off || !ext) return undefined;
  return {
    x: num(off, "x")! / EMU_PER_PX,
    y: num(off, "y")! / EMU_PER_PX,
    w: num(ext, "cx")! / EMU_PER_PX,
    h: num(ext, "cy")! / EMU_PER_PX,
  };
}

function readParagraphs(txBody: Element): Paragraph[] {
  return children(txBody, NS.a, "p").map((p) => ({
    level: num(path(p, "a:pPr"), "lvl") ?? 0,
    text: [...elements(p)]
      .map((r) =>
        r.localName === "br"
          ? "\n"
          : r.localName === "r" || r.localName === "fld"
            ? (path(r, "a:t")?.textContent ?? "")
            : "",
      )
      .join(""),
  }));
}

/**
 * Autofit as stored. PowerPoint writes the shrink it computed (fontScale, lnSpcReduction)
 * when the text was edited in its UI; renderers, PowerPoint's own export included, apply
 * the stored values rather than refitting. A bare <a:normAutofit/> means "no shrink yet".
 */
function readAutofit(
  bodyPr: Element | undefined,
  inherited: (Element | undefined)[],
): Autofit {
  const chain = [
    bodyPr,
    ...inherited.map((sp) => path(sp, "p:txBody", "a:bodyPr")),
  ];
  for (const b of chain) {
    if (!b) continue;
    const norm = path(b, "a:normAutofit");
    if (norm) {
      const fontScale = num(norm, "fontScale");
      const lnSpcReduction = num(norm, "lnSpcReduction");
      return {
        kind: "shrink",
        fontScale: (fontScale ?? 100000) / 100000,
        lineSpacingReduction: (lnSpcReduction ?? 0) / 100000,
        stored: fontScale !== undefined || lnSpcReduction !== undefined,
      };
    }
    if (path(b, "a:spAutoFit")) return { kind: "shape" };
    if (path(b, "a:noAutofit")) return { kind: "none" };
  }
  return { kind: "none" };
}

function readTransition(sld: Element): Transition | undefined {
  const t = path(sld, "p:transition");
  if (!t) return undefined;
  const effect = [...elements(t)].find(
    (e) => e.localName !== "sndAc" && e.localName !== "extLst",
  );
  const dur = t.getAttributeNS(
    "http://schemas.microsoft.com/office/powerpoint/2010/main",
    "dur",
  );
  return {
    type: effect?.localName ?? "none",
    option:
      effect?.getAttribute("dir") ||
      effect?.getAttribute("option") ||
      undefined,
    durationMs: dur ? Number(dur) : undefined,
    speed: t.getAttribute("spd") ?? undefined,
    advanceOnClick: t.getAttribute("advClick") !== "0",
    advanceAfterMs: num(t, "advTm"),
  };
}
