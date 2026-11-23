// Slide deck files on disk: data/decks/<meeting id>/<deck id>/{deck.json, layers/, media/,
// source/}. The meeting's record says which decks exist; this only keeps their files.
import { mkdirSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import {
  deckFileType,
  safePath,
  unpackDeck,
  type UnpackedDeck,
} from "@meeting/slideshow/bundle";
import type { Id } from "@meeting/core";

export class DeckFiles {
  constructor(private readonly root: string) {
    mkdirSync(root, { recursive: true });
  }

  private dir(meetingId: Id, deckId: Id): string {
    if (!/^[\w-]{1,64}$/.test(meetingId) || !/^[\w-]{1,64}$/.test(deckId))
      throw new Error("Bad id.");
    return join(this.root, meetingId, deckId);
  }

  /** Checks an uploaded bundle and writes its files. Throws with a message for people. */
  store(meetingId: Id, deckId: Id, bundle: Uint8Array): UnpackedDeck {
    const unpacked = unpackDeck(bundle);
    const dir = this.dir(meetingId, deckId);
    if (existsSync(dir)) throw new Error("That deck already exists.");
    const files = splitNotes(unpacked);
    try {
      for (const [path, data] of files) {
        const target = join(dir, ...path.split("/"));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, data);
      }
    } catch (e) {
      this.remove(meetingId, deckId);
      throw e;
    }
    return unpacked;
  }

  remove(meetingId: Id, deckId: Id) {
    const dir = this.dir(meetingId, deckId);
    // A deck's own folder only, never a link out of it.
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }

  /**
   * A public deck file as a response, or null: deck.json (without notes), layers and
   * media. Deck files never change, so they cache forever.
   */
  serve(meetingId: Id, deckId: Id, path: string): Response | null {
    if (!safePath(path) || path.startsWith("source/")) return null;
    return this.file(meetingId, deckId, path);
  }

  /** Speaker notes (notes.json): for officers and the deck's presenter only. */
  notes(meetingId: Id, deckId: Id): Response | null {
    const r = this.file(meetingId, deckId, "notes.json");
    r?.headers.set("cache-control", "private, no-store");
    return r;
  }

  private file(meetingId: Id, deckId: Id, path: string): Response | null {
    const dir = this.dir(meetingId, deckId);
    const target = resolve(dir, ...path.split("/"));
    if (!target.startsWith(resolve(dir) + sep)) return null;
    if (!existsSync(target)) return null;
    return new Response(Bun.file(target), {
      headers: {
        "content-type": deckFileType(path),
        "cache-control": "public, max-age=31536000, immutable",
        // Layers are drawn as images; they must never run as documents.
        "content-security-policy":
          "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
        "x-content-type-options": "nosniff",
      },
    });
  }
}

/** The public deck.json has no speaker notes; they go to notes.json. */
function splitNotes(unpacked: UnpackedDeck): Map<string, Uint8Array> {
  const files = new Map(unpacked.files);
  const notes = unpacked.deck.slides.map((s) => s.notes ?? "");
  const publicDeck = {
    ...unpacked.deck,
    slides: unpacked.deck.slides.map((s) => ({ ...s, notes: "" })),
  };
  files.set("deck.json", new TextEncoder().encode(JSON.stringify(publicDeck)));
  files.set("notes.json", new TextEncoder().encode(JSON.stringify(notes)));
  return files;
}
