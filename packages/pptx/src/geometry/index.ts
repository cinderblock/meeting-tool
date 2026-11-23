// DrawingML shape geometry: a shape's a:prstGeom or a:custGeom as SVG path
// data. The 187 presets come from ECMA-376's presetShapeDefinitions.xml
// (vendor/ecma), compiled once per process by loadPresets().
//
// The XML is imported as text with Vite's `?raw` suffix, which Bun resolves to
// the file's text too (checked with Bun 1.4 and Vite 8), so the same import
// works in Bun tests and in a Vite browser build. Import attributes
// (`with { type: "text" }`) work in Bun but fail Vite 8's build. A bundler
// without `?raw` (esbuild in wrangler, say) needs an alias for it.
/// <reference path="../raw.d.ts" />
import presetXml from "../../vendor/ecma/presetShapeDefinitions.xml?raw";
import { attr, child, children, elements, type ParseXml } from "../ooxml.ts";
import { Guides, parseGuide } from "./guides.ts";
import {
  compileShape,
  evaluate,
  type Geometry,
  type ShapeDef,
} from "./shape.ts";

export type { GeomPath, Geometry, PathFill } from "./shape.ts";

let presets: Map<string, ShapeDef> | undefined;

/**
 * Parse and compile the preset definitions; later calls do nothing. `xml`
 * defaults to the vendored presetShapeDefinitions.xml.
 */
export function loadPresets(parseXml: ParseXml, xml: string = presetXml): void {
  if (presets) return;
  const root = parseXml(xml).documentElement;
  if (root.localName !== "presetShapeDefinitons")
    throw new Error(`Not a preset definitions file: <${root.localName}>`);
  const map = new Map<string, ShapeDef>();
  for (const el of elements(root)) {
    try {
      map.set(el.localName, compileShape(el));
    } catch (e) {
      throw new Error(`Preset ${el.localName}: ${(e as Error).message}`);
    }
  }
  presets = map;
}

function loaded(): Map<string, ShapeDef> {
  if (!presets)
    throw new Error("Preset geometry not loaded: call loadPresets() first");
  return presets;
}

/** Every preset name, in the definition file's order. */
export function presetNames(): string[] {
  return [...loaded().keys()];
}

/**
 * Presets: name from prstGeom/@prst, adjust from its a:avLst (gd name →
 * numeric value of "val N"). Undefined for unknown names.
 */
export function presetGeometry(
  prst: string,
  w: number,
  h: number,
  adjust?: Record<string, number>,
): Geometry | undefined {
  const def = loaded().get(prst);
  if (!def) return undefined;
  try {
    return evaluate(def, w, h, adjust);
  } catch (e) {
    throw new Error(`Preset ${prst}: ${(e as Error).message}`);
  }
}

const custCache = new WeakMap<Element, ShapeDef>();

export function customGeometry(
  custGeom: Element,
  w: number,
  h: number,
): Geometry {
  let def = custCache.get(custGeom);
  if (!def) {
    def = compileShape(custGeom);
    custCache.set(custGeom, def);
  }
  return evaluate(def, w, h);
}

/**
 * An a:avLst's values. PowerPoint writes `val N`; other formulas are evaluated
 * against the shape's size (built-in variables only).
 */
export function adjustValues(
  avLst: Element | undefined,
  w: number,
  h: number,
): Record<string, number> {
  const env = new Guides(w, h);
  const out: Record<string, number> = {};
  for (const gd of children(avLst, "a", "gd")) {
    const name = attr(gd, "name") ?? "";
    out[name] = env.eval(parseGuide(name, attr(gd, "fmla") ?? ""));
  }
  return out;
}

/** A plain rectangle: the geometry of a shape with neither prstGeom nor custGeom. */
export function rectGeometry(w: number, h: number): Geometry {
  const W = Math.round(w);
  const H = Math.round(h);
  return {
    paths: [{ d: `M0 0L${W} 0L${W} ${H}L0 ${H}Z`, fill: "norm", stroke: true }],
    textRect: { l: 0, t: 0, r: w, b: h },
  };
}

/**
 * Dispatcher: spPr's prstGeom or custGeom; a plain rectangle when there is
 * neither. An unknown preset name throws, unless `warn` is given: then it is
 * reported there and drawn as a rectangle.
 */
export function shapeGeometry(
  spPr: Element | undefined,
  w: number,
  h: number,
  warn?: (message: string) => void,
): Geometry {
  const prst = child(spPr, "a", "prstGeom");
  if (prst) {
    const name = attr(prst, "prst") ?? "";
    const g = presetGeometry(
      name,
      w,
      h,
      adjustValues(child(prst, "a", "avLst"), w, h),
    );
    if (g) return g;
    const message = `Unknown preset geometry "${name}"`;
    if (!warn) throw new Error(message);
    warn(`${message}, drawn as a rectangle`);
    return rectGeometry(w, h);
  }
  const cust = child(spPr, "a", "custGeom");
  if (cust) return customGeometry(cust, w, h);
  return rectGeometry(w, h);
}
