import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, test } from "bun:test";
import { compilePptx } from "../src/index.ts";

const parseXml = (text: string) =>
  new DOMParser().parseFromString(
    text,
    "application/xml",
  ) as unknown as Document;

async function compileDeck(name: string) {
  const bytes = new Uint8Array(
    await Bun.file(new URL(`./decks/${name}`, import.meta.url)).arrayBuffer(),
  );
  return compilePptx(bytes, { parseXml });
}

describe("basics.pptx (made in PowerPoint by decks/make-basics.ps1)", async () => {
  const { deck, files } = await compileDeck("basics.pptx");

  test("slides, size and transitions", () => {
    expect(deck.width).toBe(9144000);
    expect(deck.height).toBe(5143500);
    expect(deck.slides.map((s) => s.transition?.type)).toEqual([
      "Fade",
      "PushWipe",
      "BarWipe",
      undefined,
      undefined,
      "Fade",
    ]);
    expect(deck.slides[5]!.transition?.subtype).toBe("Morph");
    expect(deck.slides[0]!.transition?.durationMs).toBe(2000);
  });

  test("build steps count clicks, not effects", () => {
    expect(deck.slides.map((s) => s.steps)).toEqual([0, 3, 2, 0, 0, 0]);
  });

  test("a paragraph build splits the body into a layer per paragraph", () => {
    const layers = deck.slides[1]!.layers;
    const animated = layers
      .filter((l) => l.kind === "animated")
      .map((l) => l.kind === "animated" && l.target);
    expect(animated).toEqual(["s3.p0", "s3.p1", "s3.p2", "s3.p3", "s4"]);
    // Entrances start hidden.
    expect(
      layers
        .filter((l) => l.kind === "animated")
        .every((l) => l.kind === "animated" && !l.initVisible),
    ).toBe(true);
  });

  test("exits and emphasis start visible; the trigger is found", () => {
    const s3 = deck.slides[2]!;
    const vis = Object.fromEntries(
      s3.layers.flatMap((l) =>
        l.kind === "animated" ? [[l.target, l.initVisible]] : [],
      ),
    );
    expect(vis).toEqual({ s3: true, s4: true, s5: false, s6: true, s8: false });
    expect(s3.triggers.map((t) => t.shape)).toEqual(["s7"]);
  });

  test("every layer the deck names exists", () => {
    const named = deck.slides.flatMap((s) => [
      ...s.layers.map((l) => l.file),
      ...("layer" in s.background ? [s.background.layer.file] : []),
    ]);
    for (const m of Object.values(deck.masters))
      named.push(...m.layers.map((l) => l.file));
    for (const f of named) expect(files.has(f)).toBe(true);
  });
});
