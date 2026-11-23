import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { packDeck } from "@meeting/slideshow/bundle";
import { DECK_FORMAT, type CompiledDeck } from "@meeting/slideshow/format";
import { bootTracked, Client, joinAs, pairChair } from "./helpers.ts";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"/>';

/** A small compiled deck, as the browser would upload it. */
function bundle() {
  const slide = (n: number, steps: number): CompiledDeck["slides"][number] => ({
    id: `slide${n}`,
    name: `Slide ${n}`,
    hidden: false,
    notes: n === 1 ? "Private speaker note" : "",
    master: "m1",
    showMasterShapes: true,
    background: { color: "#FFFFFF" },
    layers: [{ kind: "static", file: `layers/slide${n}-0.svg` }],
    steps,
    triggers: [],
  });
  const deck: CompiledDeck = {
    format: DECK_FORMAT,
    compiler: "test",
    width: 9144000,
    height: 5143500,
    slides: [slide(1, 0), slide(2, 3)],
    masters: { m1: { layers: [{ file: "layers/m1.svg" }] } },
    fonts: [],
    warnings: [],
  };
  const files = new Map<string, string>([
    ["layers/m1.svg", svg],
    ["layers/slide1-0.svg", svg],
    ["layers/slide2-0.svg", svg],
  ]);
  return packDeck(
    { title: "Basics", fileName: "basics.pptx", itemId: null },
    deck,
    files,
    { name: "basics.pptx", bytes: new Uint8Array([1, 2, 3]) },
  );
}

const upload = (base: string, token: string | null, body: Uint8Array) =>
  fetch(`${base}/api/decks`, {
    method: "POST",
    headers: {
      "content-type": "application/zip",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body,
  });

describe("slide decks", () => {
  test("an officer uploads a compiled deck; anyone fetches its slides, not its notes or source", async () => {
    const { base, dataDir, app } = bootTracked();
    const chair = await pairChair(base);
    const bytes = bundle();

    expect((await upload(base, null, bytes)).status).toBe(401);
    const res = await upload(base, chair, bytes);
    expect(res.status).toBe(200);
    const { deckId } = (await res.json()) as { deckId: string };

    const deck = app.hub.state.decks[deckId]!;
    expect(deck.title).toBe("Basics");
    expect(deck.slides.map((s) => s.steps)).toEqual([0, 3]);

    const publicDeck = (await (
      await fetch(`${base}/api/decks/${deckId}/deck.json`)
    ).json()) as CompiledDeck;
    expect(publicDeck.slides[0]!.notes).toBe("");
    const layer = await fetch(
      `${base}/api/decks/${deckId}/${publicDeck.slides[1]!.layers[0]!.file}`,
    );
    expect(layer.headers.get("content-type")).toBe("image/svg+xml");
    expect((await layer.text()).startsWith("<svg")).toBe(true);
    expect(
      (await fetch(`${base}/api/decks/${deckId}/source/basics.pptx`)).status,
    ).toBe(404);
    expect(
      (await fetch(`${base}/api/decks/${deckId}/..%2F..%2Fhost.sqlite`)).status,
    ).toBe(404);

    // Notes: officers and the deck's presenter.
    expect((await fetch(`${base}/api/decks/${deckId}/notes`)).status).toBe(403);
    const notes = await fetch(`${base}/api/decks/${deckId}/notes`, {
      headers: { authorization: `Bearer ${chair}` },
    });
    expect(((await notes.json()) as string[])[0]).toBe("Private speaker note");
    const ana = await joinAs(base, "Ana");
    expect(
      (
        await fetch(`${base}/api/decks/${deckId}/notes`, {
          headers: { authorization: `Bearer ${ana}` },
        })
      ).status,
    ).toBe(403);

    // Removing the deck removes its files.
    const dir = join(dataDir, "decks", app.hub.state.id, deckId);
    expect(existsSync(dir)).toBe(true);
    const client = await Client.connect(base, chair);
    expect((await client.run({ type: "deck.remove", deckId })).ok).toBe(true);
    expect(existsSync(dir)).toBe(false);
    client.ws.close();
  });

  test("a bundle that isn't one is refused and leaves nothing behind", async () => {
    const { base, app } = bootTracked();
    const chair = await pairChair(base);
    const res = await upload(base, chair, new Uint8Array([80, 75, 3, 4, 0, 0]));
    expect(res.status).toBe(400);
    expect(Object.keys(app.hub.state.decks)).toEqual([]);
  });
});
