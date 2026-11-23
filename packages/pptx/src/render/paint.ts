// Fills and outlines → SVG paint. A shape's own spPr wins over its style reference
// (p:style fillRef/lnRef, which index the theme's format scheme with phClr set to the
// reference's colour), and a placeholder inherits the layout's and master's spPr.
import { attr, bool, elements, num, path, rid } from "../ooxml.ts";
import {
  colorChoice,
  readColor,
  svgColor,
  type ColorContext,
  type Rgba,
} from "./color.ts";
import type { SvgDoc } from "./svg.ts";
import type { ImageSize } from "./image.ts";
import type { Theme } from "./theme.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PaintContext {
  theme: Theme;
  colors: ColorContext;
  doc: SvgDoc;
  /** Adds a part (picture) to the deck's media and returns its path there. */
  media(part: string): string | undefined;
  /** A picture part's pixel size and resolution. */
  imageSize(part: string): ImageSize | undefined;
  /** The part the shape's relationships belong to (for r:embed). */
  part: string;
  rel(id: string | undefined): string | undefined;
  /** Fill of the enclosing group, for a:grpFill. */
  groupFill?: Element;
  warn(message: string): void;
}

const FILL_KINDS = new Set([
  "noFill",
  "solidFill",
  "gradFill",
  "blipFill",
  "pattFill",
  "grpFill",
]);

/** The fill element of a spPr-like container (spPr, bgPr, tcPr, rPr). */
export function fillOf(container: Element | undefined): Element | undefined {
  for (const e of elements(container))
    if (FILL_KINDS.has(e.localName)) return e;
  return undefined;
}

/** A style reference (fillRef, lnRef, ...): its index and the colour it supplies to phClr. */
export function styleRef(
  ref: Element | undefined,
  colors: ColorContext,
): { idx: number; color?: Rgba } | undefined {
  if (!ref) return undefined;
  return {
    idx: num(ref, "idx") ?? 0,
    color: readColor(colorChoice(ref), colors),
  };
}

/** The fill a style reference stands for (fillRef idx 1..999 fill styles, 1001.. bg fills). */
export function refFill(theme: Theme, idx: number): Element | undefined {
  if (idx === 0) return undefined;
  if (idx >= 1001) return theme.bgFillStyles[idx - 1001];
  return theme.fillStyles[idx - 1];
}

/**
 * SVG attributes painting `fill` over `box` (the shape's own coordinates, EMU):
 * `fill="…" fill-opacity="…"`, with gradients and patterns added to the document's defs.
 * Pictures are drawn separately (see pictureFill), so this returns none for blipFill.
 */
export function fillAttrs(
  fill: Element | undefined,
  ctx: PaintContext,
  box: Box,
  prefix = "fill",
): string {
  if (!fill) return ` ${prefix}="none"`;
  switch (fill.localName) {
    case "noFill":
      return ` ${prefix}="none"`;
    case "solidFill": {
      const c = svgColor(readColor(colorChoice(fill), ctx.colors));
      return ` ${prefix}="${c.color}"${c.opacity < 1 ? ` ${prefix}-opacity="${c.opacity}"` : ""}`;
    }
    case "gradFill":
      return ` ${prefix}="url(#${gradient(fill, ctx, box)})"`;
    case "pattFill":
      return ` ${prefix}="url(#${pattern(fill, ctx)})"`;
    case "grpFill":
      return ctx.groupFill
        ? fillAttrs(
            ctx.groupFill,
            { ...ctx, groupFill: undefined },
            box,
            prefix,
          )
        : ` ${prefix}="none"`;
    case "blipFill":
      return ` ${prefix}="none"`;
  }
  return ` ${prefix}="none"`;
}

function gradient(g: Element, ctx: PaintContext, box: Box): string {
  const stops = [...elements(path(g, "a:gsLst"))]
    .map((gs) => ({
      pos: (num(gs, "pos") ?? 0) / 100000,
      color: svgColor(readColor(colorChoice(gs), ctx.colors)),
    }))
    .sort((a, b) => a.pos - b.pos);
  const stopXml = linearLightStops(stops)
    .map(
      (s) =>
        `<stop offset="${round(s.pos, 4)}" stop-color="${s.color.color}"${s.color.opacity < 1 ? ` stop-opacity="${s.color.opacity}"` : ""}/>`,
    )
    .join("");
  const id = ctx.doc.id("g");
  const lin = path(g, "a:lin");
  const pathEl = path(g, "a:path");
  if (pathEl) {
    // Path gradients run from the fill-to rectangle's centre (pos 0) out to the edge.
    const r = path(pathEl, "a:fillToRect");
    const l = (num(r, "l") ?? 0) / 100000;
    const t = (num(r, "t") ?? 0) / 100000;
    const rr = (num(r, "r") ?? 0) / 100000;
    const b = (num(r, "b") ?? 0) / 100000;
    const cx = (1 + l - rr) / 2;
    const cy = (1 + t - b) / 2;
    const radius = Math.max(
      Math.hypot(cx, cy),
      Math.hypot(1 - cx, cy),
      Math.hypot(cx, 1 - cy),
      Math.hypot(1 - cx, 1 - cy),
    );
    if (attr(pathEl, "path") !== "circle") {
      // rect (and shape, approximated as rect): rectangular rings from the fill-to
      // rectangle out to the edges, which SVG has no gradient for. Four trapezoids, each
      // with its own linear ramp, in a pattern the shape is filled with.
      const ir = 1 - rr;
      const ib = 1 - b;
      const ramps: [string, number, number, number, number][] = [
        // polygon, then the ramp's start (pos 0, inner edge) and end (pos 1, outer edge)
        [`0,0 1,0 ${ir},${t} ${l},${t}`, 0, t, 0, 0],
        [`${l},${ib} ${ir},${ib} 1,1 0,1`, 0, ib, 0, 1],
        [`0,0 ${l},${t} ${l},${ib} 0,1`, l, 0, 0, 0],
        [`${ir},${t} 1,0 1,1 ${ir},${ib}`, ir, 0, 1, 0],
      ];
      let body = `<rect x="${l}" y="${t}" width="${Math.max(ir - l, 0)}" height="${Math.max(ib - t, 0)}" fill="${stops[0]?.color.color ?? "none"}"/>`;
      ramps.forEach(([poly, x1, y1, x2, y2], i) => {
        const vertical = i < 2;
        const from = vertical ? y1 : x1;
        const to = vertical ? y2 : x2;
        if (Math.abs(from - to) < 1e-6) return;
        const gid = ctx.doc.id("g");
        ctx.doc.def(
          `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${vertical ? 0 : from}" y1="${vertical ? from : 0}" x2="${vertical ? 0 : to}" y2="${vertical ? to : 0}">${stopXml}</linearGradient>`,
        );
        body += `<polygon points="${poly}" fill="url(#${gid})"/>`;
      });
      ctx.doc.def(
        `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"><g transform="scale(${box.w} ${box.h})">${body}</g></pattern>`,
      );
      return id;
    }
    // circle: an ellipse fitted to the shape.
    ctx.doc.def(
      `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${round(cx, 4)}" cy="${round(cy, 4)}" r="${round(radius, 4)}" gradientTransform="translate(${box.x} ${box.y}) scale(${box.w} ${box.h})">${stopXml}</radialGradient>`,
    );
    return id;
  }
  // Linear: angle clockwise from the x axis. A scaled gradient is defined on the unit
  // square and stretched with the shape, which is exactly SVG's objectBoundingBox units.
  const ang = ((num(lin, "ang") ?? 0) / 60000) * (Math.PI / 180);
  const scaled = bool(lin, "scaled") ?? false;
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  if (scaled) {
    // Measured from PowerPoint's renders (fills.pptx slide 7): the ramp runs a length of 1
    // through the centre of the unit square, so at 45° the corners hold the end colours.
    const half = 0.5;
    ctx.doc.def(
      `<linearGradient id="${id}" x1="${round(0.5 - dx * half, 4)}" y1="${round(0.5 - dy * half, 4)}" x2="${round(0.5 + dx * half, 4)}" y2="${round(0.5 + dy * half, 4)}">${stopXml}</linearGradient>`,
    );
    return id;
  }
  const half = (Math.abs(dx) * box.w + Math.abs(dy) * box.h) / 2;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  ctx.doc.def(
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(cx - dx * half)}" y1="${round(cy - dy * half)}" x2="${round(cx + dx * half)}" y2="${round(cy + dy * half)}">${stopXml}</linearGradient>`,
  );
  return id;
}

/**
 * Pattern fills: PowerPoint draws 8×8-pixel bitmaps. These are approximations by kind
 * (density, line direction); exact bitmaps are a known gap.
 */
function pattern(p: Element, ctx: PaintContext): string {
  const fg = svgColor(
    readColor(colorChoice(path(p, "a:fgClr")), ctx.colors) ?? {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
    },
  );
  const bg = svgColor(
    readColor(colorChoice(path(p, "a:bgClr")), ctx.colors) ?? {
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    },
  );
  const prst = attr(p, "prst") ?? "pct50";
  const id = ctx.doc.id("p");
  const cell = 8 * 9525; // 8 px at 96 dpi
  const u = cell / 8;
  const line = (d: string, w = u) =>
    `<path d="${d}" stroke="${fg.color}" stroke-opacity="${fg.opacity}" stroke-width="${w}" fill="none"/>`;
  let body = "";
  const pct = /^pct(\d+)$/.exec(prst);
  if (pct) {
    const density = Number(pct[1]) / 100;
    body = `<rect width="${cell}" height="${cell}" fill="${fg.color}" fill-opacity="${round(density * fg.opacity, 3)}"/>`;
  } else if (/Horz$|^horz$/i.test(prst))
    body = line(`M0 ${u / 2}H${cell}`, /^dk/.test(prst) ? u * 2 : u);
  else if (/Vert$|^vert$/i.test(prst))
    body = line(`M${u / 2} 0V${cell}`, /^dk/.test(prst) ? u * 2 : u);
  else if (/DnDiag$/i.test(prst))
    body = line(`M0 0L${cell} ${cell}`, /^dk|^wd/.test(prst) ? u * 2 : u);
  else if (/UpDiag$/i.test(prst))
    body = line(`M0 ${cell}L${cell} 0`, /^dk|^wd/.test(prst) ? u * 2 : u);
  else if (/cross|grid/i.test(prst))
    body = /diag/i.test(prst)
      ? line(`M0 0L${cell} ${cell}M0 ${cell}L${cell} 0`)
      : line(`M0 ${u / 2}H${cell}M${u / 2} 0V${cell}`);
  else
    body = `<rect width="${cell}" height="${cell}" fill="${fg.color}" fill-opacity="${round(0.5 * fg.opacity, 3)}"/>`;
  ctx.doc.def(
    `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${cell}" height="${cell}"><rect width="${cell}" height="${cell}" fill="${bg.color}" fill-opacity="${bg.opacity}"/>${body}</pattern>`,
  );
  return id;
}

/**
 * A picture fill clipped to `clipId`'s geometry: stretched (with fillRect insets) or tiled,
 * cropped by srcRect, faded by alphaModFix.
 */
export function pictureFill(
  blip: Element,
  ctx: PaintContext,
  box: Box,
  clipId: string | undefined,
): string {
  const blipEl = path(blip, "a:blip");
  const svgBlip =
    blipEl &&
    [...elements(path(blipEl, "a:extLst"))]
      .flatMap((ext) => [...elements(ext)])
      .find((e) => e.localName === "svgBlip");
  const embed =
    rid(svgBlip, "embed") ?? rid(blipEl, "embed") ?? rid(blipEl, "link");
  const part = ctx.rel(embed);
  const href = part ? ctx.media(part) : undefined;
  if (!href) {
    ctx.warn(
      `picture ${embed ?? "(no reference)"} is missing or in an unsupported format`,
    );
    return "";
  }
  const alpha = num(path(blipEl, "a:alphaModFix"), "amt");
  const opacity =
    alpha === undefined ? "" : ` opacity="${round(alpha / 100000, 3)}"`;
  const clip = clipId ? ` clip-path="url(#${clipId})"` : "";
  const src = path(blip, "a:srcRect");
  const sl = (num(src, "l") ?? 0) / 100000;
  const st = (num(src, "t") ?? 0) / 100000;
  const sr = (num(src, "r") ?? 0) / 100000;
  const sb = (num(src, "b") ?? 0) / 100000;
  const tile = path(blip, "a:tile");
  if (tile) {
    const id = ctx.doc.id("t");
    const sx = (num(tile, "sx") ?? 100000) / 100000;
    const sy = (num(tile, "sy") ?? 100000) / 100000;
    // A tile is the picture at its own resolution, scaled by sx/sy.
    const size = part ? ctx.imageSize(part) : undefined;
    const tw = size ? (size.width / size.dpiX) * 914400 * sx : 914400 * sx;
    const th = size ? (size.height / size.dpiY) * 914400 * sy : 914400 * sy;
    ctx.doc.def(
      `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${box.x + (num(tile, "tx") ?? 0)}" y="${box.y + (num(tile, "ty") ?? 0)}" width="${tw}" height="${th}"><image href="${href}" width="${tw}" height="${th}" preserveAspectRatio="none"/></pattern>`,
    );
    return `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="url(#${id})"${clip}${opacity}/>`;
  }
  // stretch: the picture fills fillRect (insets from the box), after cropping srcRect.
  const fr = path(blip, "a:stretch", "a:fillRect");
  const fl = (num(fr, "l") ?? 0) / 100000;
  const ft = (num(fr, "t") ?? 0) / 100000;
  const frr = (num(fr, "r") ?? 0) / 100000;
  const fb = (num(fr, "b") ?? 0) / 100000;
  const dx = box.x + fl * box.w;
  const dy = box.y + ft * box.h;
  const dw = box.w * (1 - fl - frr);
  const dh = box.h * (1 - ft - fb);
  // The visible fraction (1 - sl - sr) of the image spans dw, so the whole image is wider.
  const iw = dw / (1 - sl - sr || 1);
  const ih = dh / (1 - st - sb || 1);
  const ix = dx - sl * iw;
  const iy = dy - st * ih;
  const cropId = ctx.doc.id("c");
  ctx.doc.def(
    `<clipPath id="${cropId}"><rect x="${round(dx)}" y="${round(dy)}" width="${round(dw)}" height="${round(dh)}"/></clipPath>`,
  );
  return `<g${clip}${opacity}><image href="${href}" x="${round(ix)}" y="${round(iy)}" width="${round(iw)}" height="${round(ih)}" preserveAspectRatio="none" clip-path="url(#${cropId})"/></g>`;
}

export interface Stroke {
  attrs: string;
  width: number;
  /** Arrowheads, as marker ids. */
  head?: string;
  tail?: string;
}

const DASHES: Record<string, number[]> = {
  solid: [],
  dot: [1, 3],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

/**
 * The outline: the style's line (lnRef) overlaid with the shape's own a:ln, attribute by
 * attribute, as PowerPoint and LibreOffice merge them.
 */
export function strokeAttrs(
  lines: (Element | undefined)[],
  ctx: PaintContext,
  box: Box,
): Stroke {
  // lines: nearest first (shape's a:ln, then inherited, then the style's).
  const pick = <T>(f: (ln: Element) => T | undefined): T | undefined => {
    for (const ln of lines) {
      if (!ln) continue;
      const v = f(ln);
      if (v !== undefined) return v;
    }
    return undefined;
  };
  const fill = pick((ln) => fillOf(ln));
  const width = pick((ln) => num(ln, "w")) ?? 9525;
  if (!fill || fill.localName === "noFill")
    return { attrs: ` stroke="none"`, width: 0 };
  let attrs = fillAttrs(fill, ctx, box, "stroke");
  attrs += ` stroke-width="${width}"`;
  const cap = pick((ln) => attr(ln, "cap"));
  attrs += ` stroke-linecap="${cap === "rnd" ? "round" : cap === "sq" ? "square" : "butt"}"`;
  const join = pick((ln) =>
    path(ln, "a:round")
      ? "round"
      : path(ln, "a:bevel")
        ? "bevel"
        : path(ln, "a:miter")
          ? "miter"
          : undefined,
  );
  attrs += ` stroke-linejoin="${join ?? "round"}"`;
  const custDash = pick((ln) => path(ln, "a:custDash"));
  const prstDash = pick((ln) => attr(path(ln, "a:prstDash"), "val"));
  let dashes: number[] = [];
  if (custDash)
    dashes = [...elements(custDash)].flatMap((ds) => [
      (num(ds, "d") ?? 0) / 100000,
      (num(ds, "sp") ?? 0) / 100000,
    ]);
  else if (prstDash) dashes = DASHES[prstDash] ?? [];
  if (dashes.length) {
    // Dash and gap lengths are multiples of the line's width.
    attrs += ` stroke-dasharray="${dashes.map((d) => round(d * width)).join(" ")}"`;
  }
  const head = pick((ln) => path(ln, "a:headEnd"));
  const tail = pick((ln) => path(ln, "a:tailEnd"));
  const color =
    fill.localName === "solidFill"
      ? svgColor(readColor(colorChoice(fill), ctx.colors))
      : { color: "#000", opacity: 1 };
  return {
    attrs,
    width,
    head: marker(head, width, color, ctx, true),
    tail: marker(tail, width, color, ctx, false),
  };
}

const SIZES: Record<string, number> = { sm: 2, med: 3, lg: 5 };

/** Arrowheads as SVG markers, sized by the line width as PowerPoint sizes them (w/len sm·med·lg). */
function marker(
  end: Element | undefined,
  width: number,
  color: { color: string; opacity: number },
  ctx: PaintContext,
  start: boolean,
): string | undefined {
  const type = attr(end, "type");
  if (!type || type === "none") return undefined;
  const w = SIZES[attr(end, "w") ?? "med"]!;
  const l = SIZES[attr(end, "len") ?? "med"]!;
  const id = ctx.doc.id("m");
  // In marker units of the stroke width: the head is l long and w wide.
  let shape: string;
  switch (type) {
    case "oval":
      shape = `<ellipse cx="0" cy="0" rx="${l / 2}" ry="${w / 2}"/>`;
      break;
    case "diamond":
      shape = `<path d="M${-l / 2} 0L0 ${-w / 2}L${l / 2} 0L0 ${w / 2}Z"/>`;
      break;
    case "stealth":
      shape = `<path d="M${l / 2} 0L${-l / 2} ${-w / 2}L${-l / 6} 0L${-l / 2} ${w / 2}Z"/>`;
      break;
    case "arrow":
      shape = `<path d="M${-l / 2} ${-w / 2}L${l / 2} 0L${-l / 2} ${w / 2}" fill="none" stroke="${color.color}" stroke-width="1" stroke-linejoin="miter"/>`;
      break;
    default: // triangle
      shape = `<path d="M${l / 2} 0L${-l / 2} ${-w / 2}L${-l / 2} ${w / 2}Z"/>`;
  }
  ctx.doc.def(
    `<marker id="${id}" markerUnits="strokeWidth" viewBox="${-l} ${-w} ${2 * l} ${2 * w}" markerWidth="${2 * l}" markerHeight="${2 * w}" refX="${type === "triangle" || type === "arrow" || type === "stealth" ? l / 2 - 0.5 : 0}" refY="0" orient="${start ? "auto-start-reverse" : "auto"}" overflow="visible"><g fill="${color.color}" fill-opacity="${color.opacity}">${shape}</g></marker>`,
  );
  void width;
  return id;
}

export function round(v: number, places = 0): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

/**
 * PowerPoint blends gradient colours in linear light (gamma 2.2), so the midpoint of a
 * light-to-dark gradient is lighter than an sRGB blend; measured from its renders. SVG in
 * Chrome blends in sRGB (color-interpolation isn't honoured), so the blend is spelled out
 * with intermediate stops.
 */
function linearLightStops(
  stops: { pos: number; color: { color: string; opacity: number } }[],
): { pos: number; color: { color: string; opacity: number } }[] {
  const out: typeof stops = [];
  const lin = (hex: string) =>
    [1, 3, 5].map((i) =>
      Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2),
    );
  const hex = (v: number) =>
    Math.round(Math.pow(Math.min(Math.max(v, 0), 1), 1 / 2.2) * 255)
      .toString(16)
      .padStart(2, "0");
  for (let i = 0; i < stops.length; i++) {
    const a = stops[i]!;
    out.push(a);
    const b = stops[i + 1];
    if (!b || a.color.color === "none" || b.color.color === "none") continue;
    const la = lin(a.color.color);
    const lb = lin(b.color.color);
    const N = 8;
    for (let k = 1; k < N; k++) {
      const t = k / N;
      const c = la.map((v, j) => v * (1 - t) + lb[j]! * t);
      out.push({
        pos: a.pos + (b.pos - a.pos) * t,
        color: {
          color: `#${c.map(hex).join("")}`,
          opacity: a.color.opacity * (1 - t) + b.color.opacity * t,
        },
      });
    }
  }
  return out;
}
