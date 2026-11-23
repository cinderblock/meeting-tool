// Slide decks in the web app: their files on the host, and uploading one. Decks are
// compiled here, in the uploading browser, so both hosts (the meeting computer and
// Cloudflare) store and serve the same compiled files.
import type { CompiledDeck, FontUse } from "@meeting/slideshow/format";
import { at } from "./base.ts";

export const deckUrl = (deckId: string, path: string) =>
  at(`/api/decks/${encodeURIComponent(deckId)}/${path}`);

const decks = new Map<string, Promise<CompiledDeck>>();

/** A deck's compiled description (deck.json), fetched once per page. */
export function loadDeck(deckId: string): Promise<CompiledDeck> {
  let p = decks.get(deckId);
  if (!p) {
    p = fetch(deckUrl(deckId, "deck.json")).then((r) => {
      if (!r.ok) throw new Error(`Deck ${deckId}: HTTP ${r.status}`);
      return r.json() as Promise<CompiledDeck>;
    });
    decks.set(deckId, p);
  }
  return p;
}

export async function deckFile(deckId: string, path: string): Promise<Blob> {
  const r = await fetch(deckUrl(deckId, path));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.blob();
}

export const ACCEPTED = ".pptx";

export interface UploadResult {
  deckId: string;
  slides: number;
  warnings: string[];
  fonts: FontUse[];
}

/** Compiles a .pptx in this browser and uploads it. `onStage` reports progress for people. */
export async function uploadDeck(
  file: File,
  opts: { title: string; itemId: string | null; token: string },
  onStage: (stage: string) => void,
): Promise<UploadResult> {
  if (!file.name.toLowerCase().endsWith(".pptx"))
    throw new Error("Only PowerPoint (.pptx) files can be uploaded so far.");
  onStage("Reading the file…");
  const bytes = new Uint8Array(await file.arrayBuffer());
  onStage("Preparing the slides…");
  // The compiler (HarfBuzz, fonts, shape presets) loads only when someone uploads.
  // Fonts are static files at /fonts/ on both hosts, outside any one meeting.
  const [{ compilePptx }, { browserCompileOptions }, { packDeck }] =
    await Promise.all([
      import("@meeting/pptx"),
      import("@meeting/pptx/web"),
      import("@meeting/slideshow/bundle"),
    ]);
  const { deck, files } = await compilePptx(bytes, browserCompileOptions("/"));
  onStage("Uploading…");
  const bundle = packDeck(
    { title: opts.title, fileName: file.name, itemId: opts.itemId },
    deck,
    files,
    {
      name: file.name,
      bytes,
    },
  );
  const res = await fetch(at("/api/decks"), {
    method: "POST",
    headers: {
      "content-type": "application/zip",
      authorization: `Bearer ${opts.token}`,
    },
    body: bundle as Uint8Array<ArrayBuffer>,
  });
  const data = (await res.json().catch(() => ({}))) as {
    deckId?: string;
    error?: string;
  };
  if (!res.ok || !data.deckId)
    throw new Error(data.error ?? `Upload failed (${res.status})`);
  return {
    deckId: data.deckId,
    slides: deck.slides.length,
    warnings: deck.warnings,
    fonts: deck.fonts,
  };
}

/** Speaker notes, for officers and the deck's presenter. */
export async function loadNotes(
  deckId: string,
  token: string,
): Promise<string[]> {
  const r = await fetch(deckUrl(deckId, "notes"), {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!r.ok) return [];
  return (await r.json()) as string[];
}
