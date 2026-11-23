// Renders shapes to full-slide SVG layers. PHASE 0 STUB: boxes, ellipses and plain
// text, enough to drive the engine. Phase 1 replaces it with the DrawingML renderer
// (theme colours, fills, geometry presets, laid-out text as glyph outlines).
import type { DeckSlide, FontUse, Rect } from "@meeting/slideshow/format";
import { attr, children, elements, num, path } from "../ooxml.ts";
import type { Presentation, ShapeNode, Slide } from "../slides.ts";

export interface RunItem {
  shape: ShapeNode;
  skipParagraphs?: Set<number>;
}

export interface Renderer {
  background(slide: Slide, file: string): DeckSlide["background"];
  masterLayer(slide: Slide): string;
  layer(slide: Slide, run: RunItem[]): string;
  paragraphLayer(slide: Slide, shape: ShapeNode, only: Set<number>): string;
  bounds(shape: ShapeNode | undefined): Rect;
  paragraphBounds(shape: ShapeNode, only: Set<number>): Rect;
  fontReport(): FontUse[];
}

const PT = 12700;

export function createRenderer(
  pres: Presentation,
  _files: Map<string, Uint8Array | string>,
  _warnings: string[],
): Renderer {
  const svg = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pres.width} ${pres.height}">${body}</svg>`;

  const shapeSvg = (
    s: ShapeNode,
    skip?: Set<number>,
    only?: Set<number>,
  ): string => {
    const x = s.xfrm;
    if (!x) return "";
    const geom = attr(path(s.el, "p:spPr", "a:prstGeom"), "prst");
    const fill = attr(path(s.el, "p:spPr", "a:solidFill", "a:srgbClr"), "val");
    const filled =
      !s.placeholder && s.kind === "sp" && geom && geom !== "rect"
        ? "#4472C4"
        : fill
          ? `#${fill}`
          : "none";
    let out = "";
    if (!only) {
      const t = `rotate(${x.rot} ${x.x + x.w / 2} ${x.y + x.h / 2})`;
      out +=
        geom === "ellipse"
          ? `<ellipse transform="${t}" cx="${x.x + x.w / 2}" cy="${x.y + x.h / 2}" rx="${x.w / 2}" ry="${x.h / 2}" fill="${filled}" stroke="#2F528F" stroke-width="${PT}"/>`
          : `<rect transform="${t}" x="${x.x}" y="${x.y}" width="${x.w}" height="${x.h}" fill="${filled}"${filled === "none" ? "" : ` stroke="#2F528F" stroke-width="${PT}"`}/>`;
    }
    const paras = children(path(s.el, "p:txBody"), "a", "p");
    const size = (s.placeholder?.type.includes("itle") ? 40 : 20) * PT;
    let y = x.y + size * 1.2;
    paras.forEach((p, i) => {
      const text = [...elements(p)]
        .map((r) =>
          r.localName === "r" ? (path(r, "a:t")?.textContent ?? "") : "",
        )
        .join("");
      const lvl = num(path(p, "a:pPr"), "lvl") ?? 0;
      const show = only ? only.has(i) : !skip?.has(i);
      if (show && text)
        out += `<text x="${x.x + 91440 + lvl * 457200}" y="${y}" font-family="Calibri, Carlito, sans-serif" font-size="${size}" fill="${filled === "none" ? "#000" : "#fff"}">${escape(text)}</text>`;
      y += size * 1.3;
    });
    return out;
  };

  return {
    background(slide) {
      for (const root of [
        slide.root,
        slide.layout.root,
        slide.layout.master.root,
      ]) {
        const c = attr(
          path(root, "p:cSld", "p:bg", "p:bgPr", "a:solidFill", "a:srgbClr"),
          "val",
        );
        if (c) return { color: `#${c}` };
      }
      return { color: "#FFFFFF" };
    },
    masterLayer() {
      return svg("");
    },
    layer(_slide, run) {
      return svg(run.map((r) => shapeSvg(r.shape, r.skipParagraphs)).join(""));
    },
    paragraphLayer(_slide, shape, only) {
      return svg(shapeSvg(shape, undefined, only));
    },
    bounds(shape) {
      const x = shape?.xfrm;
      return x
        ? { x: x.x, y: x.y, width: x.w, height: x.h }
        : { x: 0, y: 0, width: 0, height: 0 };
    },
    paragraphBounds(shape) {
      return this.bounds(shape);
    },
    fontReport() {
      return [];
    },
  };
}

function escape(s: string) {
  return s.replace(
    /[&<>]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!,
  );
}
