// A compiled deck in one file, for uploading: a zip of deck.json, its layers and media,
// the original file (source/…, kept so a deck can be recompiled later), and meta.json.
// Packed in the browser after compiling; checked and unpacked by the host (Bun server or
// Cloudflare), which must treat it as untrusted input.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { DECK_FORMAT, type CompiledDeck } from "./format.ts";

export interface BundleMeta {
  title: string;
  /** The uploaded file's name. */
  fileName: string;
  itemId: string | null;
}

/** Per-slide facts the meeting's record keeps (core's DeckSlideInfo). */
export interface BundleSlide {
  name: string;
  steps: number;
  hidden: boolean;
  triggers: { shape: string; name: string }[];
}

export interface UnpackedDeck {
  meta: BundleMeta;
  deck: CompiledDeck;
  slides: BundleSlide[];
  /** Every file to store, by its path in the deck (deck.json included). */
  files: Map<string, Uint8Array>;
}

export const MAX_BUNDLE_BYTES = 300 * 1024 * 1024;
const MAX_FILES = 20_000;
const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;

export function packDeck(
  meta: BundleMeta,
  deck: CompiledDeck,
  files: Map<string, Uint8Array | string>,
  source: { name: string; bytes: Uint8Array },
): Uint8Array {
  const zip: Zippable = {
    "meta.json": strToU8(JSON.stringify(meta)),
    "deck.json": strToU8(JSON.stringify(deck)),
  };
  for (const [path, data] of files)
    zip[path] = typeof data === "string" ? strToU8(data) : data;
  zip[`source/${safeName(source.name)}`] = [source.bytes, { level: 0 }];
  // Media is already compressed; SVG layers compress well.
  return zipSync(zip, { level: 6 });
}

/** Checks and unpacks an uploaded bundle. Throws with a message for people on any problem. */
export function unpackDeck(bytes: Uint8Array): UnpackedDeck {
  if (bytes.length > MAX_BUNDLE_BYTES)
    throw new Error("That deck is too large.");
  let entries: Record<string, Uint8Array>;
  // Refuse zip bombs before inflating anything: count the sizes the entries declare.
  let declared = 0;
  let count = 0;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        declared += f.originalSize;
        count++;
        if (declared > MAX_UNPACKED_BYTES || count > MAX_FILES)
          throw new Error("too large");
        return true;
      },
    });
  } catch (e) {
    if ((e as Error).message === "too large")
      throw new Error("That deck is too large.");
    throw new Error("The upload isn't a deck bundle.");
  }
  const paths = Object.keys(entries);
  if (paths.length > MAX_FILES)
    throw new Error("That deck has too many files.");
  for (const p of paths)
    if (!safePath(p)) throw new Error(`Unexpected file in the bundle: ${p}`);

  const json = (name: string): unknown => {
    const e = entries[name];
    if (!e) throw new Error(`The bundle has no ${name}.`);
    try {
      return JSON.parse(strFromU8(e));
    } catch {
      throw new Error(`${name} isn't valid JSON.`);
    }
  };
  const meta = json("meta.json") as Partial<BundleMeta>;
  if (typeof meta.title !== "string" || typeof meta.fileName !== "string")
    throw new Error("meta.json is incomplete.");
  const deck = json("deck.json") as CompiledDeck;
  if (deck.format !== DECK_FORMAT)
    throw new Error(`Unsupported deck format ${String(deck.format)}.`);
  if (!Array.isArray(deck.slides) || deck.slides.length === 0)
    throw new Error("The deck has no slides.");

  // Every file the deck names must be in the bundle.
  const named = new Set<string>();
  for (const s of deck.slides) {
    for (const l of s.layers) named.add(l.file);
    if ("layer" in s.background) named.add(s.background.layer.file);
  }
  for (const m of Object.values(deck.masters ?? {}))
    for (const l of m.layers) named.add(l.file);
  for (const f of named)
    if (!entries[f]) throw new Error(`The bundle is missing ${f}.`);

  const files = new Map<string, Uint8Array>();
  for (const [p, data] of Object.entries(entries))
    if (p !== "meta.json") files.set(p, data);

  return {
    meta: {
      title: meta.title.trim().slice(0, 80) || "Slides",
      fileName: meta.fileName.slice(0, 255),
      itemId: typeof meta.itemId === "string" ? meta.itemId : null,
    },
    deck,
    slides: deck.slides.map((s) => ({
      name: String(s.name ?? "").slice(0, 200),
      steps: Math.max(0, Math.min(1000, Math.floor(Number(s.steps) || 0))),
      hidden: Boolean(s.hidden),
      triggers: (s.triggers ?? []).slice(0, 100).map((t) => ({
        shape: String(t.shape).slice(0, 64),
        name: String(t.name ?? "").slice(0, 200),
      })),
    })),
    files,
  };
}

/** Only these top-level folders, no traversal, no odd characters. */
export function safePath(p: string): boolean {
  if (p === "meta.json" || p === "deck.json") return true;
  if (!/^(layers|media|source)\/[^/]+$/.test(p)) return false;
  return !p.includes("..") && !/[\\:\0]/.test(p);
}

function safeName(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|\0]/g, "_")
      .replace(/\.\./g, "_")
      .slice(0, 200) || "deck"
  );
}

/** Content types for serving deck files. */
export function deckFileType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "svg":
      return "image/svg+xml";
    case "json":
      return "application/json";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "bmp":
      return "image/bmp";
    case "mp4":
      return "video/mp4";
    default:
      return "application/octet-stream";
  }
}

/**
 * The files a host stores: the public deck.json has no speaker notes (layers are shown
 * to the room; notes are the presenter's), which go to notes.json for officers and the
 * deck's presenter. The original file (source/) is stored but never served.
 */
export function filesToStore(unpacked: UnpackedDeck): Map<string, Uint8Array> {
  const files = new Map(unpacked.files);
  const notes = unpacked.deck.slides.map((s) => s.notes ?? "");
  const publicDeck = {
    ...unpacked.deck,
    slides: unpacked.deck.slides.map((s) => ({ ...s, notes: "" })),
  };
  files.set("deck.json", strToU8(JSON.stringify(publicDeck)));
  files.set("notes.json", strToU8(JSON.stringify(notes)));
  return files;
}

/** Whether a stored deck file may be served to anyone (not notes, not the original). */
export function isPublicDeckFile(path: string): boolean {
  return safePath(path) && !path.startsWith("source/");
}
