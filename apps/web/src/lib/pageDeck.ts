// PDFs and pictures as compiled decks: one slide per page (or picture), each a single
// layer showing the page drawn at high resolution. No animations; the same player and
// upload as PowerPoint decks. PDFs are drawn with pdf.js in the uploading browser.
import {
  DECK_FORMAT,
  type CompiledDeck,
  type DeckSlide,
} from "@meeting/slideshow/format";

const EMU_PER_PT = 12700;
/** Pages are drawn this wide: sharp on a 1440p projector, readable on 4K. */
const RENDER_WIDTH = 2560;

export interface CompiledPages {
  deck: CompiledDeck;
  files: Map<string, Uint8Array | string>;
}

export async function compilePdf(
  bytes: Uint8Array,
  onPage?: (n: number, of: number) => void,
): Promise<CompiledPages> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (
    await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ).default;
  // pdf.js hands the buffer to its worker, detaching it; the upload still needs the bytes.
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const pages: { width: number; height: number; data: Uint8Array }[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      onPage?.(n, doc.numPages);
      const page = await doc.getPage(n);
      const unit = page.getViewport({ scale: 1 }); // in points
      const viewport = page.getViewport({ scale: RENDER_WIDTH / unit.width });
      const canvas = new OffscreenCanvas(
        Math.round(viewport.width),
        Math.round(viewport.height),
      );
      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        viewport,
      }).promise;
      const blob = await canvas.convertToBlob({ type: "image/png" });
      pages.push({
        width: unit.width,
        height: unit.height,
        data: new Uint8Array(await blob.arrayBuffer()),
      });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pagesDeck(pages, "pdf");
}

/** One picture as a one-slide deck, at the picture's own shape. */
export async function compileImage(file: File): Promise<CompiledPages> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  bitmap.close();
  const data = new Uint8Array(await file.arrayBuffer());
  const ext =
    file.type === "image/jpeg" ? "jpg" : (file.type.split("/")[1] ?? "png");
  // A 13.333 in wide slide, as PowerPoint's 16:9 default, at the picture's proportions.
  const w = 960;
  return pagesDeck(
    [{ width: w, height: (w * height) / width, data, ext }],
    "image",
  );
}

function pagesDeck(
  pages: { width: number; height: number; data: Uint8Array; ext?: string }[],
  kind: "pdf" | "image",
): CompiledPages {
  const files = new Map<string, Uint8Array | string>();
  // The deck takes the first page's size; other pages are fitted into it.
  const W = Math.round(pages[0]!.width * EMU_PER_PT);
  const H = Math.round(pages[0]!.height * EMU_PER_PT);
  const slides: DeckSlide[] = pages.map((p, i) => {
    const media = `media/page${i + 1}.${p.ext ?? "png"}`;
    files.set(media, p.data);
    // Fit the page into the deck's frame, centred.
    const scale = Math.min(
      W / (p.width * EMU_PER_PT),
      H / (p.height * EMU_PER_PT),
    );
    const w = p.width * EMU_PER_PT * scale;
    const h = p.height * EMU_PER_PT * scale;
    const layer = `layers/page${i + 1}.svg`;
    files.set(
      layer,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><image href="${media}" x="${Math.round((W - w) / 2)}" y="${Math.round((H - h) / 2)}" width="${Math.round(w)}" height="${Math.round(h)}" preserveAspectRatio="none"/></svg>`,
    );
    return {
      id: `slide${i + 1}`,
      name: kind === "pdf" ? `Page ${i + 1}` : "Picture",
      hidden: false,
      notes: "",
      master: "none",
      showMasterShapes: false,
      background: { color: "#FFFFFF" },
      layers: [{ kind: "static", file: layer }],
      steps: 0,
      triggers: [],
    };
  });
  return {
    deck: {
      format: DECK_FORMAT,
      compiler: `${kind}/1`,
      width: W,
      height: H,
      slides,
      masters: {},
      fonts: [],
      warnings: [],
    },
    files,
  };
}
