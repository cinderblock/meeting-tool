import { describe, expect, test } from "bun:test";
import { CHAIR, FACILITATOR, Harness, member } from "./harness.ts";

/** Gives the floor to whoever is next, then ends their turn. */
function speakNext(h: Harness) {
  h.run(FACILITATOR, { type: "floor.give" });
  h.tick(30_000);
  h.run(FACILITATOR, { type: "floor.end" });
}

describe("speaking order", () => {
  test("first come, first served when nobody has spoken", () => {
    const h = new Harness();
    const [ana, ben, cai] = ["Ana", "Ben", "Cai"].map((n) => h.person(n));
    h.item();
    h.request(ana!);
    h.tick(1);
    h.request(ben!);
    h.tick(1);
    h.request(cai!);
    expect(h.order()).toEqual(["Ana", "Ben", "Cai"]);
  });

  test("someone who hasn't spoken on this item goes ahead of someone who has", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    h.item();
    h.request(ana!);
    speakNext(h); // Ana speaks.
    h.request(ana!);
    h.tick(1);
    h.request(ben!); // Requested after Ana, but hasn't spoken.
    expect(h.order()).toEqual(["Ben", "Ana"]);
  });

  test("speeches earlier in the meeting count, after this item's count", () => {
    const h = new Harness();
    const [ana, ben, cai] = ["Ana", "Ben", "Cai"].map((n) => h.person(n));
    h.item("First");
    h.request(ana!);
    speakNext(h);
    h.request(ana!); // Ana: 2 speeches this meeting by the end.
    speakNext(h);
    h.request(ben!);
    speakNext(h); // Ben: 1.

    h.item("Second");
    h.request(ana!);
    h.tick(1);
    h.request(ben!);
    h.tick(1);
    h.request(cai!);
    // Nobody has spoken on "Second": fewest speeches in the meeting first.
    expect(h.order()).toEqual(["Cai", "Ben", "Ana"]);
  });

  test("the tiers are configurable", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    h.run(CHAIR, {
      type: "meeting.configure",
      config: { progressiveTiers: [] },
    });
    h.item();
    h.request(ana!);
    speakNext(h);
    h.request(ana!);
    h.tick(1);
    h.request(ben!);
    expect(h.order()).toEqual(["Ana", "Ben"]); // Pure first come, first served.
  });

  test("interrupts jump the queue, in their own order", () => {
    const h = new Harness();
    const [ana, ben, cai, dee] = ["Ana", "Ben", "Cai", "Dee"].map((n) =>
      h.person(n),
    );
    h.item();
    h.request(ana!);
    h.tick(1);
    h.request(ben!, "clarifying_question");
    h.tick(1);
    h.request(cai!, "point_of_information");
    h.tick(1);
    h.request(dee!, "point_of_order");
    expect(h.order()).toEqual(["Dee", "Cai", "Ben", "Ana"]);
  });

  test("chair moves are explicit and ordered by when they were made", () => {
    const h = new Harness();
    const [ana, ben, cai, dee] = ["Ana", "Ben", "Cai", "Dee"].map((n) =>
      h.person(n),
    );
    h.item();
    const ids = [ana, ben, cai, dee].map((p) => {
      h.tick(1);
      return h.request(p!);
    });
    h.run(FACILITATOR, { type: "stack.move", entryId: ids[3], to: "next" });
    h.tick(1);
    h.run(FACILITATOR, { type: "stack.move", entryId: ids[2], to: "next" });
    h.run(FACILITATOR, { type: "stack.move", entryId: ids[0], to: "back" });
    expect(h.order()).toEqual(["Dee", "Cai", "Ben", "Ana"]);

    h.run(FACILITATOR, { type: "stack.move", entryId: ids[0], to: null });
    expect(h.order()).toEqual(["Dee", "Cai", "Ana", "Ben"]);
  });

  test("self-declared priority applies only when enabled, and only in memory", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    h.run(CHAIR, {
      type: "meeting.configure",
      config: {
        progressiveTiers: [
          "first_on_item",
          "self_priority",
          "fewer_in_meeting",
        ],
      },
    });
    h.item();
    h.request(ana!);
    h.tick(1);
    const benEntry = h.request(ben!, "speak", { selfPriority: true });
    // The server records the flag in `ephemeral`; the event log never sees it.
    h.ephemeral.selfPriority.add(benEntry);
    expect(JSON.stringify(h.log)).not.toContain('"selfPriority"');
    expect(JSON.stringify(h.state)).not.toContain('"selfPriority"');

    expect(h.order()).toEqual(["Ana", "Ben"]); // Not enabled yet.
    h.run(CHAIR, {
      type: "meeting.configure",
      config: { selfPriorityEnabled: true },
    });
    expect(h.order()).toEqual(["Ben", "Ana"]);
  });

  test("debate mode alternates stances when it can", () => {
    const h = new Harness();
    const people = ["Ana", "Ben", "Cai", "Dee", "Eve"].map((n) => h.person(n));
    const itemId = h.item();
    h.run(CHAIR, {
      type: "agenda.update",
      id: itemId,
      changes: { debateMode: true },
    });
    const stances = ["for", "for", "for", "against", "against"];
    people.forEach((p, i) => {
      h.tick(1);
      h.request(p!, "speak", { stance: stances[i] });
    });
    expect(h.order()).toEqual(["Ana", "Dee", "Ben", "Eve", "Cai"]);

    speakNext(h); // Ana (for) speaks; "against" is due next.
    expect(h.order()).toEqual(["Dee", "Ben", "Eve", "Cai"]);
  });

  test("floor.give with no entry takes the head of the computed order", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    h.item();
    h.request(ana!);
    h.tick(1);
    h.request(ben!, "point_of_order");
    h.run(FACILITATOR, { type: "floor.give" });
    const speaking = Object.values(h.state.stack).find(
      (e) => e.status === "speaking",
    );
    expect(h.state.participants[speaking!.participantId]!.name).toBe("Ben");
  });
});

describe("stack rules", () => {
  test("one waiting request of each kind per person", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    h.item();
    h.request(ana);
    expect(
      h.try(member(ana), { type: "stack.request", kind: "speak" }),
    ).toEqual({
      ok: false,
      error: "You're already on the stack for that.",
    });
    // A point of order is a different kind, so it's allowed.
    expect(
      h.try(member(ana), { type: "stack.request", kind: "point_of_order" }).ok,
    ).toBe(true);
  });

  test("members can't act for anyone else", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    h.item();
    const benEntry = h.request(ben!);
    expect(
      h.try(member(ana!), {
        type: "stack.request",
        kind: "speak",
        participantId: ben,
      }).ok,
    ).toBe(false);
    expect(
      h.try(member(ana!), { type: "stack.withdraw", entryId: benEntry }).ok,
    ).toBe(false);
    expect(h.try(member(ana!), { type: "floor.give" }).ok).toBe(false);
  });

  test("a closed stack refuses members but not officers", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    const itemId = h.item();
    h.run(FACILITATOR, { type: "stack.close", itemId });
    expect(
      h.try(member(ana), { type: "stack.request", kind: "speak" }).ok,
    ).toBe(false);
    expect(
      h.try(FACILITATOR, {
        type: "stack.request",
        kind: "speak",
        participantId: ana,
      }).ok,
    ).toBe(true);
  });

  test("facilitators can't configure the meeting", () => {
    const h = new Harness();
    expect(
      h.try(FACILITATOR, {
        type: "meeting.configure",
        config: { speakerLimitMs: 1 },
      }),
    ).toEqual({ ok: false, error: "Only the chair can do that." });
  });

  test("removing a participant takes them off the stack", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    h.item();
    h.request(ana);
    h.run(FACILITATOR, { type: "participant.remove", id: ana });
    expect(h.order()).toEqual([]);
    expect(
      h.try(member(ana), { type: "stack.request", kind: "speak" }).ok,
    ).toBe(false);
  });

  test("a finished speaker can be put back on the stack", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    h.item();
    const entry = h.request(ana);
    speakNext(h);
    expect(h.order()).toEqual([]);
    h.run(FACILITATOR, { type: "stack.requeue", entryId: entry });
    expect(h.order()).toEqual(["Ana"]);
  });

  test("officers can add a walk-in and queue them in one command", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    h.item();
    h.run(FACILITATOR, {
      type: "stack.request",
      kind: "speak",
      newParticipant: { name: "Rosa", location: "remote" },
    });
    expect(h.order()).toEqual(["Rosa"]);
    expect(Object.values(h.state.participants).map((p) => p.name)).toContain(
      "Rosa",
    );
    // Members can't, and the two ways of naming someone can't be mixed.
    expect(
      h.try(member(ana), {
        type: "stack.request",
        kind: "speak",
        newParticipant: { name: "Sock puppet", location: "room" },
      }),
    ).toEqual({ ok: false, error: "Only officers can add people." });
    expect(
      h.try(FACILITATOR, {
        type: "stack.request",
        kind: "speak",
        participantId: ana,
        newParticipant: { name: "Both", location: "room" },
      }).ok,
    ).toBe(false);
  });

  test("malformed commands are rejected before they reach the rules", () => {
    const h = new Harness();
    expect(h.try(CHAIR, { type: "agenda.add", title: "" }).ok).toBe(false);
    expect(h.try(CHAIR, { type: "agenda.add", title: "x", sneaky: 1 }).ok).toBe(
      false,
    );
    expect(h.try(CHAIR, { type: "no.such.command" }).ok).toBe(false);
    expect(h.try(CHAIR, null).ok).toBe(false);
  });
});
