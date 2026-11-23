// The presentation's structure: slides in show order, each resolved through
// layout → master → theme, and each slide's shape tree with its placeholders matched to
// the layout's and master's. Rendering reads the XML from here.
import {
  Package,
  attr,
  bool,
  children,
  elements,
  num,
  path,
  rid,
} from "./ooxml.ts";

export interface Xfrm {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number; // degrees, clockwise
  flipH: boolean;
  flipV: boolean;
  /** Groups only: the child coordinate space. */
  chX?: number;
  chY?: number;
  chW?: number;
  chH?: number;
}

export interface Placeholder {
  type: string;
  idx?: string;
}

export interface ShapeNode {
  /** cNvPr id: what the timing tree's spTgt/@spid names. */
  id: string;
  name: string;
  kind: "sp" | "pic" | "grpSp" | "graphicFrame" | "cxnSp" | "contentPart";
  el: Element;
  hidden: boolean;
  placeholder?: Placeholder;
  /** The matching layout and master placeholder shapes, nearest first. */
  inherited: Element[];
  xfrm?: Xfrm;
  children?: ShapeNode[];
}

export interface PartRef {
  part: string;
  root: Element;
}

export interface SlideMaster extends PartRef {
  theme: PartRef;
  shapes: ShapeNode[];
}

export interface SlideLayout extends PartRef {
  master: SlideMaster;
  shapes: ShapeNode[];
  showMasterShapes: boolean;
}

export interface Slide extends PartRef {
  index: number;
  layout: SlideLayout;
  hidden: boolean;
  showMasterShapes: boolean;
  shapes: ShapeNode[];
  notes: string;
}

export interface Presentation {
  pkg: Package;
  part: string;
  root: Element;
  width: number;
  height: number;
  slides: Slide[];
  masters: SlideMaster[];
  embeddedFonts: Element[];
}

export function readPresentation(pkg: Package): Presentation {
  const part = pkg.relOfType("", "officeDocument")?.target;
  if (!part)
    throw new Error("Not a presentation: the package has no main document");
  const root = pkg.xml(part);
  if (root.localName !== "presentation")
    throw new Error(`Not a presentation: ${root.localName}`);
  const sz = path(root, "p:sldSz");

  const masters = new Map<string, SlideMaster>();
  const layouts = new Map<string, SlideLayout>();
  const master = (mPart: string): SlideMaster => {
    let m = masters.get(mPart);
    if (!m) {
      const mRoot = pkg.xml(mPart);
      const themePart = pkg.relOfType(mPart, "theme")?.target;
      if (!themePart) throw new Error(`${mPart} has no theme`);
      m = {
        part: mPart,
        root: mRoot,
        theme: { part: themePart, root: pkg.xml(themePart) },
        shapes: [],
      };
      m.shapes = readTree(spTree(mRoot), []);
      masters.set(mPart, m);
    }
    return m;
  };
  const layout = (lPart: string): SlideLayout => {
    let l = layouts.get(lPart);
    if (!l) {
      const lRoot = pkg.xml(lPart);
      const mPart = pkg.relOfType(lPart, "slideMaster")?.target;
      if (!mPart) throw new Error(`${lPart} has no master`);
      const m = master(mPart);
      l = {
        part: lPart,
        root: lRoot,
        master: m,
        showMasterShapes: bool(lRoot, "showMasterSp") ?? true,
        shapes: readTree(spTree(lRoot), [placeholderMap(m.shapes)]),
      };
      layouts.set(lPart, l);
    }
    return l;
  };

  const slides: Slide[] = [];
  for (const id of children(path(root, "p:sldIdLst"), "p", "sldId")) {
    const sPart = pkg.rel(part, rid(id, "id"))?.target;
    if (!sPart) continue;
    const sRoot = pkg.xml(sPart);
    const lPart = pkg.relOfType(sPart, "slideLayout")?.target;
    if (!lPart) throw new Error(`${sPart} has no layout`);
    const l = layout(lPart);
    slides.push({
      part: sPart,
      root: sRoot,
      index: slides.length,
      layout: l,
      hidden: bool(sRoot, "show") === false,
      // "Hide background graphics" hides the layout's shapes and the master's.
      showMasterShapes: bool(sRoot, "showMasterSp") ?? true,
      shapes: readTree(spTree(sRoot), [
        placeholderMap(l.shapes),
        placeholderMap(l.master.shapes),
      ]),
      notes: readNotes(pkg, sPart),
    });
  }
  // Masters referenced by the presentation but by no slide still exist; we only need used ones.

  return {
    pkg,
    part,
    root,
    width: num(sz, "cx") ?? 12192000,
    height: num(sz, "cy") ?? 6858000,
    slides,
    masters: [...masters.values()],
    embeddedFonts: children(
      path(root, "p:embeddedFontLst"),
      "p",
      "embeddedFont",
    ),
  };
}

function spTree(root: Element): Element | undefined {
  return path(root, "p:cSld", "p:spTree");
}

type PlaceholderMap = Map<string, Element>;

function placeholderMap(shapes: ShapeNode[]): PlaceholderMap {
  const map: PlaceholderMap = new Map();
  for (const s of shapes) {
    if (!s.placeholder) continue;
    if (s.placeholder.idx) map.set(`idx:${s.placeholder.idx}`, s.el);
    if (!map.has(`type:${s.placeholder.type}`))
      map.set(`type:${s.placeholder.type}`, s.el);
  }
  return map;
}

/** PowerPoint's matching: idx first, then type; title types and body types collapse. */
function findInherited(
  map: PlaceholderMap,
  ph: Placeholder,
): Element | undefined {
  const byType = (t: string) => map.get(`type:${t}`);
  if (ph.type === "title" || ph.type === "ctrTitle")
    return byType(ph.type) ?? byType("title") ?? byType("ctrTitle");
  return (
    (ph.idx ? map.get(`idx:${ph.idx}`) : undefined) ??
    byType(ph.type) ??
    (ph.type === "subTitle" || ph.type === "obj" ? byType("body") : undefined)
  );
}

const KINDS = new Set([
  "sp",
  "pic",
  "grpSp",
  "graphicFrame",
  "cxnSp",
  "contentPart",
]);

function readTree(
  tree: Element | undefined,
  inherit: PlaceholderMap[],
): ShapeNode[] {
  const out: ShapeNode[] = [];
  for (const el of elements(tree)) {
    if (!KINDS.has(el.localName)) continue;
    const kind = el.localName as ShapeNode["kind"];
    const nv = [...elements(el)].find((e) => e.localName.startsWith("nv"));
    const cNvPr = path(nv, "s:cNvPr");
    const ph = path(nv, "p:nvPr", "p:ph");
    const placeholder = ph
      ? { type: attr(ph, "type") ?? "body", idx: attr(ph, "idx") }
      : undefined;
    const inherited = placeholder
      ? inherit
          .map((m) => findInherited(m, placeholder))
          .filter((e): e is Element => !!e)
      : [];
    const spPr = path(el, kind === "grpSp" ? "s:grpSpPr" : "s:spPr");
    const xfrm =
      readXfrm(path(spPr, "a:xfrm") ?? path(el, "s:xfrm")) ??
      inherited.map((i) => readXfrm(path(i, "s:spPr", "a:xfrm"))).find(Boolean);
    const node: ShapeNode = {
      id: attr(cNvPr, "id") ?? "",
      name: attr(cNvPr, "name") ?? "",
      kind,
      el,
      hidden: bool(cNvPr, "hidden") ?? false,
      placeholder,
      inherited,
      xfrm,
    };
    if (kind === "grpSp") node.children = readTree(el, []);
    out.push(node);
  }
  return out;
}

export function readXfrm(x: Element | undefined): Xfrm | undefined {
  const off = path(x, "a:off");
  const ext = path(x, "a:ext");
  if (!x || !off || !ext) return undefined;
  const chOff = path(x, "a:chOff");
  const chExt = path(x, "a:chExt");
  return {
    x: num(off, "x") ?? 0,
    y: num(off, "y") ?? 0,
    w: num(ext, "cx") ?? 0,
    h: num(ext, "cy") ?? 0,
    rot: (num(x, "rot") ?? 0) / 60000,
    flipH: bool(x, "flipH") ?? false,
    flipV: bool(x, "flipV") ?? false,
    ...(chOff && chExt
      ? {
          chX: num(chOff, "x"),
          chY: num(chOff, "y"),
          chW: num(chExt, "cx"),
          chH: num(chExt, "cy"),
        }
      : {}),
  };
}

function readNotes(pkg: Package, slidePart: string): string {
  const notesPart = pkg.relOfType(slidePart, "notesSlide")?.target;
  if (!notesPart || !pkg.has(notesPart)) return "";
  const tree = spTree(pkg.xml(notesPart));
  for (const sp of children(tree, "p", "sp")) {
    const ph = path(sp, "p:nvSpPr", "p:nvPr", "p:ph");
    if (attr(ph, "type") !== "body") continue;
    return children(path(sp, "p:txBody"), "a", "p")
      .map((p) =>
        [...elements(p)]
          .map((r) =>
            r.localName === "br"
              ? "\n"
              : r.localName === "r" || r.localName === "fld"
                ? (path(r, "a:t")?.textContent ?? "")
                : "",
          )
          .join(""),
      )
      .join("\n")
      .trim();
  }
  return "";
}

/** A shape tree outside a slide (a SmartArt drawing): no placeholders to inherit. */
export function readShapeTree(tree: Element | undefined): ShapeNode[] {
  return readTree(tree, []);
}
