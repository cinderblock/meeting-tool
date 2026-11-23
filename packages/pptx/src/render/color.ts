// DrawingML colours: the six colour kinds, scheme colours through the colour map, and the
// transforms (lumMod, tint, alpha, ...). The transform arithmetic follows LibreOffice's
// oox/source/drawingml/color.cxx (MPL-2.0): percentages in 1/1000 %, tint and shade in
// gamma-2.3 "CRGB" space, hue/sat/lum in its HSL model.
import { attr, elements, num } from "../ooxml.ts";

export interface Rgba {
  r: number; // 0..255
  g: number;
  b: number;
  a: number; // 0..1
}

/** Scheme colour values (dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink), as Rgba. */
export type ColorScheme = Record<string, Rgba>;

export interface ColorContext {
  scheme: ColorScheme;
  /** p:clrMap: bg1 → lt1, tx1 → dk1, ... */
  map: Record<string, string>;
  /** The colour a style reference supplies to phClr. */
  phClr?: Rgba;
}

const MAX = 100000;
const DEGREE = 60000;
const MAX_DEGREE = 360 * DEGREE;
const DEC_GAMMA = 2.3;
const INC_GAMMA = 1 / DEC_GAMMA;

const COLOR_ELEMENTS = new Set([
  "srgbClr",
  "schemeClr",
  "sysClr",
  "prstClr",
  "hslClr",
  "scrgbClr",
]);

/** The colour element directly inside a fill or colour container (a:solidFill, a:fgClr, a:gs, ...). */
export function colorChoice(parent: Element | undefined): Element | undefined {
  for (const e of elements(parent))
    if (COLOR_ELEMENTS.has(e.localName)) return e;
  return undefined;
}

export function hexRgba(hex: string, a = 1): Rgba {
  const v = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255, a };
}

/** Resolves a colour element (a:srgbClr, a:schemeClr, ...) with its transforms. */
export function readColor(
  el: Element | undefined,
  ctx: ColorContext,
): Rgba | undefined {
  if (!el) return undefined;
  let base: Rgba | undefined;
  switch (el.localName) {
    case "srgbClr":
      base = hexRgba(attr(el, "val") ?? "000000");
      break;
    case "scrgbClr": {
      // Linear RGB percentages.
      const c = (n: number | undefined) =>
        Math.round(
          Math.pow(Math.min(Math.max((n ?? 0) / MAX, 0), 1), INC_GAMMA) * 255,
        );
      base = {
        r: c(num(el, "r")),
        g: c(num(el, "g")),
        b: c(num(el, "b")),
        a: 1,
      };
      break;
    }
    case "hslClr":
      base = {
        ...hslToRgb(
          num(el, "hue") ?? 0,
          num(el, "sat") ?? 0,
          num(el, "lum") ?? 0,
        ),
        a: 1,
      };
      break;
    case "sysClr":
      base = hexRgba(
        attr(el, "lastClr") ?? SYSTEM[attr(el, "val") ?? ""] ?? "000000",
      );
      break;
    case "prstClr":
      base = hexRgba(
        PRESET[(attr(el, "val") ?? "black").toLowerCase()] ?? "000000",
      );
      break;
    case "schemeClr": {
      const name = attr(el, "val") ?? "tx1";
      if (name === "phClr")
        base = ctx.phClr ? { ...ctx.phClr } : { r: 0, g: 0, b: 0, a: 1 };
      else {
        const mapped = ctx.map[name] ?? name;
        base = ctx.scheme[mapped] ?? ctx.scheme[name];
        if (base) base = { ...base };
      }
      break;
    }
  }
  if (!base) return undefined;
  return applyTransforms(base, el);
}

type Mode = "rgb" | "crgb" | "hsl";

/** The transforms are applied in document order, switching colour model as each needs. */
function applyTransforms(c: Rgba, el: Element): Rgba {
  let alpha = Math.round(c.a * MAX);
  let mode: Mode = "rgb";
  let c1 = c.r;
  let c2 = c.g;
  let c3 = c.b;

  const toRgb = () => {
    if (mode === "crgb") {
      c1 = crgbToRgb(gamma(c1, INC_GAMMA));
      c2 = crgbToRgb(gamma(c2, INC_GAMMA));
      c3 = crgbToRgb(gamma(c3, INC_GAMMA));
    } else if (mode === "hsl") {
      const rgb = hslToRgb(c1, c2, c3);
      [c1, c2, c3] = [rgb.r, rgb.g, rgb.b];
    }
    mode = "rgb";
  };
  const toCrgb = () => {
    if (mode === "crgb") return;
    toRgb();
    c1 = gamma(rgbToCrgb(c1), DEC_GAMMA);
    c2 = gamma(rgbToCrgb(c2), DEC_GAMMA);
    c3 = gamma(rgbToCrgb(c3), DEC_GAMMA);
    mode = "crgb";
  };
  const toHsl = () => {
    if (mode === "hsl") return;
    toRgb();
    [c1, c2, c3] = rgbToHsl(c1, c2, c3);
    mode = "hsl";
  };
  const set = (v: number, n: number, max = MAX) => (n >= 0 && n <= max ? n : v);
  const mod = (v: number, n: number, max = MAX) => clamp((v * n) / MAX, 0, max);
  const off = (v: number, n: number, max = MAX) => clamp(v + n, 0, max);

  for (const t of elements(el)) {
    const v = num(t, "val") ?? 0;
    switch (t.localName) {
      case "alpha":
        alpha = set(alpha, v);
        break;
      case "alphaMod":
        alpha = mod(alpha, v);
        break;
      case "alphaOff":
        alpha = off(alpha, v);
        break;
      case "red":
        toCrgb();
        c1 = set(c1, v);
        break;
      case "redMod":
        toCrgb();
        c1 = mod(c1, v);
        break;
      case "redOff":
        toCrgb();
        c1 = off(c1, v);
        break;
      case "green":
        toCrgb();
        c2 = set(c2, v);
        break;
      case "greenMod":
        toCrgb();
        c2 = mod(c2, v);
        break;
      case "greenOff":
        toCrgb();
        c2 = off(c2, v);
        break;
      case "blue":
        toCrgb();
        c3 = set(c3, v);
        break;
      case "blueMod":
        toCrgb();
        c3 = mod(c3, v);
        break;
      case "blueOff":
        toCrgb();
        c3 = off(c3, v);
        break;
      case "hue":
        toHsl();
        c1 = set(c1, v, MAX_DEGREE);
        break;
      case "hueMod":
        toHsl();
        c1 = mod(c1, v, MAX_DEGREE);
        break;
      case "hueOff":
        toHsl();
        c1 = off(c1, v, MAX_DEGREE);
        break;
      case "sat":
        toHsl();
        c2 = set(c2, v);
        break;
      case "satMod":
        toHsl();
        c2 = mod(c2, v);
        break;
      case "satOff":
        toHsl();
        c2 = off(c2, v);
        break;
      case "lum":
      case "lumMod":
      case "lumOff":
        toHsl();
        c3 =
          t.localName === "lum"
            ? set(c3, v)
            : t.localName === "lumMod"
              ? mod(c3, v)
              : off(c3, v);
        // A colour taken to black or white stays grey if its luminance changes again.
        if (c3 === 0 || c3 === MAX) c2 = 0;
        break;
      case "shade":
        // 0% black, 100% the colour
        toCrgb();
        if (v >= 0 && v <= MAX) {
          const f = v / MAX;
          c1 = Math.trunc(c1 * f);
          c2 = Math.trunc(c2 * f);
          c3 = Math.trunc(c3 * f);
        }
        break;
      case "tint":
        // 0% white, 100% the colour
        toCrgb();
        if (v >= 0 && v <= MAX) {
          const f = v / MAX;
          c1 = Math.trunc(MAX - (MAX - c1) * f);
          c2 = Math.trunc(MAX - (MAX - c2) * f);
          c3 = Math.trunc(MAX - (MAX - c3) * f);
        }
        break;
      case "gray":
        toRgb();
        c1 = c2 = c3 = Math.trunc((c1 * 22 + c2 * 72 + c3 * 6) / 100);
        break;
      case "comp":
        toHsl();
        c1 = (c1 + 180 * DEGREE) % MAX_DEGREE;
        break;
      case "inv":
        toCrgb();
        c1 = MAX - c1;
        c2 = MAX - c2;
        c3 = MAX - c3;
        break;
      case "gamma":
        toCrgb();
        c1 = gamma(c1, INC_GAMMA);
        c2 = gamma(c2, INC_GAMMA);
        c3 = gamma(c3, INC_GAMMA);
        break;
      case "invGamma":
        toCrgb();
        c1 = gamma(c1, DEC_GAMMA);
        c2 = gamma(c2, DEC_GAMMA);
        c3 = gamma(c3, DEC_GAMMA);
        break;
    }
  }
  toRgb();
  return { r: c1, g: c2, b: c3, a: alpha / MAX };
}

function clamp(v: number, lo: number, hi: number) {
  return Math.trunc(Math.min(Math.max(v, lo), hi));
}
const rgbToCrgb = (v: number) => Math.trunc((v * MAX) / 255);
const crgbToRgb = (v: number) => Math.trunc((v * 255) / MAX);
const gamma = (v: number, g: number) =>
  Math.trunc(Math.pow(v / MAX, g) * MAX + 0.5);

/** LibreOffice's HSL model (Color::toRgb): hue in 60000ths of a degree, sat/lum in 1/1000 %. */
function hslToRgb(
  hue: number,
  sat: number,
  lum: number,
): { r: number; g: number; b: number } {
  let fr: number;
  let fg: number;
  let fb: number;
  if (sat === 0 || lum === MAX) {
    fr = fg = fb = lum / MAX;
  } else if (lum > 0) {
    const h = (hue / MAX_DEGREE) * 6;
    [fr, fg, fb] = [0, 0, 0];
    if (h <= 1) [fr, fg] = [1, h];
    else if (h <= 2) [fr, fg] = [2 - h, 1];
    else if (h <= 3) [fg, fb] = [1, h - 2];
    else if (h <= 4) [fg, fb] = [4 - h, 1];
    else if (h <= 5) [fr, fb] = [h - 4, 1];
    else [fr, fb] = [1, 6 - h];
    const s = sat / MAX;
    fr = (fr - 0.5) * s + 0.5;
    fg = (fg - 0.5) * s + 0.5;
    fb = (fb - 0.5) * s + 0.5;
    const l = (2 * lum) / MAX - 1;
    if (l < 0) {
      const shade = l + 1;
      fr *= shade;
      fg *= shade;
      fb *= shade;
    } else if (l > 0) {
      const tint = 1 - l;
      fr = 1 - (1 - fr) * tint;
      fg = 1 - (1 - fg) * tint;
      fb = 1 - (1 - fb) * tint;
    }
  } else {
    fr = fg = fb = 0;
  }
  return {
    r: Math.trunc(fr * 255 + 0.5),
    g: Math.trunc(fg * 255 + 0.5),
    b: Math.trunc(fb * 255 + 0.5),
  };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const fr = r / 255;
  const fg = g / 255;
  const fb = b / 255;
  const min = Math.min(fr, fg, fb);
  const max = Math.max(fr, fg, fb);
  const d = max - min;
  let hue = 0;
  if (d === 0) hue = 0;
  else if (max === fr)
    hue = Math.trunc((((fg - fb) / d) * 60 + 360) * DEGREE + 0.5) % MAX_DEGREE;
  else if (max === fg)
    hue = Math.trunc((((fb - fr) / d) * 60 + 120) * DEGREE + 0.5);
  else hue = Math.trunc((((fr - fg) / d) * 60 + 240) * DEGREE + 0.5);
  const lum = Math.trunc(((min + max) / 2) * MAX + 0.5);
  let sat = 0;
  if (lum === 0 || lum === MAX) sat = 0;
  else if (lum <= 50 * 1000) sat = Math.trunc((d / (min + max)) * MAX + 0.5);
  else sat = Math.trunc((d / (2 - max - min)) * MAX + 0.5);
  return [hue, sat, lum];
}

/** For SVG: a colour attribute value and its opacity. */
export function svgColor(c: Rgba | undefined): {
  color: string;
  opacity: number;
} {
  if (!c) return { color: "none", opacity: 1 };
  const hex = (v: number) => v.toString(16).padStart(2, "0");
  return {
    color: `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`,
    opacity: Math.round(c.a * 1000) / 1000,
  };
}

/** Windows system colours, used when a sysClr carries no lastClr. */
const SYSTEM: Record<string, string> = {
  windowText: "000000",
  window: "FFFFFF",
  btnFace: "F0F0F0",
  btnText: "000000",
  highlight: "0078D7",
  highlightText: "FFFFFF",
  grayText: "6D6D6D",
  menu: "F0F0F0",
  menuText: "000000",
  infoBk: "FFFFE1",
  infoText: "000000",
  btnShadow: "A0A0A0",
  btnHighlight: "FFFFFF",
  "3dDkShadow": "696969",
  "3dLight": "E3E3E3",
  activeCaption: "99B4D1",
  captionText: "000000",
  windowFrame: "646464",
};

/** ST_PresetColorVal, lower-cased: the CSS colour names plus DrawingML's dk/lt/med forms. */
const PRESET: Record<string, string> = (() => {
  const css: Record<string, string> = {
    aliceblue: "F0F8FF",
    antiquewhite: "FAEBD7",
    aqua: "00FFFF",
    aquamarine: "7FFFD4",
    azure: "F0FFFF",
    beige: "F5F5DC",
    bisque: "FFE4C4",
    black: "000000",
    blanchedalmond: "FFEBCD",
    blue: "0000FF",
    blueviolet: "8A2BE2",
    brown: "A52A2A",
    burlywood: "DEB887",
    cadetblue: "5F9EA0",
    chartreuse: "7FFF00",
    chocolate: "D2691E",
    coral: "FF7F50",
    cornflowerblue: "6495ED",
    cornsilk: "FFF8DC",
    crimson: "DC143C",
    cyan: "00FFFF",
    darkblue: "00008B",
    darkcyan: "008B8B",
    darkgoldenrod: "B8860B",
    darkgray: "A9A9A9",
    darkgrey: "A9A9A9",
    darkgreen: "006400",
    darkkhaki: "BDB76B",
    darkmagenta: "8B008B",
    darkolivegreen: "556B2F",
    darkorange: "FF8C00",
    darkorchid: "9932CC",
    darkred: "8B0000",
    darksalmon: "E9967A",
    darkseagreen: "8FBC8F",
    darkslateblue: "483D8B",
    darkslategray: "2F4F4F",
    darkslategrey: "2F4F4F",
    darkturquoise: "00CED1",
    darkviolet: "9400D3",
    deeppink: "FF1493",
    deepskyblue: "00BFFF",
    dimgray: "696969",
    dimgrey: "696969",
    dodgerblue: "1E90FF",
    firebrick: "B22222",
    floralwhite: "FFFAF0",
    forestgreen: "228B22",
    fuchsia: "FF00FF",
    gainsboro: "DCDCDC",
    ghostwhite: "F8F8FF",
    gold: "FFD700",
    goldenrod: "DAA520",
    gray: "808080",
    grey: "808080",
    green: "008000",
    greenyellow: "ADFF2F",
    honeydew: "F0FFF0",
    hotpink: "FF69B4",
    indianred: "CD5C5C",
    indigo: "4B0082",
    ivory: "FFFFF0",
    khaki: "F0E68C",
    lavender: "E6E6FA",
    lavenderblush: "FFF0F5",
    lawngreen: "7CFC00",
    lemonchiffon: "FFFACD",
    lightblue: "ADD8E6",
    lightcoral: "F08080",
    lightcyan: "E0FFFF",
    lightgoldenrodyellow: "FAFAD2",
    lightgray: "D3D3D3",
    lightgrey: "D3D3D3",
    lightgreen: "90EE90",
    lightpink: "FFB6C1",
    lightsalmon: "FFA07A",
    lightseagreen: "20B2AA",
    lightskyblue: "87CEFA",
    lightslategray: "778899",
    lightslategrey: "778899",
    lightsteelblue: "B0C4DE",
    lightyellow: "FFFFE0",
    lime: "00FF00",
    limegreen: "32CD32",
    linen: "FAF0E6",
    magenta: "FF00FF",
    maroon: "800000",
    mediumaquamarine: "66CDAA",
    mediumblue: "0000CD",
    mediumorchid: "BA55D3",
    mediumpurple: "9370DB",
    mediumseagreen: "3CB371",
    mediumslateblue: "7B68EE",
    mediumspringgreen: "00FA9A",
    mediumturquoise: "48D1CC",
    mediumvioletred: "C71585",
    midnightblue: "191970",
    mintcream: "F5FFFA",
    mistyrose: "FFE4E1",
    moccasin: "FFE4B5",
    navajowhite: "FFDEAD",
    navy: "000080",
    oldlace: "FDF5E6",
    olive: "808000",
    olivedrab: "6B8E23",
    orange: "FFA500",
    orangered: "FF4500",
    orchid: "DA70D6",
    palegoldenrod: "EEE8AA",
    palegreen: "98FB98",
    paleturquoise: "AFEEEE",
    palevioletred: "DB7093",
    papayawhip: "FFEFD5",
    peachpuff: "FFDAB9",
    peru: "CD853F",
    pink: "FFC0CB",
    plum: "DDA0DD",
    powderblue: "B0E0E6",
    purple: "800080",
    red: "FF0000",
    rosybrown: "BC8F8F",
    royalblue: "4169E1",
    saddlebrown: "8B4513",
    salmon: "FA8072",
    sandybrown: "F4A460",
    seagreen: "2E8B57",
    seashell: "FFF5EE",
    sienna: "A0522D",
    silver: "C0C0C0",
    skyblue: "87CEEB",
    slateblue: "6A5ACD",
    slategray: "708090",
    slategrey: "708090",
    snow: "FFFAFA",
    springgreen: "00FF7F",
    steelblue: "4682B4",
    tan: "D2B48C",
    teal: "008080",
    thistle: "D8BFD8",
    tomato: "FF6347",
    turquoise: "40E0D0",
    violet: "EE82EE",
    wheat: "F5DEB3",
    white: "FFFFFF",
    whitesmoke: "F5F5F5",
    yellow: "FFFF00",
    yellowgreen: "9ACD32",
  };
  const out: Record<string, string> = { ...css };
  // dkBlue → darkblue, ltGray → lightgray, medPurple → mediumpurple
  for (const [k, v] of Object.entries(css)) {
    if (k.startsWith("dark")) out[`dk${k.slice(4)}`] = v;
    if (k.startsWith("light")) out[`lt${k.slice(5)}`] = v;
    if (k.startsWith("medium")) out[`med${k.slice(6)}`] = v;
  }
  return out;
})();
