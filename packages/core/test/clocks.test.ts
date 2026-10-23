import { describe, expect, test } from "bun:test";
import { elapsed, formatDuration, replay } from "../src/index.ts";
import { CHAIR, FACILITATOR, Harness, member } from "./harness.ts";

describe("clocks", () => {
  test("meeting, item and speaker clocks all stop for a recess", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    const itemId = h.item();
    h.run(CHAIR, { type: "meeting.start" });
    h.request(ana);
    h.run(FACILITATOR, { type: "floor.give" });
    h.tick(10_000);
    h.run(FACILITATOR, { type: "meeting.recess" });
    h.tick(60_000); // Recess time counts for nothing.
    h.run(FACILITATOR, { type: "meeting.resume" });
    h.tick(5_000);

    const speaker = Object.values(h.state.stack).find(
      (e) => e.status === "speaking",
    )!;
    expect(elapsed(h.state.clock, h.now)).toBe(15_000);
    expect(elapsed(h.state.agenda[itemId]!.clock, h.now)).toBe(15_000);
    expect(elapsed(speaker.clock, h.now)).toBe(15_000);
  });

  test("clocks don't run before the meeting starts", () => {
    const h = new Harness();
    const itemId = h.item();
    h.tick(10_000);
    expect(elapsed(h.state.agenda[itemId]!.clock, h.now)).toBe(0);
    h.run(CHAIR, { type: "meeting.start" });
    h.tick(1_000);
    expect(elapsed(h.state.agenda[itemId]!.clock, h.now)).toBe(1_000);
  });

  test("pausing a speaker stops only their clock", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    const itemId = h.item();
    h.run(CHAIR, { type: "meeting.start" });
    h.request(ana);
    h.run(FACILITATOR, { type: "floor.give" });
    h.tick(3_000);
    h.run(FACILITATOR, { type: "floor.pause" });
    h.tick(20_000);
    h.run(FACILITATOR, { type: "floor.resume" });
    h.tick(2_000);
    const speaker = Object.values(h.state.stack).find(
      (e) => e.status === "speaking",
    )!;
    expect(elapsed(speaker.clock, h.now)).toBe(5_000);
    expect(elapsed(h.state.agenda[itemId]!.clock, h.now)).toBe(25_000);
  });

  test("moving to another item ends the floor and the old item's clock", () => {
    const h = new Harness();
    const ana = h.person("Ana");
    const first = h.item("First");
    h.run(CHAIR, { type: "meeting.start" });
    h.request(ana);
    h.run(FACILITATOR, { type: "floor.give" });
    h.tick(4_000);
    const second = h.item("Second");
    h.tick(4_000);
    expect(h.state.agenda[first]!.status).toBe("done");
    expect(elapsed(h.state.agenda[first]!.clock, h.now)).toBe(4_000);
    expect(elapsed(h.state.agenda[second]!.clock, h.now)).toBe(4_000);
    expect(Object.values(h.state.stack).every((e) => e.status === "done")).toBe(
      true,
    );
  });

  test("countdown timers run independently of the session", () => {
    const h = new Harness();
    const [timerId] = h.run(FACILITATOR, {
      type: "timer.create",
      label: "Breakout",
      durationMs: 600_000,
      start: true,
    });
    h.tick(30_000);
    h.run(FACILITATOR, { type: "timer.pause", id: timerId! });
    h.tick(30_000);
    expect(elapsed(h.state.timers[timerId!]!.clock, h.now)).toBe(30_000);
  });

  test("formatDuration", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65_999)).toBe("1:05");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
    expect(formatDuration(-5_000)).toBe("-0:05");
  });
});

describe("ELMO", () => {
  test("members raise and lower it once each; officers clear it", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    const itemId = h.item();
    h.run(member(ana!), { type: "elmo.raise" });
    h.run(member(ben!), { type: "elmo.raise" });
    expect(h.try(member(ana!), { type: "elmo.raise" }).ok).toBe(false);
    expect(Object.keys(h.state.elmo[itemId]!)).toHaveLength(2);
    h.run(member(ben!), { type: "elmo.lower" });
    expect(Object.keys(h.state.elmo[itemId]!)).toEqual([ana!]);
    h.run(FACILITATOR, { type: "elmo.clear" });
    expect(h.state.elmo[itemId]).toEqual({});
  });
});

describe("replay", () => {
  test("folding the recorded log reproduces the live state exactly", () => {
    const h = new Harness();
    const [ana, ben] = ["Ana", "Ben"].map((n) => h.person(n));
    h.item();
    h.run(CHAIR, { type: "meeting.start" });
    h.request(ana!);
    h.request(ben!, "point_of_order");
    h.run(FACILITATOR, { type: "floor.give" });
    h.tick(1_000);
    h.run(FACILITATOR, { type: "meeting.recess" });
    h.run(member(ana!), { type: "elmo.raise" });
    expect(replay(h.log)).toEqual(h.state);
    // ...and survives a round trip through JSON, which is how it's stored.
    expect(replay(JSON.parse(JSON.stringify(h.log)))).toEqual(h.state);
  });
});
