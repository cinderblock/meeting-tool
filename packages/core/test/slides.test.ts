import { describe, expect, test } from "bun:test";
import { replay } from "../src/index.ts";
import { CHAIR, FACILITATOR, Harness, member } from "./harness.ts";

const slides = [
  { name: "Title", steps: 0, hidden: false, triggers: [] },
  {
    name: "Builds",
    steps: 2,
    hidden: false,
    triggers: [{ shape: "s7", name: "Button" }],
  },
  { name: "Backup", steps: 1, hidden: true, triggers: [] },
  { name: "End", steps: 1, hidden: false, triggers: [] },
];

function withDeck() {
  const h = new Harness();
  h.run(CHAIR, {
    type: "deck.add",
    deckId: "d1",
    title: "Budget",
    fileName: "budget.pptx",
    itemId: null,
    slides,
  });
  return h;
}

const at = (h: Harness) => {
  const p = h.state.display.presentation;
  return p && [p.slide, p.step];
};

describe("presentations", () => {
  test("next walks build steps, skips hidden slides, and ends after the last", () => {
    const h = withDeck();
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1" });
    expect(h.state.display.layout).toBe("slides");
    const next = () =>
      h.run(FACILITATOR, { type: "presentation.step", direction: "next" });
    const seen = [at(h)];
    for (let i = 0; i < 5; i++) {
      next();
      seen.push(at(h));
    }
    expect(seen).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
      [1, 2],
      [3, 0], // the hidden slide is skipped
      [3, 1],
    ]);
    next();
    expect(h.state.display.presentation).toBeNull();
    expect(h.state.display.layout).toBe("standard");
  });

  test("back undoes a step, then lands on the previous slide with its builds done", () => {
    const h = withDeck();
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1", slide: 3 });
    h.run(FACILITATOR, { type: "presentation.step", direction: "prev" });
    expect(at(h)).toEqual([1, 2]);
  });

  test("only the deck's presenter, among members, may drive it", () => {
    const h = withDeck();
    const ana = h.person("Ana");
    const ben = h.person("Ben");
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1" });
    const step = { type: "presentation.step", direction: "next" };
    expect(h.try(member(ana), step).ok).toBe(false);
    h.run(CHAIR, { type: "deck.update", deckId: "d1", presenterId: ana });
    expect(h.try(member(ana), step).ok).toBe(true);
    expect(h.try(member(ben), step).ok).toBe(false);
    // Members can't start, stop or add decks.
    expect(h.try(member(ana), { type: "presentation.stop" }).ok).toBe(false);
  });

  test("the presenter can end their deck, and their control ends with it", () => {
    const h = withDeck();
    const ana = h.person("Ana");
    h.run(CHAIR, { type: "deck.update", deckId: "d1", presenterId: ana });
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1", slide: 3 });
    const step = { type: "presentation.step", direction: "next" };
    h.run(member(ana), step); // the last build
    h.run(member(ana), step); // past the end
    expect(h.state.display.presentation).toBeNull();
    expect(h.state.decks.d1?.presenterId).toBeNull();
    // Presented again, it's the officers' until a presenter is chosen again.
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1" });
    expect(h.try(member(ana), step).ok).toBe(false);
  });

  test("an officer stopping the deck also ends the presenter's control", () => {
    const h = withDeck();
    const ana = h.person("Ana");
    h.run(CHAIR, { type: "deck.update", deckId: "d1", presenterId: ana });
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1" });
    h.run(FACILITATOR, { type: "presentation.stop" });
    expect(h.state.decks.d1?.presenterId).toBeNull();
  });

  test("triggers must be on the current slide, and each one counts", () => {
    const h = withDeck();
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1", slide: 1 });
    h.run(FACILITATOR, { type: "presentation.trigger", shape: "s7" });
    h.run(FACILITATOR, { type: "presentation.trigger", shape: "s7" });
    expect(h.state.display.presentation?.trigger).toEqual({
      shape: "s7",
      seq: 2,
    });
    h.run(FACILITATOR, { type: "presentation.step", direction: "next" });
    expect(h.state.display.presentation?.trigger).toBeNull();
    expect(
      h.try(FACILITATOR, { type: "presentation.trigger", shape: "s9" }).ok,
    ).toBe(false);
  });

  test("removing the deck being shown stops the presentation; the log replays", () => {
    const h = withDeck();
    h.run(FACILITATOR, { type: "presentation.start", deckId: "d1" });
    h.run(FACILITATOR, { type: "deck.remove", deckId: "d1" });
    expect(h.state.display.presentation).toBeNull();
    expect(h.state.display.layout).toBe("standard");
    expect(h.state.decks).toEqual({});
    const logged = h.log.map((e, seq) => ({ ...e, seq }));
    expect(replay(logged, [])).toEqual(h.state);
  });

  test("a deck's agenda item must exist, and is cleared when the item goes", () => {
    const h = new Harness();
    const item = h.run(CHAIR, {
      type: "agenda.add",
      title: "Treasurer's report",
    })[0]!;
    const add = (itemId: string | null) => ({
      type: "deck.add",
      deckId: "d1",
      title: "Report",
      fileName: "report.pdf",
      itemId,
      slides,
    });
    expect(h.try(CHAIR, add("nope")).ok).toBe(false);
    h.run(CHAIR, add(item));
    h.run(CHAIR, { type: "agenda.remove", id: item });
    expect(h.state.decks.d1?.itemId).toBeNull();
  });
});
