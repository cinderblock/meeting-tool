// One shape (sp, cxnSp, pic, grpSp, graphicFrame) → SVG, in slide coordinates (EMU).
import type { Rect } from "@meeting/slideshow/format";
import { shapeGeometry, type Geometry } from "../geometry/index.ts";
import { path } from "../ooxml.ts";
import { readXfrm, type ShapeNode, type Xfrm } from "../slides.ts";
import { layoutText, textSvg, type TextLayout } from "../text/layout.ts";
import type { FontLibrary } from "../text/fonts.ts";
import type { RunProps, TextStyleContext } from "../text/style.ts";
import { svgColor } from "./color.ts";
import {
  fillAttrs,
  fillOf,
  pictureFill,
  refFill,
  round,
  strokeAttrs,
  styleRef,
  type PaintContext,
} from "./paint.ts";

/** A 2D affine transform [a b c d e f], as in SVG's matrix(). */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function matrixAttr(m: Matrix): string {
  if (m.every((v, i) => v === IDENTITY[i])) return "";
  return ` transform="matrix(${m.map((v, i) => (i < 4 ? Math.round(v * 1e6) / 1e6 : Math.round(v))).join(" ")})"`;
}

/** Shape box (0,0,w,h) → parent space: position, rotation about the centre, flips. */
export function shapeMatrix(x: Xfrm, flips = true): Matrix {
  const cx = x.w / 2;
  const cy = x.h / 2;
  const rad = (x.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const fx = flips && x.flipH ? -1 : 1;
  const fy = flips && x.flipV ? -1 : 1;
  // translate(x+cx, y+cy) · rotate · scale(fx, fy) · translate(-cx, -cy)
  let m: Matrix = [1, 0, 0, 1, x.x + cx, x.y + cy];
  m = multiply(m, [cos, sin, -sin, cos, 0, 0]);
  m = multiply(m, [fx, 0, 0, fy, 0, 0]);
  return multiply(m, [1, 0, 0, 1, -cx, -cy]);
}

/** A group's child coordinate space → the group's own box. */
function childMatrix(x: Xfrm): Matrix {
  const sx = x.chW ? x.w / x.chW : 1;
  const sy = x.chH ? x.h / x.chH : 1;
  return [sx, 0, 0, sy, -(x.chX ?? 0) * sx, -(x.chY ?? 0) * sy];
}

export interface ShapeRenderContext {
  paint: PaintContext;
  text: TextStyleContext;
  fonts: FontLibrary;
  slideNumber: number;
  /** Renders a graphic frame's content (tables, SmartArt drawings, charts). */
  graphicFrame(shape: ShapeNode, m: Matrix, ctx: ShapeRenderContext): string;
}

export interface Rendered {
  svg: string;
  /** Slide-space bounding box of what was drawn (shape, outline, overflowing text). */
  bounds: Rect | undefined;
  text?: { layout: TextLayout; matrix: Matrix };
}

const layoutCache = new WeakMap<Element, { layout: TextLayout | undefined }>();

/**
 * Renders a shape. `paragraphs` limits the text to some paragraphs (and drops the
 * shape's geometry: that's the layer of a paragraph build); `skip` leaves some out.
 */
export function renderShape(
  shape: ShapeNode,
  parent: Matrix,
  ctx: ShapeRenderContext,
  opts: { only?: Set<number>; skip?: Set<number> } = {},
): Rendered {
  const x = shape.xfrm;
  if (!x || shape.hidden) return { svg: "", bounds: undefined };
  const m = multiply(parent, shapeMatrix(x));
  const doc = ctx.paint.doc;

  if (shape.kind === "grpSp") {
    const inner = multiply(m, childMatrix(x));
    const groupFill = fillOf(path(shape.el, "s:grpSpPr"));
    let svg = "";
    let bounds: Rect | undefined;
    for (const c of shape.children ?? []) {
      const r = renderShape(c, inner, {
        ...ctx,
        paint: { ...ctx.paint, groupFill: groupFill ?? ctx.paint.groupFill },
      });
      svg += r.svg;
      bounds = union(bounds, r.bounds);
    }
    return { svg, bounds };
  }
  if (shape.kind === "graphicFrame") {
    const svg = ctx.graphicFrame(shape, m, ctx);
    return { svg, bounds: boxBounds(m, x.w, x.h, 0) };
  }
  if (shape.kind === "contentPart") {
    ctx.paint.warn(`ink (${shape.name}) isn't drawn`);
    return { svg: "", bounds: undefined };
  }

  const spPr = path(shape.el, "s:spPr");
  const inheritedSpPr = shape.inherited.map((sp) => path(sp, "s:spPr"));
  const geomSource = [spPr, ...inheritedSpPr].find(
    (s) => path(s, "a:prstGeom") || path(s, "a:custGeom"),
  );
  const geom: Geometry = shapeGeometry(geomSource, x.w, x.h, (w) =>
    ctx.paint.warn(w),
  );
  const style = path(shape.el, "s:style");
  const box = { x: 0, y: 0, w: x.w, h: x.h };

  let svg = "";
  let strokeW = 0;
  const drawGeometry = !opts.only;
  if (drawGeometry) {
    // Fill: own spPr, then the placeholder chain, then the style reference.
    const fillRef = styleRef(path(style, "a:fillRef"), ctx.paint.colors);
    const fill =
      fillOf(spPr) ??
      inheritedSpPr.map(fillOf).find(Boolean) ??
      (fillRef ? refFill(ctx.paint.theme, fillRef.idx) : undefined);
    const fillCtx: PaintContext = fillRef?.color
      ? { ...ctx.paint, colors: { ...ctx.paint.colors, phClr: fillRef.color } }
      : ctx.paint;
    // Outline: own a:ln over the inherited ones over the style's line.
    const lnRef = styleRef(path(style, "a:lnRef"), ctx.paint.colors);
    const lnCtx: PaintContext = lnRef?.color
      ? { ...ctx.paint, colors: { ...ctx.paint.colors, phClr: lnRef.color } }
      : ctx.paint;
    const lines = [
      path(spPr, "a:ln"),
      ...inheritedSpPr.map((s) => path(s, "a:ln")),
      lnRef && lnRef.idx > 0
        ? ctx.paint.theme.lineStyles[lnRef.idx - 1]
        : undefined,
    ];
    // Pictures: p:blipFill on a pic, or a picture fill on a shape.
    const picBlip =
      shape.kind === "pic" ? path(shape.el, "s:blipFill") : undefined;
    const isPictureFill = fill?.localName === "blipFill";
    const fillsAttr = picBlip ? ` fill="none"` : fillAttrs(fill, fillCtx, box);
    const stroke =
      shape.kind === "pic" && !path(spPr, "a:ln")
        ? undefined
        : strokeAttrs(lines, lnCtx, box);
    strokeW = stroke?.width ?? 0;

    let inner = "";
    const clipNeeded = picBlip || isPictureFill;
    let clipId: string | undefined;
    if (clipNeeded) {
      const isRect =
        geom.paths.length === 1 &&
        /^M0 0L\d+ 0L\d+ \d+L0 \d+Z$/.test(
          geom.paths[0]!.d.replace(/\s+/g, " ").replace(/ ([LZ])/g, "$1"),
        );
      if (!isRect) {
        clipId = doc.id("k");
        doc.def(
          `<clipPath id="${clipId}">${geom.paths
            .filter((p) => p.fill !== "none")
            .map((p) => `<path d="${p.d}"/>`)
            .join("")}</clipPath>`,
        );
      }
      inner += pictureFill(picBlip ?? fill!, ctx.paint, box, clipId);
    }
    // Fills first, then outlines (some presets list their outline path before the fill).
    for (const p of geom.paths) {
      if (p.fill === "none" || clipNeeded) continue;
      inner += `<path d="${p.d}"${fillsAttr} stroke="none"/>`;
      const shade = {
        darken: "#000000;0.4",
        darkenLess: "#000000;0.2",
        lighten: "#ffffff;0.4",
        lightenLess: "#ffffff;0.2",
      }[p.fill as string];
      if (shade) {
        const [c, o] = shade.split(";");
        inner += `<path d="${p.d}" fill="${c}" fill-opacity="${o}" stroke="none"/>`;
      }
    }
    if (stroke && stroke.width > 0) {
      for (const p of geom.paths) {
        if (!p.stroke) continue;
        const markers =
          (stroke.head ? ` marker-start="url(#${stroke.head})"` : "") +
          (stroke.tail ? ` marker-end="url(#${stroke.tail})"` : "");
        inner += `<path d="${p.d}" fill="none"${stroke.attrs}${markers}/>`;
      }
    }
    if (inner) svg += `<g${matrixAttr(m)}>${inner}</g>`;
  }

  // Text, in the text rectangle, rotated with the shape but never mirrored by flipH.
  let text: Rendered["text"];
  if (shape.kind === "sp" && path(shape.el, "s:txBody")) {
    let cached = layoutCache.get(shape.el);
    if (!cached) {
      cached = {
        layout: layoutText({
          ctx: ctx.text,
          fonts: ctx.fonts,
          shape,
          rect: smartArtTextRect(shape, x) ?? geom.textRect,
          slideNumber: ctx.slideNumber,
        }),
      };
      layoutCache.set(shape.el, cached);
    }
    if (cached.layout) {
      const tm = multiply(
        parent,
        shapeMatrix({
          ...x,
          flipH: false,
          rot: x.rot + (x.flipV ? 180 : 0),
          flipV: false,
        }),
      );
      const body = textSvg(
        cached.layout,
        opts.only,
        opts.skip,
        (face, gid) => doc.glyph(face, gid),
        (run) => runPaint(run, ctx.paint),
      );
      if (body) svg += `<g${matrixAttr(tm)}>${body}</g>`;
      text = { layout: cached.layout, matrix: tm };
    }
  }

  let bounds = opts.only ? undefined : boxBounds(m, x.w, x.h, strokeW / 2);
  if (text) {
    for (const p of text.layout.paragraphs) {
      if (
        !p.box ||
        (opts.only && !opts.only.has(p.index)) ||
        opts.skip?.has(p.index)
      )
        continue;
      bounds = union(
        bounds,
        boxBounds(
          multiply(text.matrix, [1, 0, 0, 1, p.box.x, p.box.y]),
          p.box.w,
          p.box.h,
          0,
        ),
      );
    }
  }
  return { svg, bounds, text };
}

function runPaint(run: RunProps, paint: PaintContext): string {
  if (run.fill && run.fill.localName === "gradFill")
    return fillAttrs(run.fill, paint, { x: 0, y: 0, w: 1, h: 1 });
  const c = svgColor(run.color ?? { r: 0, g: 0, b: 0, a: 1 });
  return ` fill="${c.color}"${c.opacity < 1 ? ` fill-opacity="${c.opacity}"` : ""}`;
}

function boxBounds(m: Matrix, w: number, h: number, pad: number): Rect {
  const pts = [
    apply(m, -pad, -pad),
    apply(m, w + pad, -pad),
    apply(m, -pad, h + pad),
    apply(m, w + pad, h + pad),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return {
    x: round(x0),
    y: round(y0),
    width: round(Math.max(...xs) - x0),
    height: round(Math.max(...ys) - y0),
  };
}

export function union(
  a: Rect | undefined,
  b: Rect | undefined,
): Rect | undefined {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** SmartArt drawings give text its own rectangle (dsp:txXfrm), in the drawing's space. */
function smartArtTextRect(
  shape: ShapeNode,
  x: Xfrm,
): Geometry["textRect"] | undefined {
  const t = readXfrm(path(shape.el, "dsp:txXfrm"));
  if (!t) return undefined;
  return { l: t.x - x.x, t: t.y - x.y, r: t.x - x.x + t.w, b: t.y - x.y + t.h };
}
