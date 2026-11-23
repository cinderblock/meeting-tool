// Shared by the compiler's tests and dev scripts: XML parsing and fonts from disk.
import { DOMParser } from "@xmldom/xmldom";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { compilePptx } from "../src/index.ts";
import type { FontSource } from "../src/text/fonts.ts";

export const parseXml = (text: string) =>
  new DOMParser().parseFromString(
    text,
    "application/xml",
  ) as unknown as Document;

const fontDir = join(import.meta.dir, "..", "fonts");

export const diskFonts: FontSource = async (file) => {
  const p = join(fontDir, file);
  if (!existsSync(p))
    throw new Error(
      `Font ${file} is missing from ${fontDir}: run \`bun run fonts\``,
    );
  const bytes = await Bun.file(p).arrayBuffer();
  return bytes;
};

export async function compileDeck(name: string) {
  const bytes = new Uint8Array(
    await Bun.file(join(import.meta.dir, "decks", name)).arrayBuffer(),
  );
  return compilePptx(bytes, { parseXml, fonts: diskFonts });
}
