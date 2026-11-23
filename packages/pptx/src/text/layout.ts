// Lays out a shape's text: runs shaped with HarfBuzz, bullets and numbering, line breaks,
// spacing, alignment, anchoring and autofit, into positioned glyphs in the shape's own
// coordinates (EMU, origin at its top-left, before rotation).
//
// PowerPoint's rules, where this follows them deliberately:
// - Single line spacing is the font's ascent + descent (hhea), times the size.
// - Autofit uses the shrink PowerPoint stored (fontScale, lnSpcReduction); nothing is refit.
// - Standard ligatures are off (PowerPoint doesn't form them); kerning is on from the
//   run's `kern` size up.
import * as hb from "harfbuzzjs";
import { attr, bool, elements, num, path } from "../ooxml.ts";
import type { Rgba } from "../render/color.ts";
import { autonumLabel } from "./autonum.ts";
import { glyphPath, type Face, type FontLibrary } from "./fonts.ts";
import {
  applyRun,
  listStyles,
  paraProps,
  runTypeface,
  type ParaProps,
  type RunProps,
  type TextStyleContext,
} from "./style.ts";
import { mapSymbolChar } from "./symbols.ts";
import type { ShapeNode } from "../slides.ts";

const PT = 12700;

export interface Glyph {
  face: Face;
  gid: number;
  x: number; // EMU, pen position
  y: number; // baseline
  size: number; // EMU per em
}

export interface GlyphRun {
  glyphs: Glyph[];
  run: RunProps;
  /** Left and right of the run's text on its line, for underline, strike and highlight. */
  x0: number;
  x1: number;
  baseline: number;
  ascent: number;
  descent: number;
}

export interface LaidLine {
  runs: GlyphRun[];
  top: number;
  bottom: number;
  baseline: number;
}

export interface LaidParagraph {
  index: number;
  lines: LaidLine[];
  /** Bounding box of the paragraph's text, in shape coordinates. */
  box: { x: number; y: number; w: number; h: number } | undefined;
}

export interface TextLayout {
  paragraphs: LaidParagraph[];
  /** Taller than the body (PowerPoint lets it overflow; nothing is clipped). */
  overflow: boolean;
  /** Height of all the text, insets excluded. */
  height: number;
}

export interface BodyProps {
  lIns: number;
  tIns: number;
  rIns: number;
  bIns: number;
  anchor: "t" | "ctr" | "b" | "just" | "dist";
  anchorCtr: boolean;
  wrap: boolean;
  vert: string;
  rot: number;
  fontScale: number;
  lnSpcReduction: number;
  numCol: number;
  spcCol: number;
}

/** a:bodyPr through the placeholder chain: the slide's attributes win over the layout's and master's. */
export function bodyProps(shape: ShapeNode): BodyProps {
  const chain = [
    path(shape.el, "s:txBody", "a:bodyPr"),
    ...shape.inherited.map((sp) => path(sp, "s:txBody", "a:bodyPr")),
  ].filter((e): e is Element => !!e);
  const pick = <T>(f: (e: Element) => T | undefined, d: T): T => {
    for (const e of chain) {
      const v = f(e);
      if (v !== undefined) return v;
    }
    return d;
  };
  // Autofit: the nearest body that says anything about it decides.
  let fontScale = 1;
  let lnSpcReduction = 0;
  for (const e of chain) {
    const norm = path(e, "a:normAutofit");
    if (norm) {
      fontScale = (num(norm, "fontScale") ?? 100000) / 100000;
      lnSpcReduction = (num(norm, "lnSpcReduction") ?? 0) / 100000;
      break;
    }
    if (path(e, "a:noAutofit") || path(e, "a:spAutoFit")) break;
  }
  return {
    lIns: pick((e) => num(e, "lIns"), 91440),
    tIns: pick((e) => num(e, "tIns"), 45720),
    rIns: pick((e) => num(e, "rIns"), 91440),
    bIns: pick((e) => num(e, "bIns"), 45720),
    anchor: pick(
      (e) => attr(e, "anchor") as BodyProps["anchor"] | undefined,
      "t",
    ),
    anchorCtr: pick((e) => bool(e, "anchorCtr"), false),
    wrap: pick((e) => attr(e, "wrap"), "square") !== "none",
    vert: pick((e) => attr(e, "vert"), "horz"),
    rot: pick((e) => num(e, "rot"), 0) / 60000,
    fontScale,
    lnSpcReduction,
    numCol: pick((e) => num(e, "numCol"), 1),
    spcCol: pick((e) => num(e, "spcCol"), 0),
  };
}

export interface LayoutInput {
  ctx: TextStyleContext;
  fonts: FontLibrary;
  shape: ShapeNode;
  /** The text rectangle (geometry's a:rect), shape coordinates. */
  rect: { l: number; t: number; r: number; b: number };
  slideNumber: number;
  /** For text that isn't the shape's own p:txBody (table cells): the body and its setup. */
  txBody?: Element;
  body?: BodyProps;
  styles?: { styles: Element[]; fontRef?: Element };
  /** Applied to each paragraph's run defaults (table styles' text properties). */
  runDefaults?: (run: RunProps) => RunProps;
}

/** One shaped piece: a run's text in one face. */
interface Piece {
  text: string;
  run: RunProps;
  face: Face;
  size: number; // EMU per em
  /** Per UTF-16 unit of `text`: advance (EMU) given to that character's cluster. */
  advances: number[];
  glyphs: {
    gid: number;
    cluster: number;
    dx: number;
    dy: number;
    adv: number;
  }[];
  /** true for a forced line break. */
  br?: boolean;
  tab?: boolean;
}

export function layoutText(input: LayoutInput): TextLayout | undefined {
  const txBody = input.txBody ?? path(input.shape.el, "s:txBody");
  if (!txBody) return undefined;
  const body = input.body ?? bodyProps(input.shape);
  const styles = input.styles ?? listStyles(input.ctx, input.shape);
  const paras = [...elements(txBody)].filter((e) => e.localName === "p");
  if (!paras.length) return undefined;

  const left = input.rect.l + body.lIns;
  const right = input.rect.r - body.rIns;
  const width = Math.max(right - left, 0);

  const laid: LaidParagraph[] = [];
  let y = 0; // relative to the top of the text block
  const autonumCounters = new Map<string, number>();
  let prevAft = 0;

  paras.forEach((p, index) => {
    const pPr = path(p, "a:pPr");
    const props = paraProps(input.ctx, styles, pPr);
    if (input.runDefaults) props.defRun = input.runDefaults(props.defRun);
    const lnPct =
      "pct" in props.lnSpc
        ? Math.max(props.lnSpc.pct - body.lnSpcReduction, 0)
        : 1;
    const pieces = shapeParagraph(input, p, props, body);
    const textLen = pieces.reduce(
      (n, pc) => n + (pc.br ? 0 : pc.text.length),
      0,
    );
    const endRun = endRunProps(input, p, props);
    const firstRun = pieces.find((pc) => !pc.br)?.run ?? endRun;

    // Bullet: only on paragraphs with text.
    let bullet: Piece | undefined;
    if (textLen > 0 && props.bullet.kind !== "none") {
      const key = `${props.level}`;
      let label: string | undefined;
      if (props.bullet.kind === "char") label = props.bullet.char;
      else if (props.bullet.kind === "autonum") {
        const n = autonumCounters.get(key) ?? props.bullet.startAt;
        autonumCounters.set(key, n + 1);
        label = autonumLabel(props.bullet.scheme, n);
      }
      if (label) bullet = shapeBullet(input, label, props, firstRun, body);
    } else if (textLen > 0) {
      // A paragraph without numbering at this level restarts numbering below it.
    }
    if (props.bullet.kind !== "autonum") {
      for (const k of [...autonumCounters.keys()])
        if (Number(k) >= props.level) autonumCounters.delete(k);
    }

    // Space before: none on the first paragraph (PowerPoint ignores it there).
    const sizeOf = (r: RunProps) => r.size * body.fontScale * PT;
    const bef = index === 0 ? 0 : spaceEmu(props.spcBef, sizeOf(firstRun));
    y += Math.max(bef, 0);
    void prevAft;

    const indentFirst = props.marL + props.indent;
    const lines = breakLines(pieces, {
      width,
      firstX: bullet ? bulletTextStart(props, bullet) : indentFirst,
      restX: props.marL,
      wrap: body.wrap,
      tabs: props.tabs,
      defTab: props.defTabSz,
    });

    const laidLines: LaidLine[] = [];
    lines.forEach((line, li) => {
      // Line height: the tallest run's single spacing, times the paragraph's spacing.
      const metrics = (
        line.pieces.length
          ? line.pieces
          : [
              {
                run: endRun,
                face: faceFor(input, endRun, "x"),
                size: sizeOf(endRun),
              } as Piece,
            ]
      ).map((pc) => ({
        asc: (pc.face.ascender / pc.face.upem) * pc.size,
        desc: (pc.face.descender / pc.face.upem) * pc.size,
      }));
      if (li === 0 && bullet)
        metrics.push({
          asc: (bullet.face.ascender / bullet.face.upem) * bullet.size,
          desc: (bullet.face.descender / bullet.face.upem) * bullet.size,
        });
      const asc = Math.max(...metrics.map((m) => m.asc));
      const desc = Math.max(...metrics.map((m) => m.desc));
      let height: number;
      let baseline: number;
      if ("pts" in props.lnSpc) {
        height = props.lnSpc.pts * (1 - body.lnSpcReduction);
        baseline = y + height - desc;
      } else {
        height = (asc + desc) * lnPct;
        baseline = y + asc * lnPct;
      }
      const runs: GlyphRun[] = [];
      let x = left + line.x;
      // Alignment within the available width.
      const used = line.width;
      const avail = width - line.x;
      const last = li === lines.length - 1;
      let extraPerSpace = 0;
      if (props.algn === "ctr") x += (avail - used) / 2;
      else if (props.algn === "r") x += avail - used;
      else if ((props.algn === "just" && !last) || props.algn === "dist") {
        const spaces = line.pieces.reduce(
          (n, pc) => n + countSpaces(pc.text),
          0,
        );
        if (spaces > 0 && body.wrap) extraPerSpace = (avail - used) / spaces;
      }
      if (li === 0 && bullet) {
        const bx =
          left +
          (props.marL + props.indent) +
          (props.algn === "ctr" ? (avail - used) / 2 : 0);
        runs.push(placePiece(bullet, bx, baseline, 0));
      }
      for (const pc of line.pieces) {
        const placed = placePiece(pc, x, baseline, extraPerSpace);
        runs.push(placed);
        x = placed.x1;
      }
      laidLines.push({ runs, top: y, bottom: y + height, baseline });
      y += height;
    });

    const aft = spaceEmu(props.spcAft, sizeOf(firstRun));
    y += Math.max(aft, 0);
    prevAft = aft;
    laid.push({ index, lines: laidLines, box: undefined });
  });

  // Vertical anchoring within the text rectangle.
  const top = input.rect.t + body.tIns;
  const avail = input.rect.b - body.bIns - top;
  const total = y;
  const shift =
    body.anchor === "ctr"
      ? top + (avail - total) / 2
      : body.anchor === "b"
        ? top + avail - total
        : top;
  for (const p of laid) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const l of p.lines) {
      l.top += shift;
      l.bottom += shift;
      l.baseline += shift;
      for (const r of l.runs) {
        r.baseline += shift;
        for (const g of r.glyphs) g.y += shift;
        if (r.glyphs.length) {
          x0 = Math.min(x0, r.x0);
          x1 = Math.max(x1, r.x1);
        }
      }
      if (l.runs.some((r) => r.glyphs.length)) {
        y0 = Math.min(y0, l.top);
        y1 = Math.max(y1, l.bottom);
      }
    }
    p.box = x0 < x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : undefined;
  }
  return { paragraphs: laid, overflow: total > avail, height: total };
}

function countSpaces(s: string) {
  let n = 0;
  for (const c of s) if (c === " ") n++;
  return n;
}

function spaceEmu(s: { pct: number } | { pts: number }, size: number): number {
  return "pts" in s ? s.pts : s.pct * size * 1.2;
}

function endRunProps(
  input: LayoutInput,
  p: Element,
  props: ParaProps,
): RunProps {
  const end = path(p, "a:endParaRPr");
  return end ? applyRun(input.ctx, props.defRun, end) : props.defRun;
}

function faceFor(input: LayoutInput, run: RunProps, char: string): Face {
  const script = scriptOf(char.codePointAt(0) ?? 32);
  const typeface = runTypeface(input.ctx.theme, run, script);
  return input.fonts.face(typeface, run.bold, run.italic);
}

function scriptOf(cp: number): "latin" | "ea" | "cs" {
  if (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x20000 && cp <= 0x2fa1f)
  )
    return "ea";
  if (
    (cp >= 0x0590 && cp <= 0x08ff) ||
    (cp >= 0x0900 && cp <= 0x0dff) ||
    (cp >= 0x0e00 && cp <= 0x0e7f) ||
    (cp >= 0xfb1d && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  )
    return "cs";
  return "latin";
}

/** The paragraph's runs, fields and breaks, shaped into pieces. */
function shapeParagraph(
  input: LayoutInput,
  p: Element,
  props: ParaProps,
  body: BodyProps,
): Piece[] {
  const out: Piece[] = [];
  for (const e of elements(p)) {
    if (e.localName === "br") {
      const run = applyRun(input.ctx, props.defRun, path(e, "a:rPr") ?? e);
      out.push({
        text: "",
        run,
        face: faceFor(input, run, "x"),
        size: run.size * body.fontScale * PT,
        advances: [],
        glyphs: [],
        br: true,
      });
      continue;
    }
    if (e.localName !== "r" && e.localName !== "fld") continue;
    const rPr = path(e, "a:rPr");
    const run = rPr ? applyRun(input.ctx, props.defRun, rPr) : props.defRun;
    let text = path(e, "a:t")?.textContent ?? "";
    if (e.localName === "fld" && attr(e, "type") === "slidenum")
      text = String(input.slideNumber);
    if (run.hyperlink) {
      const hl = input.ctx.colors.scheme[input.ctx.colors.map.hlink ?? "hlink"];
      if (hl) run.color = hl;
      if (run.underline === "none") run.underline = "sng";
    }
    if (run.cap === "all") text = text.toUpperCase();
    // Tabs become their own pieces; text splits where the face must change.
    for (const [i, part] of text.split("\t").entries()) {
      if (i > 0)
        out.push({
          text: "\t",
          run,
          face: faceFor(input, run, "x"),
          size: run.size * body.fontScale * PT,
          advances: [0],
          glyphs: [],
          tab: true,
        });
      if (part) out.push(...shapeText(input, part, run, body));
    }
  }
  return out;
}

function shapeText(
  input: LayoutInput,
  text: string,
  run: RunProps,
  body: BodyProps,
): Piece[] {
  // Split into stretches drawn with one face (script font, then the symbol fallback).
  const out: Piece[] = [];
  let cur = "";
  let curFace: Face | undefined;
  const flush = () => {
    if (cur && curFace) out.push(shapeWith(cur, curFace, run, body));
    cur = "";
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let face = faceFor(input, run, ch);
    if (face.font.nominalGlyph(cp) === undefined && cp > 32) {
      const fb = input.fonts.fallback(run.bold, run.italic);
      if (fb.font.nominalGlyph(cp) !== undefined) face = fb;
    }
    if (curFace && face !== curFace) flush();
    curFace = face;
    cur += ch;
  }
  flush();
  return out;
}

function shapeWith(
  text: string,
  face: Face,
  run: RunProps,
  body: BodyProps,
  sizeOverride?: number,
): Piece {
  const size =
    sizeOverride ??
    run.size * body.fontScale * PT * (run.baseline !== 0 ? 2 / 3 : 1);
  const buf = new hb.Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  const kern = run.kern > 0 && run.size * body.fontScale >= run.kern;
  hb.shape(face.font, buf, [
    new hb.Feature("liga", 0),
    new hb.Feature("clig", 0),
    new hb.Feature("kern", kern ? 1 : 0),
  ]);
  const infos = buf.getGlyphInfos();
  const pos = buf.getGlyphPositions();
  const scale = size / face.upem;
  const spacing = run.spacing * PT;
  const advances = new Array<number>(text.length).fill(0);
  const glyphs = infos.map((g, i) => {
    const adv = pos[i]!.xAdvance * scale + spacing;
    advances[g.cluster] = (advances[g.cluster] ?? 0) + adv;
    return {
      gid: g.codepoint,
      cluster: g.cluster,
      dx: pos[i]!.xOffset * scale,
      dy: pos[i]!.yOffset * scale,
      adv,
    };
  });
  return { text, run, face, size, advances, glyphs };
}

function shapeBullet(
  input: LayoutInput,
  label: string,
  props: ParaProps,
  first: RunProps,
  body: BodyProps,
): Piece {
  const run: RunProps = {
    ...first,
    underline: "none",
    strike: "noStrike",
    baseline: 0,
    spacing: 0,
    hyperlink: false,
  };
  if (props.buColor) {
    run.color = props.buColor;
    run.fill = undefined;
  }
  const size =
    props.buSize === undefined
      ? first.size * body.fontScale * PT
      : "pct" in props.buSize
        ? props.buSize.pct * first.size * body.fontScale * PT
        : props.buSize.pts * body.fontScale * PT;
  let text = label;
  let face: Face;
  if (props.buFont) {
    const mapped = mapSymbolChar(props.buFont, label);
    text = mapped.text;
    face = mapped.symbol
      ? input.fonts.fallback(false, false)
      : input.fonts.face(props.buFont, run.bold, run.italic);
  } else face = faceFor(input, run, label);
  if (face.font.nominalGlyph(text.codePointAt(0) ?? 0x2022) === undefined)
    face = input.fonts.fallback(false, false);
  return shapeWith(text, face, run, body, size);
}

/** Where the first line's text starts when it has a bullet (hanging indent, else after it). */
function bulletTextStart(props: ParaProps, bullet: Piece): number {
  const bx = props.marL + props.indent;
  const bw = bullet.advances.reduce((a, b) => a + b, 0);
  if (props.indent < 0 && bx + bw <= props.marL) return props.marL;
  // Otherwise the text follows the bullet at the next default tab stop.
  const after = bx + bw;
  return Math.ceil(after / props.defTabSz) * props.defTabSz;
}

interface Line {
  pieces: Piece[];
  x: number;
  width: number;
}

/** Greedy line breaking at spaces (and between CJK ideographs), breaking long words by character. */
function breakLines(
  pieces: Piece[],
  o: {
    width: number;
    firstX: number;
    restX: number;
    wrap: boolean;
    tabs: { pos: number }[];
    defTab: number;
  },
): Line[] {
  const lines: Line[] = [];
  let cur: Piece[] = [];
  let x0 = o.firstX;
  let pen = 0; // width used on the current line
  const max = () => (o.wrap ? o.width - x0 : Infinity);
  const newLine = () => {
    lines.push({ pieces: cur, x: x0, width: trimmedWidth(cur) });
    cur = [];
    x0 = o.restX;
    pen = 0;
  };

  for (const pc of pieces) {
    if (pc.br) {
      cur.push({ ...pc, text: "", advances: [], glyphs: [] });
      newLine();
      continue;
    }
    if (pc.tab) {
      const at = x0 + pen;
      const stop =
        o.tabs.map((t) => t.pos).find((p) => p > at + 1) ??
        (Math.floor(at / o.defTab) + 1) * o.defTab;
      const w = stop - at;
      cur.push({ ...pc, advances: [w] });
      pen += w;
      continue;
    }
    // Walk the piece's characters, splitting it where lines break.
    let start = 0;
    let lastBreak = -1; // index in pc.text after which a break is allowed
    let width = 0;
    let widthAtBreak = 0;
    for (let i = 0; i < pc.text.length; i++) {
      const ch = pc.text[i]!;
      const adv = pc.advances[i] ?? 0;
      const isSpace = ch === " " || ch === "　";
      if (!isSpace && pen + width + adv > max() && (pen > 0 || width > 0)) {
        if (lastBreak >= start) {
          // Break after the last opportunity.
          cur.push(slice(pc, start, lastBreak + 1));
          newLine();
          start = lastBreak + 1;
          width = width - widthAtBreak;
          lastBreak = -1;
        } else if (pen > 0) {
          // The word doesn't fit after what's already on the line: move it down whole.
          newLine();
        } else {
          // A word longer than the line: break it here.
          cur.push(slice(pc, start, i));
          newLine();
          start = i;
          width = 0;
        }
      }
      width += adv;
      if (isSpace || breaksAfter(pc.text, i)) {
        lastBreak = i;
        widthAtBreak = width;
      }
    }
    if (start < pc.text.length) {
      const rest = slice(pc, start, pc.text.length);
      cur.push(rest);
      pen += rest.advances.reduce((a, b) => a + b, 0);
    }
  }
  if (cur.length || !lines.length) newLine();
  return lines;
}

function breaksAfter(text: string, i: number): boolean {
  const c = text.codePointAt(i) ?? 0;
  const n = text.codePointAt(i + 1) ?? 0;
  if (
    (c === 0x2d || c === 0x2013 || c === 0x2014) &&
    i > 0 &&
    /\p{L}/u.test(text[i - 1]!)
  )
    return true;
  if (scriptOf(c) === "ea" || scriptOf(n) === "ea")
    return !/[、。，．）」』】〉》！？：；]/.test(String.fromCodePoint(n));
  return false;
}

function slice(pc: Piece, a: number, b: number): Piece {
  return {
    ...pc,
    text: pc.text.slice(a, b),
    advances: pc.advances.slice(a, b),
    glyphs: pc.glyphs
      .filter((g) => g.cluster >= a && g.cluster < b)
      .map((g) => ({ ...g, cluster: g.cluster - a })),
  };
}

/** A line's width without its trailing spaces, which hang past the margin. */
function trimmedWidth(pieces: Piece[]): number {
  let total = pieces.reduce(
    (n, pc) => n + pc.advances.reduce((a, b) => a + b, 0),
    0,
  );
  for (let p = pieces.length - 1; p >= 0; p--) {
    const pc = pieces[p]!;
    let i = pc.text.length - 1;
    while (i >= 0 && pc.text[i] === " ") total -= pc.advances[i--] ?? 0;
    if (i >= 0) break;
  }
  return total;
}

function placePiece(
  pc: Piece,
  x: number,
  baseline: number,
  extraPerSpace: number,
): GlyphRun {
  const shift =
    pc.run.baseline * (pc.size / (pc.run.baseline !== 0 ? 2 / 3 : 1));
  const glyphs: Glyph[] = [];
  let pen = x;
  // Glyphs carry their own advance; spaces get the justification extra.
  for (const g of pc.glyphs) {
    glyphs.push({
      face: pc.face,
      gid: g.gid,
      x: pen + g.dx,
      y: baseline - g.dy - shift,
      size: pc.size,
    });
    pen += g.adv;
    if (extraPerSpace && pc.text[g.cluster] === " ") pen += extraPerSpace;
  }
  if (pc.tab) pen += pc.advances[0] ?? 0;
  return {
    glyphs,
    run: pc.run,
    x0: x,
    x1: pen,
    baseline: baseline - shift,
    ascent: (pc.face.ascender / pc.face.upem) * pc.size,
    descent: (pc.face.descender / pc.face.upem) * pc.size,
  };
}

/** SVG for laid-out text: glyph outlines (defined once per layer) placed with <use>. */
export function textSvg(
  layout: TextLayout,
  only: Set<number> | undefined,
  skip: Set<number> | undefined,
  glyphDef: (face: Face, gid: number) => string,
  colorAttrs: (run: RunProps) => string,
): string {
  let out = "";
  for (const p of layout.paragraphs) {
    if (only && !only.has(p.index)) continue;
    if (skip?.has(p.index)) continue;
    for (const line of p.lines) {
      for (const r of line.runs) {
        if (!r.glyphs.length) continue;
        const fill = colorAttrs(r.run);
        if (r.run.highlight) {
          const h = r.run.highlight;
          out += `<rect x="${Math.round(r.x0)}" y="${Math.round(r.baseline - r.ascent)}" width="${Math.round(r.x1 - r.x0)}" height="${Math.round(r.ascent + r.descent)}" fill="rgb(${h.r},${h.g},${h.b})"/>`;
        }
        let uses = "";
        for (const g of r.glyphs) {
          const d = glyphPath(g.face, g.gid);
          if (!d) continue;
          const id = glyphDef(g.face, g.gid);
          const s = g.size / g.face.upem;
          const skew = g.face.fakeItalic ? ` ${round4(-0.2 * s)}` : " 0";
          uses += `<use href="#${id}" transform="matrix(${round4(s)} 0${skew} ${round4(-s)} ${Math.round(g.x)} ${Math.round(g.y)})"/>`;
        }
        // Synthetic bold: outline the glyphs in their own colour (in font units, inside <use>).
        const face0 = r.glyphs[0]!.face;
        const color = /fill="([^"]+)"/.exec(fill)?.[1];
        const bold =
          face0.fakeBold && color
            ? ` stroke="${color}" stroke-width="${Math.round(face0.upem * 0.03)}" stroke-linejoin="round"`
            : "";
        out += `<g${fill}${bold}>${uses}</g>`;
        if (r.run.underline !== "none" || r.run.strike !== "noStrike")
          out += decorations(r, fill);
      }
    }
  }
  return out;
}

function decorations(r: GlyphRun, fill: string): string {
  const face = r.glyphs[0]!.face;
  const size = r.glyphs[0]!.size;
  const s = size / face.upem;
  const thick = Math.max(
    (face.font.getMetricPositionWithFallback(hb.MetricsTag.UNDERLINE_SIZE) ||
      face.upem * 0.05) * s,
    6350,
  );
  let out = "";
  const line = (y: number) =>
    `<rect x="${Math.round(r.x0)}" y="${Math.round(y)}" width="${Math.round(r.x1 - r.x0)}" height="${Math.round(thick)}"${fill}/>`;
  if (r.run.underline !== "none") {
    const off =
      -(
        face.font.getMetricPositionWithFallback(
          hb.MetricsTag.UNDERLINE_OFFSET,
        ) || -face.upem * 0.1
      ) * s;
    out += line(r.baseline + off);
    if (r.run.underline.startsWith("dbl"))
      out += line(r.baseline + off + thick * 2);
  }
  if (r.run.strike !== "noStrike") {
    const off =
      (face.font.getMetricPositionWithFallback(
        hb.MetricsTag.STRIKEOUT_OFFSET,
      ) || face.upem * 0.3) * s;
    out += line(r.baseline - off);
    if (r.run.strike === "dblStrike") out += line(r.baseline - off - thick * 2);
  }
  return out;
}

function round4(v: number) {
  return Math.round(v * 1e6) / 1e6;
}

export type { Rgba };
