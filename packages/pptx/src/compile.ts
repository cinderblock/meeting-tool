// PPTX → compiled deck. Splits each slide into layers the way the engine needs them:
// everything that never moves in runs of static layers, and each animation target (a
// shape, or one paragraph of a text build) in a layer of its own.
import {
  DECK_FORMAT,
  type CompiledDeck,
  type DeckSlide,
  type DrawLayer,
} from "@meeting/slideshow/format";
import { Package, path, type ParseXml } from "./ooxml.ts";
import { readPresentation, type ShapeNode, type Slide } from "./slides.ts";
import { convertTiming } from "./timing.ts";
import { readTransition } from "./transition.ts";
import {
  createRenderer,
  typefacesUsed,
  type Renderer,
} from "./render/index.ts";
import { loadPresets } from "./geometry/index.ts";
import { readColor, svgColor } from "./render/color.ts";
import { slideContext } from "./render/theme.ts";
import { FontLibrary, type FontSource } from "./text/fonts.ts";

export const COMPILER = "pptx/0.1";

export interface CompileOptions {
  parseXml: ParseXml;
  /** Loads the compiler's fonts by file name (see text/fontManifest.ts). */
  fonts: FontSource;
}

export interface CompiledFiles {
  deck: CompiledDeck;
  /** Files by their path in the deck (layers/*.svg, media/*). */
  files: Map<string, Uint8Array | string>;
}

export async function compilePptx(
  bytes: Uint8Array,
  opts: CompileOptions,
): Promise<CompiledFiles> {
  const pkg = new Package(bytes, opts.parseXml);
  const pres = readPresentation(pkg);
  loadPresets(opts.parseXml);
  const fonts = await FontLibrary.load(opts.fonts, typefacesUsed(pres));
  const files = new Map<string, Uint8Array | string>();
  const warnings: string[] = [];
  const renderer = createRenderer(pres, files, warnings, fonts);

  const masters: CompiledDeck["masters"] = {};
  const masterIds = new Map<string, string>();
  const masterId = (part: string) => {
    let id = masterIds.get(part);
    if (!id) {
      id = `m${masterIds.size + 1}`;
      masterIds.set(part, id);
    }
    return id;
  };

  const slides: DeckSlide[] = pres.slides.map((slide) => {
    const id = `slide${slide.index + 1}`;
    const timing = path(slide.root, "p:timing");
    const { colors } = slideContext(slide);
    const converted = timing
      ? convertTiming(timing, (el) => {
          const c = readColor(el, colors);
          return c ? svgColor(c).color : undefined;
        })
      : undefined;
    for (const w of converted?.warnings ?? [])
      warnings.push(`Slide ${slide.index + 1}: ${w}`);
    const trans = readTransition(slide.root);
    if (trans.warning)
      warnings.push(`Slide ${slide.index + 1}: ${trans.warning}`);

    // The layout's and master's own shapes (not placeholders) are drawn under the slide's.
    const mKey = `${slide.layout.part}`;
    const mId = masterId(mKey);
    if (!masters[mId]) {
      const file = `layers/${mId}.svg`;
      files.set(file, renderer.masterLayer(slide));
      masters[mId] = { layers: [{ file }] };
    }

    const targets = converted
      ? collectTargets(converted.root)
      : new Map<string, boolean>();
    const layers = splitLayers(slide, targets, id, renderer, files);

    return {
      id,
      name: slideName(slide),
      hidden: slide.hidden,
      notes: slide.notes,
      master: mId,
      showMasterShapes: slide.showMasterShapes,
      background: renderer.background(slide, `layers/${id}-bg.svg`),
      layers,
      transition: trans.transition,
      advanceAfterMs: trans.advanceAfterMs,
      animations: converted?.root,
      steps: converted
        ? converted.steps.length - (converted.autoStart ? 1 : 0)
        : 0,
      triggers: (converted?.triggers ?? []).map((t) => {
        const shape = findShape(slide.shapes, t.shape.replace(/^s/, ""));
        return {
          shape: t.shape,
          name: shape?.name ?? t.shape,
          bounds: renderer.bounds(slide, shape),
        };
      }),
    };
  });

  return {
    deck: {
      format: DECK_FORMAT,
      compiler: COMPILER,
      width: pres.width,
      height: pres.height,
      slides,
      masters,
      fonts: renderer.fontReport(),
      warnings,
    },
    files,
  };
}

function slideName(slide: Slide): string {
  for (const s of slide.shapes) {
    if (
      s.placeholder &&
      (s.placeholder.type === "title" || s.placeholder.type === "ctrTitle")
    ) {
      const text = s.el.textContent?.trim();
      if (text) return text;
    }
  }
  return `Slide ${slide.index + 1}`;
}

interface TimingNode {
  targetElement?: string;
  initVisible?: boolean;
  children?: TimingNode[];
}

/**
 * Every animation target, with whether it shows when the slide starts: hidden when the
 * first effect on it is an entrance, as LibreOffice decides it.
 */
function collectTargets(root: TimingNode): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const walk = (n: TimingNode, visible: boolean | undefined) => {
    if (n.initVisible !== undefined) visible = n.initVisible;
    if (
      n.targetElement &&
      n.targetElement !== "slide" &&
      !out.has(n.targetElement)
    )
      out.set(n.targetElement, visible ?? true);
    for (const c of n.children ?? []) walk(c, visible);
  };
  walk(root, undefined);
  return out;
}

function findShape(shapes: ShapeNode[], id: string): ShapeNode | undefined {
  for (const s of shapes) {
    if (s.id === id) return s;
    const inner = s.children && findShape(s.children, id);
    if (inner) return inner;
  }
  return undefined;
}

/**
 * Static runs and animated layers in z-order. A shape whose paragraphs are animated
 * one by one splits: the shape and its other paragraphs stay static, each targeted
 * paragraph gets its own layer.
 */
function splitLayers(
  slide: Slide,
  targets: Map<string, boolean>,
  slideId: string,
  renderer: Renderer,
  files: Map<string, Uint8Array | string>,
): DrawLayer[] {
  const layers: DrawLayer[] = [];
  let run: { shape: ShapeNode; skipParagraphs?: Set<number> }[] = [];
  const flush = () => {
    if (!run.length) return;
    const file = `layers/${slideId}-${layers.length}.svg`;
    files.set(file, renderer.layer(slide, run));
    layers.push({ kind: "static", file });
    run = [];
  };
  for (const shape of slide.shapes) {
    if (shape.hidden) continue;
    const key = `s${shape.id}`;
    const paragraphTargets = [...targets.keys()]
      .filter((t) => t.startsWith(`${key}.p`))
      .map((t) => ({ target: t, range: parseRange(t.slice(key.length + 2)) }));
    if (targets.has(key)) {
      flush();
      const file = `layers/${slideId}-${layers.length}.svg`;
      files.set(file, renderer.layer(slide, [{ shape }]));
      layers.push({
        kind: "animated",
        target: key,
        file,
        bounds: renderer.bounds(slide, shape),
        initVisible: targets.get(key)!,
      });
      continue;
    }
    if (!paragraphTargets.length) {
      run.push({ shape });
      continue;
    }
    const skip = new Set(paragraphTargets.flatMap((p) => p.range));
    run.push({ shape, skipParagraphs: skip });
    flush();
    for (const p of paragraphTargets) {
      const file = `layers/${slideId}-${layers.length}.svg`;
      const only = new Set(p.range);
      files.set(file, renderer.paragraphLayer(slide, shape, only));
      layers.push({
        kind: "animated",
        target: p.target,
        file,
        bounds: renderer.paragraphBounds(slide, shape, only),
        initVisible: targets.get(p.target)!,
      });
    }
  }
  flush();
  return layers;
}

function parseRange(s: string): number[] {
  const [a, b] = s.split("-").map(Number);
  const out: number[] = [];
  for (let i = a!; i <= (b ?? a!); i++) out.push(i);
  return out;
}
