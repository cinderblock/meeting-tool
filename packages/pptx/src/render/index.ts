// Renders a presentation's shapes into full-slide SVG layers (EMU user units).
import type { DeckSlide, FontUse, Rect } from "@meeting/slideshow/format";
import { attr, elements, num, path, rid } from "../ooxml.ts";
import type { Presentation, ShapeNode, Slide } from "../slides.ts";
import type { FontLibrary } from "../text/fonts.ts";
import type { TextStyleContext } from "../text/style.ts";
import { colorChoice, readColor, svgColor } from "./color.ts";
import { renderGraphicFrame } from "./frame.ts";
import { imageSize } from "./image.ts";
import {
  fillAttrs,
  fillOf,
  pictureFill,
  refFill,
  type PaintContext,
} from "./paint.ts";
import {
  IDENTITY,
  renderShape,
  union,
  type ShapeRenderContext,
} from "./shape.ts";
import { SvgDoc } from "./svg.ts";
import { slideContext } from "./theme.ts";

export interface RunItem {
  shape: ShapeNode;
  skipParagraphs?: Set<number>;
}

export interface Renderer {
  background(slide: Slide, file: string): DeckSlide["background"];
  masterLayer(slide: Slide): string;
  layer(slide: Slide, run: RunItem[]): string;
  paragraphLayer(slide: Slide, shape: ShapeNode, only: Set<number>): string;
  bounds(slide: Slide, shape: ShapeNode | undefined): Rect;
  paragraphBounds(slide: Slide, shape: ShapeNode, only: Set<number>): Rect;
  fontReport(): FontUse[];
}

const BROWSER_IMAGES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  webp: "image/webp",
};

export function createRenderer(
  pres: Presentation,
  files: Map<string, Uint8Array | string>,
  warnings: string[],
  fonts: FontLibrary,
): Renderer {
  const warned = new Set<string>();
  const media = (part: string): string | undefined => {
    const ext = part.split(".").pop()!.toLowerCase();
    if (!BROWSER_IMAGES[ext]) {
      const w = `Pictures in .${ext} format aren't drawn yet (${part.split("/").pop()})`;
      if (!warned.has(w)) warnings.push(w);
      warned.add(w);
      return undefined;
    }
    if (!pres.pkg.has(part)) return undefined;
    const name = `media/${part.split("/").pop()}`;
    if (!files.has(name)) files.set(name, pres.pkg.bytes(part));
    return name;
  };

  /** The contexts for drawing on `slide` from shapes in `part` (slide, layout or master). */
  const contexts = (
    slide: Slide,
    part: string,
    doc: SvgDoc,
  ): ShapeRenderContext => {
    const { theme, colors } = slideContext(slide);
    const paint: PaintContext = {
      theme,
      colors,
      doc,
      media,
      imageSize: (p) =>
        pres.pkg.has(p) ? imageSize(pres.pkg.bytes(p)) : undefined,
      part,
      rel: (id) => pres.pkg.rel(part, id)?.target,
      warn: (m) => {
        const w = `Slide ${slide.index + 1}: ${m}`;
        if (!warned.has(w)) warnings.push(w);
        warned.add(w);
      },
    };
    const text: TextStyleContext = { pres, slide, theme, colors };
    return {
      paint,
      text,
      fonts,
      slideNumber: slide.index + 1,
      graphicFrame: renderGraphicFrame,
    };
  };

  const newDoc = () => new SvgDoc(pres.width, pres.height);

  /** Non-placeholder shapes draw; placeholders on layouts and masters never do. */
  const drawable = (shapes: ShapeNode[]) =>
    shapes.filter((s) => !s.placeholder);

  return {
    background(slide, file) {
      // The nearest p:bg: slide, layout, master.
      for (const [root, part] of [
        [slide.root, slide.part],
        [slide.layout.root, slide.layout.part],
        [slide.layout.master.root, slide.layout.master.part],
      ] as const) {
        const bg = path(root, "p:cSld", "p:bg");
        if (!bg) continue;
        const doc = newDoc();
        const ctx = contexts(slide, part, doc);
        let fill: Element | undefined;
        let paint = ctx.paint;
        const bgPr = path(bg, "p:bgPr");
        const bgRef = path(bg, "p:bgRef");
        if (bgPr) fill = fillOf(bgPr);
        else if (bgRef) {
          fill = refFill(ctx.paint.theme, num(bgRef, "idx") ?? 0);
          const c = readColor(colorChoice(bgRef), ctx.paint.colors);
          if (c) paint = { ...paint, colors: { ...paint.colors, phClr: c } };
        }
        if (!fill || fill.localName === "noFill") return { color: "#FFFFFF" };
        if (fill.localName === "solidFill") {
          const c = svgColor(readColor(colorChoice(fill), paint.colors));
          return { color: c.color.toUpperCase() };
        }
        const box = { x: 0, y: 0, w: pres.width, h: pres.height };
        if (fill.localName === "blipFill")
          doc.add(pictureFill(fill, paint, box, undefined));
        else
          doc.add(
            `<rect width="${pres.width}" height="${pres.height}"${fillAttrs(fill, paint, box)}/>`,
          );
        files.set(file, doc.toString());
        return { layer: { file } };
      }
      return { color: "#FFFFFF" };
    },

    masterLayer(slide) {
      const doc = newDoc();
      if (slide.layout.showMasterShapes) {
        const ctx = contexts(slide, slide.layout.master.part, doc);
        for (const s of drawable(slide.layout.master.shapes))
          doc.add(renderShape(s, IDENTITY, ctx).svg);
      }
      const ctx = contexts(slide, slide.layout.part, doc);
      for (const s of drawable(slide.layout.shapes))
        doc.add(renderShape(s, IDENTITY, ctx).svg);
      return doc.toString();
    },

    layer(slide, run) {
      const doc = newDoc();
      const ctx = contexts(slide, slide.part, doc);
      for (const r of run)
        doc.add(
          renderShape(r.shape, IDENTITY, ctx, { skip: r.skipParagraphs }).svg,
        );
      return doc.toString();
    },

    paragraphLayer(slide, shape, only) {
      const doc = newDoc();
      doc.add(
        renderShape(shape, IDENTITY, contexts(slide, slide.part, doc), { only })
          .svg,
      );
      return doc.toString();
    },

    bounds(slide, shape) {
      if (!shape) return { x: 0, y: 0, width: 0, height: 0 };
      const r = renderShape(
        shape,
        IDENTITY,
        contexts(slide, slide.part, newDoc()),
      );
      return r.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
    },

    paragraphBounds(slide, shape, only) {
      const r = renderShape(
        shape,
        IDENTITY,
        contexts(slide, slide.part, newDoc()),
        { only },
      );
      return union(r.bounds, undefined) ?? { x: 0, y: 0, width: 0, height: 0 };
    },

    fontReport() {
      return fonts.report();
    },
  };
}

/** Every typeface the deck mentions, so their fonts load before layout. */
export function typefacesUsed(pres: Presentation): Set<string> {
  const out = new Set<string>(["Calibri"]);
  const visit = (root: Element) => {
    const walk = (e: Element) => {
      if (
        e.localName === "latin" ||
        e.localName === "ea" ||
        e.localName === "cs" ||
        e.localName === "buFont" ||
        e.localName === "sym"
      ) {
        const t = attr(e, "typeface");
        if (t && !t.startsWith("+")) out.add(t);
      }
      for (const c of elements(e)) walk(c);
    };
    walk(root);
  };
  visit(pres.root);
  for (const m of pres.masters) {
    visit(m.root);
    const theme = path(m.theme.root, "a:themeElements", "a:fontScheme");
    if (theme) visit(theme);
  }
  for (const s of pres.slides) {
    visit(s.root);
    visit(s.layout.root);
  }
  return out;
}

export { rid };
