// Text properties through PowerPoint's cascade. For a paragraph at level n, lowest first:
//   presentation defaultTextStyle → the master's title/body style (placeholders) →
//   the shape style's fontRef → master, layout and slide list styles (lstStyle) → a:pPr/a:rPr.
// Which master style applies follows LibreOffice's oox/source/ppt/pptshape.cxx: titles use
// titleStyle; body, subTitle and obj use bodyStyle; everything else the default style.
import { attr, bool, elements, num, path } from "../ooxml.ts";
import {
  colorChoice,
  readColor,
  type ColorContext,
  type Rgba,
} from "../render/color.ts";
import { themeFont, type Theme } from "../render/theme.ts";
import type { Presentation, ShapeNode, Slide } from "../slides.ts";

export type Bullet =
  | { kind: "none" }
  | { kind: "char"; char: string }
  | { kind: "autonum"; scheme: string; startAt: number }
  | { kind: "blip" };

export interface ParaProps {
  level: number;
  marL: number; // EMU
  indent: number; // EMU, may be negative (hanging)
  algn: "l" | "ctr" | "r" | "just" | "dist" | "justLow" | "thaiDist";
  /** Line spacing: a fraction of single spacing, or exact EMU. */
  lnSpc: { pct: number } | { pts: number };
  spcBef: { pct: number } | { pts: number };
  spcAft: { pct: number } | { pts: number };
  bullet: Bullet;
  buFont?: string; // undefined: follows the text
  buSize?: { pct: number } | { pts: number }; // undefined: follows the text
  buColor?: Rgba; // undefined: follows the text
  defTabSz: number;
  tabs: { pos: number; algn: string }[];
  rtl: boolean;
  eaLnBrk: boolean;
  latinLnBrk: boolean;
  hangingPunct: boolean;
  fontAlgn: string;
  defRun: RunProps;
}

export interface RunProps {
  size: number; // points
  bold: boolean;
  italic: boolean;
  underline: string; // "none", "sng", "dbl", ...
  strike: string; // "noStrike", "sngStrike", "dblStrike"
  baseline: number; // fraction of the size: 0.3 superscript, -0.25 subscript
  cap: "none" | "small" | "all";
  spacing: number; // points added between characters
  kern: number; // kern from this size (points) up; 0 means always
  latin: string;
  ea: string;
  cs: string;
  sym?: string;
  color?: Rgba;
  /** The fill element when it isn't a plain colour (gradient text). */
  fill?: Element;
  highlight?: Rgba;
  /** a:ln on the run (outlined text). */
  outline?: Element;
  hyperlink: boolean;
  lang?: string;
}

export interface TextStyleContext {
  pres: Presentation;
  slide: Slide;
  theme: Theme;
  colors: ColorContext;
}

/** The lstStyle-like containers that apply to a shape's text, lowest priority first. */
export function listStyles(
  ctx: TextStyleContext,
  shape: ShapeNode,
): {
  styles: Element[];
  fontRef?: Element;
} {
  const out: Element[] = [];
  const dflt = path(ctx.pres.root, "p:defaultTextStyle");
  if (dflt) out.push(dflt);
  const type = shape.placeholder?.type;
  const txStyles = path(ctx.slide.layout.master.root, "p:txStyles");
  if (type === "title" || type === "ctrTitle")
    pushIf(out, path(txStyles, "p:titleStyle"));
  else if (
    type === "body" ||
    type === "subTitle" ||
    type === "obj" ||
    (shape.placeholder && !type)
  )
    pushIf(out, path(txStyles, "p:bodyStyle"));
  // Inherited placeholders: farthest (master) first.
  for (const sp of [...shape.inherited].reverse())
    pushIf(out, path(sp, "s:txBody", "a:lstStyle"));
  pushIf(out, path(shape.el, "s:txBody", "a:lstStyle"));
  return { styles: out, fontRef: path(shape.el, "s:style", "a:fontRef") };
}

function pushIf(list: Element[], e: Element | undefined) {
  if (e) list.push(e);
}

const BASE_RUN: RunProps = {
  size: 18,
  bold: false,
  italic: false,
  underline: "none",
  strike: "noStrike",
  baseline: 0,
  cap: "none",
  spacing: 0,
  kern: 0,
  latin: "+mn-lt",
  ea: "+mn-ea",
  cs: "+mn-cs",
  hyperlink: false,
};

/** Paragraph properties for one paragraph (`pPr` may be undefined). */
export function paraProps(
  ctx: TextStyleContext,
  styles: { styles: Element[]; fontRef?: Element },
  pPr: Element | undefined,
): ParaProps {
  const level = Math.min(Math.max(num(pPr, "lvl") ?? 0, 0), 8);
  const layers = styles.styles.map(
    (s) =>
      path(s, `a:lvl${level + 1}pPr`) ??
      (level === 0 ? path(s, "a:defPPr") : undefined),
  );
  const all = [...layers, pPr].filter((e): e is Element => !!e);

  const p: ParaProps = {
    level,
    marL: 0,
    indent: 0,
    algn: "l",
    lnSpc: { pct: 1 },
    spcBef: { pts: 0 },
    spcAft: { pts: 0 },
    bullet: { kind: "none" },
    defTabSz: 914400,
    tabs: [],
    rtl: false,
    eaLnBrk: true,
    latinLnBrk: false,
    hangingPunct: true,
    fontAlgn: "auto",
    defRun: { ...BASE_RUN },
  };
  for (const e of all) {
    p.marL = num(e, "marL") ?? p.marL;
    p.indent = num(e, "indent") ?? p.indent;
    p.algn = (attr(e, "algn") as ParaProps["algn"]) ?? p.algn;
    p.defTabSz = num(e, "defTabSz") ?? p.defTabSz;
    p.rtl = bool(e, "rtl") ?? p.rtl;
    p.eaLnBrk = bool(e, "eaLnBrk") ?? p.eaLnBrk;
    p.latinLnBrk = bool(e, "latinLnBrk") ?? p.latinLnBrk;
    p.hangingPunct = bool(e, "hangingPunct") ?? p.hangingPunct;
    p.fontAlgn = attr(e, "fontAlgn") ?? p.fontAlgn;
    p.lnSpc = spacing(path(e, "a:lnSpc")) ?? p.lnSpc;
    p.spcBef = spacing(path(e, "a:spcBef")) ?? p.spcBef;
    p.spcAft = spacing(path(e, "a:spcAft")) ?? p.spcAft;
    for (const c of elements(e)) {
      switch (c.localName) {
        case "buNone":
          p.bullet = { kind: "none" };
          break;
        case "buChar":
          p.bullet = { kind: "char", char: attr(c, "char") ?? "•" };
          break;
        case "buAutoNum":
          p.bullet = {
            kind: "autonum",
            scheme: attr(c, "type") ?? "arabicPeriod",
            startAt: num(c, "startAt") ?? 1,
          };
          break;
        case "buBlip":
          p.bullet = { kind: "blip" };
          break;
        case "buFontTx":
          p.buFont = undefined;
          break;
        case "buFont":
          p.buFont = attr(c, "typeface");
          break;
        case "buSzTx":
          p.buSize = undefined;
          break;
        case "buSzPct":
          p.buSize = { pct: (num(c, "val") ?? 100000) / 100000 };
          break;
        case "buSzPts":
          p.buSize = { pts: (num(c, "val") ?? 1800) / 100 };
          break;
        case "buClrTx":
          p.buColor = undefined;
          break;
        case "buClr":
          p.buColor = readColor(colorChoice(c), ctx.colors);
          break;
        case "tabLst":
          p.tabs = [...elements(c)].map((t) => ({
            pos: num(t, "pos") ?? 0,
            algn: attr(t, "algn") ?? "l",
          }));
          break;
      }
    }
  }
  // Run defaults: each layer's defRPr, with the style's fontRef above the shared styles.
  const runLayers: (Element | undefined)[] = [];
  styles.styles.forEach((s, i) => {
    runLayers.push(layers[i] ? path(layers[i], "a:defRPr") : undefined);
    void s;
  });
  // The fontRef sits above the presentation/master styles, below the list styles: insert it
  // after the master-level entries (defaultTextStyle and the master text style).
  const listStart = masterLevelCount(ctx, styles.styles);
  let run = { ...BASE_RUN };
  runLayers.forEach((r, i) => {
    if (i === listStart && styles.fontRef)
      run = applyFontRef(ctx, run, styles.fontRef);
    if (r) run = applyRun(ctx, run, r);
  });
  if (runLayers.length <= listStart && styles.fontRef)
    run = applyFontRef(ctx, run, styles.fontRef);
  if (pPr) {
    const d = path(pPr, "a:defRPr");
    if (d) run = applyRun(ctx, run, d);
  }
  p.defRun = run;
  return p;
}

function masterLevelCount(ctx: TextStyleContext, styles: Element[]): number {
  let n = 0;
  const txStyles = path(ctx.slide.layout.master.root, "p:txStyles");
  for (const s of styles) {
    if (
      s === path(ctx.pres.root, "p:defaultTextStyle") ||
      s.parentNode === txStyles
    )
      n++;
    else break;
  }
  return n;
}

function applyFontRef(
  ctx: TextStyleContext,
  run: RunProps,
  fontRef: Element,
): RunProps {
  const idx = attr(fontRef, "idx");
  const out = { ...run };
  if (idx === "major")
    [out.latin, out.ea, out.cs] = ["+mj-lt", "+mj-ea", "+mj-cs"];
  else if (idx === "minor")
    [out.latin, out.ea, out.cs] = ["+mn-lt", "+mn-ea", "+mn-cs"];
  const c = readColor(colorChoice(fontRef), ctx.colors);
  if (c) {
    out.color = c;
    out.fill = undefined;
  }
  return out;
}

/** Overlays one a:rPr / a:defRPr / a:endParaRPr on run properties. */
export function applyRun(
  ctx: TextStyleContext,
  run: RunProps,
  r: Element,
): RunProps {
  const out = { ...run };
  const sz = num(r, "sz");
  if (sz !== undefined) out.size = sz / 100;
  out.bold = bool(r, "b") ?? out.bold;
  out.italic = bool(r, "i") ?? out.italic;
  out.underline = attr(r, "u") ?? out.underline;
  out.strike = attr(r, "strike") ?? out.strike;
  const baseline = num(r, "baseline");
  if (baseline !== undefined) out.baseline = baseline / 100000;
  out.cap = (attr(r, "cap") as RunProps["cap"]) ?? out.cap;
  const spc = num(r, "spc");
  if (spc !== undefined) out.spacing = spc / 100;
  const kern = num(r, "kern");
  if (kern !== undefined) out.kern = kern / 100;
  out.lang = attr(r, "lang") ?? out.lang;
  for (const c of elements(r)) {
    switch (c.localName) {
      case "latin":
        out.latin = attr(c, "typeface") ?? out.latin;
        break;
      case "ea":
        out.ea = attr(c, "typeface") ?? out.ea;
        break;
      case "cs":
        out.cs = attr(c, "typeface") ?? out.cs;
        break;
      case "sym":
        out.sym = attr(c, "typeface");
        break;
      case "solidFill":
        out.color = readColor(colorChoice(c), ctx.colors);
        out.fill = undefined;
        break;
      case "gradFill":
      case "pattFill":
      case "blipFill":
        out.fill = c;
        // A gradient's first stop stands in where a single colour is needed.
        out.color =
          readColor(colorChoice(path(c, "a:gsLst", "a:gs")), ctx.colors) ??
          out.color;
        break;
      case "noFill":
        out.color = { r: 0, g: 0, b: 0, a: 0 };
        out.fill = undefined;
        break;
      case "highlight":
        out.highlight = readColor(colorChoice(c), ctx.colors);
        break;
      case "ln":
        out.outline = c;
        break;
      case "hlinkClick":
        out.hyperlink = true;
        break;
    }
  }
  return out;
}

/** The typeface for a run and script, with theme references resolved. */
export function runTypeface(
  theme: Theme,
  run: RunProps,
  script: "latin" | "ea" | "cs",
): string {
  const t =
    themeFont(theme, run[script]) ||
    themeFont(theme, run.latin) ||
    theme.minor.latin;
  return t;
}

function spacing(
  e: Element | undefined,
): { pct: number } | { pts: number } | undefined {
  if (!e) return undefined;
  const pct = path(e, "a:spcPct");
  if (pct) return { pct: (num(pct, "val") ?? 100000) / 100000 };
  const pts = path(e, "a:spcPts");
  if (pts) return { pts: ((num(pts, "val") ?? 0) / 100) * 12700 };
  return undefined;
}
