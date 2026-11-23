// Answers the engine's `getslide` requests from a compiled deck, the way LibreOffice
// answers them in Collabora Online (sd/source/ui/tools/SlideshowLayerRenderer.cxx): a
// background, the master page's layers, then the slide's layers, each as a `slidelayer`
// message, then `sliderenderingcomplete`. Every layer is a full-slide SVG, drawn as an
// <img> at the size the engine asked for.
import type { CompiledDeck, DeckSlide, LayerRef } from "./format.ts";
import type { EventBus } from "./host.ts";

export type FileSource = (path: string) => Promise<Blob>;

const EMU_PER_TWIP = 635;

export class LayerServer {
  private svgText = new Map<string, Promise<string>>();
  private media = new Map<string, Promise<string>>();
  private slides: Map<string, DeckSlide>;

  constructor(
    private deck: CompiledDeck,
    private files: FileSource,
    private map: EventBus,
    private onError: (e: unknown) => void,
  ) {
    this.slides = new Map(deck.slides.map((s) => [s.id, s]));
  }

  /** The engine's socket: only `getslide` is expected. */
  handle(message: string) {
    const [command, ...rest] = message.split(" ");
    if (command !== "getslide") return;
    const args = Object.fromEntries(
      rest.map((kv) => kv.split("=") as [string, string]),
    );
    this.render(args).catch((e) => {
      this.onError(e);
      this.map.fire("sliderenderingcomplete", { success: false });
    });
  }

  private async render(args: Record<string, string>) {
    const slide = this.slides.get(args.hash ?? "");
    if (!slide) throw new Error(`getslide for unknown slide ${args.hash}`);
    const width = Number(args.width);
    const height = Number(args.height);
    const send = (message: object, image?: HTMLImageElement) =>
      this.map.fire("slidelayer", { message, image });

    // Load everything first, so the layers arrive in order and in one go.
    const background =
      "layer" in slide.background
        ? this.image(slide.background.layer, width, height)
        : null;
    const masterLayers =
      args.renderMasterPage === "1" && slide.showMasterShapes
        ? (this.deck.masters[slide.master]?.layers ?? []).map((l) =>
            this.image(l, width, height),
          )
        : [];
    const drawLayers = slide.layers.map((l) => this.image(l, width, height));

    if (args.renderBackground === "1" && background) {
      const img = await background;
      send(
        {
          group: "Background",
          slideHash: slide.id,
          type: "bitmap",
          content: { type: "png", checksum: checksum(img) },
        },
        img,
      );
    }
    for (const [index, p] of masterLayers.entries()) {
      const img = await p;
      send(
        {
          group: "MasterPage",
          slideHash: slide.id,
          index,
          type: "bitmap",
          content: { type: "png", checksum: checksum(img) },
        },
        img,
      );
    }
    for (const [index, p] of drawLayers.entries()) {
      const img = await p;
      const layer = slide.layers[index]!;
      const content = { type: "png", checksum: checksum(img) };
      send(
        layer.kind === "static"
          ? {
              group: "DrawPage",
              slideHash: slide.id,
              index,
              type: "bitmap",
              content,
            }
          : {
              group: "DrawPage",
              slideHash: slide.id,
              index,
              type: "animated",
              content: {
                hash: layer.target,
                initVisible: layer.initVisible,
                type: "bitmap",
                content,
                bounds: {
                  x: layer.bounds.x / EMU_PER_TWIP,
                  y: layer.bounds.y / EMU_PER_TWIP,
                  width: layer.bounds.width / EMU_PER_TWIP,
                  height: layer.bounds.height / EMU_PER_TWIP,
                },
              },
            },
        img,
      );
    }
    this.map.fire("sliderenderingcomplete", { success: true });
  }

  /** A layer as an <img> of the requested size, with its pictures inlined. */
  private async image(
    layer: LayerRef,
    width: number,
    height: number,
  ): Promise<HTMLImageElement> {
    let text = this.svgText.get(layer.file);
    if (!text) {
      text = this.files(layer.file)
        .then((b) => b.text())
        .then((svg) => this.inlineMedia(svg));
      this.svgText.set(layer.file, text);
    }
    const sized = (await text).replace(
      /<svg\b/,
      `<svg width="${width}" height="${height}"`,
    );
    const img = new Image(width, height);
    img.src = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
    img.dataset.layer = `${layer.file}@${width}x${height}`;
    await img.decode();
    return img;
  }

  /** An SVG drawn as an image can't load anything, so pictures go in as data: URLs. */
  private async inlineMedia(svg: string): Promise<string> {
    const refs = [
      ...new Set([...svg.matchAll(/href="(media\/[^"]+)"/g)].map((m) => m[1]!)),
    ];
    const urls = await Promise.all(refs.map((r) => this.mediaUrl(r)));
    refs.forEach(
      (r, i) => (svg = svg.replaceAll(`href="${r}"`, `href="${urls[i]}"`)),
    );
    return svg;
  }

  private mediaUrl(path: string): Promise<string> {
    let url = this.media.get(path);
    if (!url) {
      url = this.files(path).then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          }),
      );
      this.media.set(path, url);
    }
    return url;
  }

  dispose() {
    this.svgText.clear();
    this.media.clear();
  }
}

/** The engine caches textures by checksum, so it must change with the size too. */
function checksum(img: HTMLImageElement) {
  return img.dataset.layer!;
}
