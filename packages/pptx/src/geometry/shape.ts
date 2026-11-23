// A shape definition (a preset from presetShapeDefinitions.xml, or an
// a:custGeom) compiled once into plain data, and its evaluation at a size into
// SVG path data. ECMA-376 Part 1 §20.1.9 (a:avLst, a:gdLst, a:rect, a:pathLst).
import { attr, child, children, elements } from "../ooxml.ts";
import {
  ANGLE,
  type Arg,
  arg,
  type Guide,
  Guides,
  parseGuide,
} from "./guides.ts";

export type PathFill =
  | "norm"
  | "none"
  | "lighten"
  | "lightenLess"
  | "darken"
  | "darkenLess";

export interface GeomPath {
  /** SVG path data in EMU, origin at the shape's top-left, x right, y down. */
  d: string;
  /** a:path/@fill (default "norm"). */
  fill: PathFill;
  /** a:path/@stroke (default true). */
  stroke: boolean;
}

export interface Geometry {
  paths: GeomPath[];
  /** Text rectangle (a:rect), in EMU relative to the shape's top-left. Defaults to the whole shape. */
  textRect: { l: number; t: number; r: number; b: number };
}

type Cmd =
  | { c: "M" | "L"; pts: [Pt] }
  | { c: "Q"; pts: [Pt, Pt] }
  | { c: "C"; pts: [Pt, Pt, Pt] }
  | { c: "A"; wR: Arg; hR: Arg; stAng: Arg; swAng: Arg }
  | { c: "Z" };

type Pt = { x: Arg; y: Arg };

interface PathDef {
  /** The path's own coordinate space; 0 means the shape's. */
  w: number;
  h: number;
  fill: PathFill;
  stroke: boolean;
  cmds: Cmd[];
}

export interface ShapeDef {
  /** Adjust values with their defaults (a:avLst). */
  av: Guide[];
  /** Guides (a:gdLst). */
  gd: Guide[];
  rect?: { l: Arg; t: Arg; r: Arg; b: Arg };
  paths: PathDef[];
}

const FILLS = new Set<string>([
  "norm",
  "none",
  "lighten",
  "lightenLess",
  "darken",
  "darkenLess",
]);

function guides(list: Element | undefined): Guide[] {
  return children(list, "a", "gd").map((g) =>
    parseGuide(attr(g, "name") ?? "", attr(g, "fmla") ?? ""),
  );
}

function pt(el: Element | undefined, what: string): Pt {
  if (!el) throw new Error(`${what}: missing a:pt`);
  return { x: arg(attr(el, "x") ?? "0"), y: arg(attr(el, "y") ?? "0") };
}

function pts(el: Element, n: number): Pt[] {
  const list = children(el, "a", "pt");
  if (list.length < n)
    throw new Error(`a:${el.localName} needs ${n} points, has ${list.length}`);
  return list.slice(0, n).map((p) => pt(p, `a:${el.localName}`));
}

/** Compile a definition element: a preset's element, or an a:custGeom. */
export function compileShape(el: Element): ShapeDef {
  const rectEl = child(el, "a", "rect");
  const def: ShapeDef = {
    av: guides(child(el, "a", "avLst")),
    gd: guides(child(el, "a", "gdLst")),
    paths: [],
  };
  if (rectEl)
    def.rect = {
      l: arg(attr(rectEl, "l") ?? "l"),
      t: arg(attr(rectEl, "t") ?? "t"),
      r: arg(attr(rectEl, "r") ?? "r"),
      b: arg(attr(rectEl, "b") ?? "b"),
    };
  for (const p of children(child(el, "a", "pathLst"), "a", "path")) {
    const fill = attr(p, "fill") ?? "norm";
    if (!FILLS.has(fill)) throw new Error(`a:path: unknown fill "${fill}"`);
    const stroke = attr(p, "stroke");
    const cmds: Cmd[] = [];
    for (const c of elements(p)) {
      switch (c.localName) {
        case "moveTo":
          cmds.push({ c: "M", pts: [pt(child(c, "a", "pt"), "a:moveTo")] });
          break;
        case "lnTo":
          cmds.push({ c: "L", pts: [pt(child(c, "a", "pt"), "a:lnTo")] });
          break;
        case "quadBezTo":
          cmds.push({ c: "Q", pts: pts(c, 2) as [Pt, Pt] });
          break;
        case "cubicBezTo":
          cmds.push({ c: "C", pts: pts(c, 3) as [Pt, Pt, Pt] });
          break;
        case "arcTo":
          cmds.push({
            c: "A",
            wR: arg(attr(c, "wR") ?? "0"),
            hR: arg(attr(c, "hR") ?? "0"),
            stAng: arg(attr(c, "stAng") ?? "0"),
            swAng: arg(attr(c, "swAng") ?? "0"),
          });
          break;
        case "close":
          cmds.push({ c: "Z" });
          break;
        default:
          throw new Error(`a:path: unknown command a:${c.localName}`);
      }
    }
    def.paths.push({
      w: Number(attr(p, "w") ?? 0),
      h: Number(attr(p, "h") ?? 0),
      fill: fill as PathFill,
      stroke: stroke === undefined || stroke === "1" || stroke === "true",
      cmds,
    });
  }
  return def;
}

/** Whole EMU, no "-0". */
function n(v: number): string {
  if (!Number.isFinite(v)) throw new Error(`Non-finite path coordinate ${v}`);
  const r = Math.round(v);
  return r === 0 ? "0" : String(r);
}

/** SVG path data for one a:path, in shape space. */
class PathWriter {
  private d: string[] = [];
  private x = 0;
  private y = 0;
  private sx = 0;
  private sy = 0;

  /** SVG needs a moveto first; DrawingML starts at the origin. */
  private push(cmd: string) {
    if (this.d.length === 0 && cmd[0] !== "M") this.d.push("M0 0");
    this.d.push(cmd);
  }

  move(x: number, y: number) {
    this.push(`M${n(x)} ${n(y)}`);
    this.x = this.sx = x;
    this.y = this.sy = y;
  }

  line(x: number, y: number) {
    this.push(`L${n(x)} ${n(y)}`);
    this.x = x;
    this.y = y;
  }

  quad(x1: number, y1: number, x: number, y: number) {
    this.push(`Q${n(x1)} ${n(y1)} ${n(x)} ${n(y)}`);
    this.x = x;
    this.y = y;
  }

  cubic(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.push(`C${n(x1)} ${n(y1)} ${n(x2)} ${n(y2)} ${n(x)} ${n(y)}`);
    this.x = x;
    this.y = y;
  }

  /**
   * a:arcTo (§20.1.9.3): an arc of the ellipse with radii (wR, hR), starting at
   * the current point, which lies on the ellipse at angle stAng, and sweeping
   * swAng (positive is clockwise, y down). The angles are visual angles: the
   * direction from the ellipse's centre to the point, not the parametric angle
   * t of (wR cos t, hR sin t). The presets' own guides use the same conversion
   * (blockArc: `cat2 wd2 (cos hd2 stAng) (sin wd2 stAng)`), as does
   * LibreOffice (EnhancedCustomShape2d.cxx, ARCANGLETO). Radii and angles are
   * in radians and shape space here.
   */
  arc(wR: number, hR: number, st: number, sw: number) {
    if (sw === 0) return;
    // A degenerate ellipse (a radius of 0) has no visual-angle mapping; its
    // arc is a line along the other axis, or no movement at all.
    const param = (a: number) =>
      wR === 0 || hR === 0 ? a : Math.atan2(wR * Math.sin(a), hR * Math.cos(a));
    const t1 = param(st);
    // The parametric sweep: the end's parametric angle, unwrapped to the turn
    // nearest the visual sweep (the two never differ by more than half a turn).
    let dt = param(st + sw) - t1;
    dt += 2 * Math.PI * Math.round((sw - dt) / (2 * Math.PI));
    const cx = this.x - wR * Math.cos(t1);
    const cy = this.y - hR * Math.sin(t1);
    // At most a quarter turn per SVG arc: no large-arc ambiguity, and a full
    // circle (start = end) still draws.
    const steps = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
    const sweep = dt > 0 ? 1 : 0;
    for (let i = 1; i <= steps; i++) {
      const t = t1 + (dt * i) / steps;
      const x = cx + wR * Math.cos(t);
      const y = cy + hR * Math.sin(t);
      this.push(`A${n(wR)} ${n(hR)} 0 0 ${sweep} ${n(x)} ${n(y)}`);
      this.x = x;
      this.y = y;
    }
  }

  close() {
    this.push("Z");
    this.x = this.sx;
    this.y = this.sy;
  }

  toString() {
    return this.d.join("");
  }
}

/** Evaluate a compiled definition at a size, with adjust values overriding avLst. */
export function evaluate(
  def: ShapeDef,
  w: number,
  h: number,
  adjust?: Record<string, number>,
): Geometry {
  const env = new Guides(w, h);
  for (const g of def.av) {
    const v = adjust && adjustFor(def, g.name, adjust);
    if (v !== undefined) env.set(g.name, v);
    else env.eval(g);
  }
  for (const g of def.gd) env.eval(g);

  const paths: GeomPath[] = def.paths.map((p) => {
    // A path with its own w/h scales to the shape; 0 or absent means shape space.
    const kx = p.w > 0 ? w / p.w : 1;
    const ky = p.h > 0 ? h / p.h : 1;
    const X = (a: Arg) => env.get(a) * kx;
    const Y = (a: Arg) => env.get(a) * ky;
    const out = new PathWriter();
    for (const c of p.cmds) {
      switch (c.c) {
        case "M":
          out.move(X(c.pts[0].x), Y(c.pts[0].y));
          break;
        case "L":
          out.line(X(c.pts[0].x), Y(c.pts[0].y));
          break;
        case "Q":
          out.quad(X(c.pts[0].x), Y(c.pts[0].y), X(c.pts[1].x), Y(c.pts[1].y));
          break;
        case "C":
          out.cubic(
            X(c.pts[0].x),
            Y(c.pts[0].y),
            X(c.pts[1].x),
            Y(c.pts[1].y),
            X(c.pts[2].x),
            Y(c.pts[2].y),
          );
          break;
        case "A":
          // Radii scale with the path; the visual angles then apply in shape
          // space, as LibreOffice does.
          out.arc(
            X(c.wR),
            Y(c.hR),
            env.get(c.stAng) * ANGLE,
            env.get(c.swAng) * ANGLE,
          );
          break;
        case "Z":
          out.close();
          break;
      }
    }
    return { d: out.toString(), fill: p.fill, stroke: p.stroke };
  });

  const r = def.rect;
  const textRect = r
    ? { l: env.get(r.l), t: env.get(r.t), r: env.get(r.r), b: env.get(r.b) }
    : { l: 0, t: 0, r: w, b: h };
  return { paths, textRect };
}

/**
 * The override for one avLst entry. Single-adjust presets name it `adj` and
 * multi-adjust ones `adj1`…; files sometimes write the other spelling, so
 * `adj` and `adj1` stand in for each other when only one is defined.
 */
function adjustFor(
  def: ShapeDef,
  name: string,
  adjust: Record<string, number>,
): number | undefined {
  if (name in adjust) return adjust[name];
  const alias = name === "adj" ? "adj1" : name === "adj1" ? "adj" : undefined;
  if (alias && alias in adjust && !def.av.some((g) => g.name === alias))
    return adjust[alias];
  return undefined;
}
