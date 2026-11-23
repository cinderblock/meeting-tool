// Slide decks and the presentation position. The meeting's log records what decks exist
// and where the presentation is (slide, build step); the deck files themselves are kept
// by the host (see apps/server/src/decks.ts and apps/cloud), compiled in the uploading
// browser by @meeting/pptx.
import type { Id, Millis } from "./types.ts";

export interface DeckSlideInfo {
  name: string;
  /** Clicks this slide takes (its build steps) before the next slide. */
  steps: number;
  /** Skipped by next/back, as in a slide show. */
  hidden: boolean;
  /** Shapes that play an interactive animation when clicked. */
  triggers: { shape: string; name: string }[];
}

export interface DeckInfo {
  id: Id;
  title: string;
  /** The uploaded file's name, for people. */
  fileName: string;
  /** The agenda item it belongs to, if any. */
  itemId: Id | null;
  slides: DeckSlideInfo[];
  /** A participant who may drive it from their phone, besides officers. */
  presenterId: Id | null;
  addedAt: Millis;
  addedBy: string;
}

export interface Presentation {
  deckId: Id;
  slide: number;
  step: number;
  startedAt: Millis;
  /** The last trigger clicked; `seq` grows with each, so screens play it once. */
  trigger: { shape: string; seq: number } | null;
}

export type Position = { slide: number; step: number };

function visible(deck: DeckInfo, slide: number): boolean {
  const s = deck.slides[slide];
  return !!s && !s.hidden;
}

/** One click forward: the next build step, or the next shown slide. Null at the end. */
export function nextPosition(deck: DeckInfo, at: Position): Position | null {
  const steps = deck.slides[at.slide]?.steps ?? 0;
  if (at.step < steps) return { slide: at.slide, step: at.step + 1 };
  for (let s = at.slide + 1; s < deck.slides.length; s++)
    if (visible(deck, s)) return { slide: s, step: 0 };
  return null;
}

/** One click back: undo a build step, or the previous shown slide with all its steps done. */
export function previousPosition(
  deck: DeckInfo,
  at: Position,
): Position | null {
  if (at.step > 0) return { slide: at.slide, step: at.step - 1 };
  for (let s = at.slide - 1; s >= 0; s--)
    if (visible(deck, s)) return { slide: s, step: deck.slides[s]!.steps };
  return null;
}

/** The first shown slide, for starting a presentation. */
export function firstSlide(deck: DeckInfo): number {
  const i = deck.slides.findIndex((s) => !s.hidden);
  return i < 0 ? 0 : i;
}
