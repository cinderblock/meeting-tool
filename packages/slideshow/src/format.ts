// The compiled deck: what a compiler (PPTX today; PDF and images later) produces and
// what the player plays. Plain data plus files, so a deck can be stored, served and
// cached as static files on either host.
//
// Lengths are EMU (914400 per inch), as in OOXML; the player converts.

export const DECK_FORMAT = 1;

export interface CompiledDeck {
  format: typeof DECK_FORMAT;
  /** Which compiler made it, and its version, so stale decks can be recompiled. */
  compiler: string;
  width: number;
  height: number;
  slides: DeckSlide[];
  /** Layers shared by every slide on a master (logos, footers drawn on the master). */
  masters: Record<string, DeckMaster>;
  /** Fonts the deck asked for and what was used instead, for the upload report. */
  fonts: FontUse[];
  warnings: string[];
}

export interface DeckMaster {
  layers: LayerRef[];
}

export interface DeckSlide {
  /** Stable within the deck; the engine calls it the slide hash. */
  id: string;
  name: string;
  hidden: boolean;
  notes: string;
  master: string;
  /** False when the slide hides the master's shapes (`showMasterSp="0"`). */
  showMasterShapes: boolean;
  /** A solid colour (#rrggbb) or a full-slide layer. */
  background: { color: string } | { layer: LayerRef };
  /** Draw-page layers, bottom to top. */
  layers: DrawLayer[];
  transition?: DeckTransition;
  /** Advance on its own after this long (ms), as PowerPoint's "After". */
  advanceAfterMs?: number;
  /** The animation tree in the engine's AnimationNodeInfo form, or absent. */
  animations?: unknown;
  /** Clicks this slide takes before the next slide (its build steps). */
  steps: number;
  /** Shapes that start an interactive sequence when clicked. */
  triggers: DeckTrigger[];
}

/** A full-slide SVG file. Everything a layer draws sits at its place on the slide. */
export interface LayerRef {
  file: string;
}

export type DrawLayer =
  | ({ kind: "static" } & LayerRef)
  | ({
      kind: "animated";
      /** The id the animation tree targets (`targetElement`). */
      target: string;
      /** Where the shape is, effects included: the part of the layer that moves. */
      bounds: Rect;
      /** Visible when the slide starts (false for entrance effects). */
      initVisible: boolean;
    } & LayerRef);

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Collabora's transition vocabulary (TransitionFactory.ts), which LibreOffice uses too. */
export interface DeckTransition {
  type: string;
  subtype?: string;
  /** False plays the transition in reverse. */
  forward: boolean;
  durationMs: number;
  fadeColor?: string;
  /** The label shown to people (PowerPoint's name for it). */
  label: string;
}

export interface DeckTrigger {
  /** The shape clicked, as the animation tree names it. */
  shape: string;
  name: string;
  bounds: Rect;
}

export interface FontUse {
  requested: string;
  used: string;
  /** How it was found: in the deck, bundled, or a substitute. */
  source: "embedded" | "bundled" | "substitute" | "missing";
}
