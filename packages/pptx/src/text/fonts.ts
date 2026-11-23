// Fonts for layout: HarfBuzz faces for the bundled substitutes (fontManifest.ts), chosen
// for each typeface a deck asks for, with a record of every substitution for the
// presenter's upload report.
import * as hb from "harfbuzzjs";
import type { FontUse } from "@meeting/slideshow/format";
import {
  FONT_FILES,
  SUBSTITUTES,
  SYMBOL_FALLBACK,
  fallbackFamily,
  type FontFile,
} from "./fontManifest.ts";

/** Loads a font file by its name in the manifest (from /fonts/ in a browser, disk in Bun). */
export type FontSource = (file: string) => Promise<ArrayBuffer>;

export interface Face {
  family: string;
  bold: boolean;
  italic: boolean;
  font: hb.Font;
  upem: number;
  /** hhea metrics in font units (positive ascender, positive descender). */
  ascender: number;
  descender: number;
  lineGap: number;
  /** Bold or italic asked for but the family has no such face: drawn synthetically. */
  fakeBold: boolean;
  fakeItalic: boolean;
  glyphPaths: Map<number, string>;
}

export class FontLibrary {
  private faces = new Map<string, Face>();
  private uses = new Map<string, FontUse>();

  private constructor() {}

  /** Loads every face of the families the deck needs, plus the symbol fallback. */
  static async load(
    source: FontSource,
    typefaces: Iterable<string>,
  ): Promise<FontLibrary> {
    const lib = new FontLibrary();
    const families = new Set<string>([SYMBOL_FALLBACK]);
    for (const t of typefaces) families.add(substituteFor(t).family);
    const files = FONT_FILES.filter((f) => families.has(f.family));
    await Promise.all(
      files.map(async (f) => {
        const data = await source(f.file);
        lib.add(f, data);
      }),
    );
    return lib;
  }

  private add(f: FontFile, data: ArrayBuffer) {
    const face = new hb.Face(new hb.Blob(data));
    const weights = f.variable ? ([400, 700] as const) : [f.weight];
    for (const weight of weights) {
      const font = new hb.Font(face);
      if (f.variable) font.setVariations([new hb.Variation("wght", weight)]);
      const ext = font.hExtents();
      this.faces.set(key(f.family, weight === 700, f.italic), {
        family: f.family,
        bold: weight === 700,
        italic: f.italic,
        font,
        upem: face.upem,
        ascender: ext.ascender,
        descender: -ext.descender,
        lineGap: ext.lineGap,
        fakeBold: false,
        fakeItalic: false,
        glyphPaths: new Map(),
      });
    }
  }

  /** The face to draw `typeface` with, recording the substitution. */
  face(typeface: string, bold: boolean, italic: boolean): Face {
    const sub = substituteFor(typeface);
    const name = typeface.trim();
    if (!this.uses.has(name.toLowerCase()))
      this.uses.set(name.toLowerCase(), {
        requested: name,
        used: sub.family,
        source:
          sub.family.toLowerCase() === name.toLowerCase()
            ? "bundled"
            : "substitute",
      });
    return this.styled(sub.family, bold, italic);
  }

  /** The symbol fallback, for characters the chosen face lacks. */
  fallback(bold: boolean, italic: boolean): Face {
    return this.styled(SYMBOL_FALLBACK, bold, italic);
  }

  private styled(family: string, bold: boolean, italic: boolean): Face {
    const exact = this.faces.get(key(family, bold, italic));
    if (exact) return exact;
    // Synthesize what the family lacks, as PowerPoint does.
    const base =
      this.faces.get(key(family, bold, false)) ??
      this.faces.get(key(family, false, italic)) ??
      this.faces.get(key(family, false, false));
    if (!base) throw new Error(`Font family ${family} isn't loaded`);
    const synth = {
      ...base,
      fakeBold: bold && !base.bold,
      fakeItalic: italic && !base.italic,
    };
    this.faces.set(key(family, bold, italic), synth);
    return synth;
  }

  report(): FontUse[] {
    return [...this.uses.values()].sort((a, b) =>
      a.requested.localeCompare(b.requested),
    );
  }
}

function key(family: string, bold: boolean, italic: boolean) {
  return `${family}|${bold ? "b" : ""}${italic ? "i" : ""}`;
}

export function substituteFor(typeface: string): {
  family: string;
  metric: boolean;
} {
  const name = typeface.trim().toLowerCase();
  const sub = SUBSTITUTES[name];
  if (sub) return sub;
  const bundled = FONT_FILES.find((f) => f.family.toLowerCase() === name);
  if (bundled) return { family: bundled.family, metric: true };
  return { family: fallbackFamily(name), metric: false };
}

/** SVG path of a glyph in font units (y up), cached per face. */
export function glyphPath(face: Face, gid: number): string {
  let d = face.glyphPaths.get(gid);
  if (d === undefined) {
    d = face.font.glyphToPath(gid);
    face.glyphPaths.set(gid, d);
  }
  return d;
}
