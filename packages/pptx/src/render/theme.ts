// The theme (colour scheme, fonts, format scheme) and the colour map that ties a slide's
// tx1/bg1/... to it, with the layout's and slide's overrides.
import { attr, elements, path } from "../ooxml.ts";
import type { Slide } from "../slides.ts";
import {
  colorChoice,
  readColor,
  type ColorContext,
  type ColorScheme,
} from "./color.ts";

export interface ThemeFonts {
  latin: string;
  ea: string;
  cs: string;
}

export interface Theme {
  colors: ColorScheme;
  major: ThemeFonts;
  minor: ThemeFonts;
  /** a:fmtScheme lists, in order; style references index them from 1. */
  fillStyles: Element[];
  lineStyles: Element[];
  effectStyles: Element[];
  bgFillStyles: Element[];
}

const cache = new WeakMap<Element, Theme>();

export function readTheme(root: Element): Theme {
  const cached = cache.get(root);
  if (cached) return cached;
  const elems = path(root, "a:themeElements");
  const colors: ColorScheme = {};
  for (const e of elements(path(elems, "a:clrScheme"))) {
    const c = readColor(colorChoice(e), { scheme: {}, map: {} });
    if (c) colors[e.localName] = c;
  }
  const fonts = (which: string): ThemeFonts => {
    const f = path(elems, "a:fontScheme", `a:${which}`);
    return {
      latin: attr(path(f, "a:latin"), "typeface") ?? "Calibri",
      ea: attr(path(f, "a:ea"), "typeface") ?? "",
      cs: attr(path(f, "a:cs"), "typeface") ?? "",
    };
  };
  const fmt = path(elems, "a:fmtScheme");
  const list = (name: string) => [...elements(path(fmt, `a:${name}`))];
  const theme: Theme = {
    colors,
    major: fonts("majorFont"),
    minor: fonts("minorFont"),
    fillStyles: list("fillStyleLst"),
    lineStyles: list("lnStyleLst"),
    effectStyles: list("effectStyleLst"),
    bgFillStyles: list("bgFillStyleLst"),
  };
  cache.set(root, theme);
  return theme;
}

const DEFAULT_MAP: Record<string, string> = {
  bg1: "lt1",
  tx1: "dk1",
  bg2: "lt2",
  tx2: "dk2",
  accent1: "accent1",
  accent2: "accent2",
  accent3: "accent3",
  accent4: "accent4",
  accent5: "accent5",
  accent6: "accent6",
  hlink: "hlink",
  folHlink: "folHlink",
};

function mapFrom(el: Element | undefined): Record<string, string> | undefined {
  if (!el) return undefined;
  const out: Record<string, string> = {};
  for (const k of Object.keys(DEFAULT_MAP))
    out[k] = attr(el, k) ?? DEFAULT_MAP[k]!;
  return out;
}

/** The colour map in force on a slide: the master's, unless the layout or slide overrides it. */
export function colorMap(slide: Slide): Record<string, string> {
  let map = mapFrom(path(slide.layout.master.root, "p:clrMap")) ?? DEFAULT_MAP;
  for (const root of [slide.layout.root, slide.root]) {
    const over = path(root, "p:clrMapOvr", "a:overrideClrMapping");
    if (over) map = mapFrom(over)!;
  }
  return map;
}

export interface SlideContext {
  theme: Theme;
  colors: ColorContext;
}

export function slideContext(slide: Slide): SlideContext {
  const theme = readTheme(slide.layout.master.theme.root);
  return { theme, colors: { scheme: theme.colors, map: colorMap(slide) } };
}

/** Resolves "+mj-lt", "+mn-ea", ... theme font references; other names pass through. */
export function themeFont(
  theme: Theme,
  typeface: string | undefined,
): string | undefined {
  if (!typeface) return undefined;
  const m = /^\+(mj|mn)-(lt|ea|cs)$/.exec(typeface);
  if (!m) return typeface;
  const set = m[1] === "mj" ? theme.major : theme.minor;
  return m[2] === "lt" ? set.latin : m[2] === "ea" ? set.ea : set.cs;
}
