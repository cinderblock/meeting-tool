// Rasterises a compiled slide's static state in headless Chrome, the way the player
// draws it: every layer is a full-slide SVG loaded as an <img> at the target size, with
// its pictures inlined as data: URLs (an SVG drawn as an image can't load anything), and
// the layers are stacked background, master, then draw layers.
//
// The static state is what PowerPoint's Slide.Export shows: every shape, so animated
// layers are drawn whatever their initVisible.
import { chromium, type Browser, type Page } from "playwright-core";
import type { DeckSlide, LayerRef } from "@meeting/slideshow/format";
import type { CompiledFiles } from "../../src/index.ts";

export interface SlideLayers {
  /** A CSS colour under everything. */
  color: string;
  /** SVG texts, bottom to top. */
  svgs: string[];
}

/** The layers PowerPoint's export of this slide would show, in drawing order. */
export function staticLayers(
  compiled: CompiledFiles,
  slide: DeckSlide,
): SlideLayers {
  const refs: LayerRef[] = [];
  let color = "#FFFFFF";
  if ("color" in slide.background) color = slide.background.color;
  else refs.push(slide.background.layer);
  if (slide.showMasterShapes)
    refs.push(...(compiled.deck.masters[slide.master]?.layers ?? []));
  refs.push(...slide.layers);
  return { color, svgs: refs.map((r) => inlineMedia(compiled, r.file)) };
}

function inlineMedia(compiled: CompiledFiles, file: string): string {
  let svg = text(compiled, file);
  const refs = new Set(
    [...svg.matchAll(/href="(media\/[^"]+)"/g)].map((m) => m[1]!),
  );
  for (const ref of refs)
    svg = svg.replaceAll(`href="${ref}"`, `href="${dataUrl(compiled, ref)}"`);
  return svg;
}

function text(compiled: CompiledFiles, file: string): string {
  const f = compiled.files.get(file);
  if (f === undefined) throw new Error(`The deck has no file ${file}`);
  return typeof f === "string" ? f : new TextDecoder().decode(f);
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
};

function dataUrl(compiled: CompiledFiles, file: string): string {
  const f = compiled.files.get(file);
  if (f === undefined) throw new Error(`The deck has no file ${file}`);
  const ext = file.split(".").pop()!.toLowerCase();
  const mime = MIME[ext];
  if (!mime) throw new Error(`No media type for ${file}`);
  const bytes = typeof f === "string" ? new TextEncoder().encode(f) : f;
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

export async function launchBrowser(): Promise<Browser> {
  const errors: string[] = [];
  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      errors.push(`${channel}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  throw new Error(
    `The fidelity harness needs Chrome or Edge installed.\n${errors.join("\n")}`,
  );
}

export class SlideRasteriser {
  private constructor(private page: Page) {}

  static async open(browser: Browser): Promise<SlideRasteriser> {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:#fff"><div id="slide" style="position:relative;overflow:hidden"></div></body></html>`,
    );
    return new SlideRasteriser(page);
  }

  /** The slide as PNG bytes, `width` × `height` pixels. */
  async render(
    layers: SlideLayers,
    width: number,
    height: number,
  ): Promise<Buffer> {
    await this.page.setViewportSize({ width, height });
    const failed = await this.page.evaluate(
      async ({ color, svgs, width, height }) => {
        const slide = document.getElementById("slide")!;
        for (const img of slide.querySelectorAll("img"))
          URL.revokeObjectURL(img.src);
        slide.replaceChildren();
        slide.style.width = `${width}px`;
        slide.style.height = `${height}px`;
        slide.style.background = color;
        const failed: number[] = [];
        await Promise.all(
          svgs.map(async (svg, i) => {
            // As LayerServer does: size the SVG to the target, load it as an image.
            const sized = svg.replace(
              /<svg\b/,
              `<svg width="${width}" height="${height}"`,
            );
            const img = new Image(width, height);
            img.style.cssText = "position:absolute;left:0;top:0";
            img.src = URL.createObjectURL(
              new Blob([sized], { type: "image/svg+xml" }),
            );
            slide.append(img);
            await img.decode().catch(() => failed.push(i));
          }),
        );
        return failed;
      },
      { ...layers, width, height },
    );
    if (failed.length)
      throw new Error(`Chrome could not draw layer(s) ${failed.join(", ")}`);
    return this.page.screenshot({
      clip: { x: 0, y: 0, width, height },
      animations: "disabled",
      caret: "hide",
      scale: "css",
      type: "png",
    });
  }

  close() {
    return this.page.close();
  }
}
