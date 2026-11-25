import { describe, expect, test } from "bun:test";
import {
  MOTION_KINDS,
  MOTION_RULES,
  motionOptions,
  replay,
  topMotion,
  viewFor,
  NO_EPHEMERAL,
  type Motion,
  type MotionKind,
} from "../src/index.ts";
import { CHAIR, FACILITATOR, Harness, member } from "./harness.ts";

/** A meeting in session on one agenda item. */
function meeting() {
  const h = new Harness();
  h.run(CHAIR, { type: "meeting.start" });
  h.item("New business");
  return h;
}

const make = (h: Harness, kind: MotionKind, extra: object = {}) =>
  h.run(FACILITATOR, { type: "motion.make", kind, ...extra })[0]!;
const second = (h: Harness, motionId: string) =>
  h.run(FACILITATOR, { type: "motion.second", motionId });
const decide = (
  h: Harness,
  motionId: string,
  outcome: "adopted" | "lost",
  extra: object = {},
) => h.run(FACILITATOR, { type: "motion.decide", motionId, outcome, ...extra });
const undo = (h: Harness) =>
  h.run(FACILITATOR, {
    type: "motion.undo",
    step: h.state.motions.steps.length,
  });

/** Makes and seconds a motion (if it needs one), so it's on the floor. */
function moved(h: Harness, kind: MotionKind, extra: object = {}) {
  const id = make(h, kind, extra);
  if (MOTION_RULES[kind].second) second(h, id);
  return id;
}

const motion = (h: Harness, id: string): Motion => h.state.motions.byId[id]!;
const pendingKinds = (h: Harness) =>
  h.state.motions.pending.map((id) => motion(h, id).kind);
const refusal = (h: Harness, input: object) => {
  const r = h.try(FACILITATOR, input);
  if (r.ok) throw new Error(`Expected a refusal for ${JSON.stringify(input)}`);
  return r.error;
};

describe("a main motion's life", () => {
  test("made, seconded, put, adopted", () => {
    const h = meeting();
    const id = make(h, "main", {
      text: "Endorse the rent strike",
      mover: "Ana",
    });
    expect(motion(h, id)).toMatchObject({
      status: "awaiting_second",
      text: "Endorse the rent strike",
      mover: "Ana",
      itemId: h.state.currentItemId,
      threshold: "majority",
      debatable: true,
    });
    second(h, id);
    expect(motion(h, id).status).toBe("pending");
    h.run(FACILITATOR, { type: "motion.put", motionId: id });
    expect(motion(h, id).status).toBe("voting");
    decide(h, id, "adopted");
    expect(motion(h, id)).toMatchObject({
      status: "done",
      outcome: "adopted",
      method: "voice",
    });
    expect(h.state.motions.pending).toEqual([]);
  });

  test("can be decided straight from debate, without a separate put", () => {
    const h = meeting();
    const id = moved(h, "main", { text: "Buy a banner" });
    decide(h, id, "lost", { method: "hands" });
    expect(motion(h, id)).toMatchObject({ outcome: "lost", method: "hands" });
  });

  test("with no second it dies", () => {
    const h = meeting();
    const id = make(h, "main", { text: "Rename the chapter" });
    h.run(FACILITATOR, {
      type: "motion.drop",
      motionId: id,
      outcome: "not_seconded",
    });
    expect(motion(h, id)).toMatchObject({
      status: "done",
      outcome: "not_seconded",
    });
    expect(h.state.motions.pending).toEqual([]);
  });

  test("needs a second before anything else", () => {
    const h = meeting();
    const id = make(h, "main", { text: "Buy a banner" });
    expect(refusal(h, { type: "motion.put", motionId: id })).toMatch(/second/i);
    expect(refusal(h, { type: "motion.make", kind: "adjourn" })).toMatch(
      /second/i,
    );
  });

  test("needs words", () => {
    const h = meeting();
    expect(refusal(h, { type: "motion.make", kind: "main" })).toMatch(
      /wording/i,
    );
  });

  test("only while the meeting is in session", () => {
    const h = new Harness();
    expect(
      refusal(h, { type: "motion.make", kind: "main", text: "Anything" }),
    ).toMatch(/in session/i);
  });

  test("members can't record motions", () => {
    const h = meeting();
    const ana = h.person("Ana");
    const r = h.try(member(ana), {
      type: "motion.make",
      kind: "main",
      text: "x",
    });
    expect(r.ok).toBe(false);
  });

  test("the wording can be corrected while it's pending", () => {
    const h = meeting();
    const id = moved(h, "main", { text: "Endorse the rent stirke" });
    h.run(FACILITATOR, {
      type: "motion.edit",
      motionId: id,
      text: "Endorse the rent strike",
    });
    expect(motion(h, id).text).toBe("Endorse the rent strike");
  });
});

describe("precedence", () => {
  test("only one main motion at a time", () => {
    const h = meeting();
    moved(h, "main", { text: "Buy a banner" });
    expect(
      refusal(h, { type: "motion.make", kind: "main", text: "Buy two" }),
    ).toMatch(/one main motion/i);
  });

  test("subsidiary motions need a main motion", () => {
    const h = meeting();
    for (const kind of ["amend", "commit", "previous_question"] as const) {
      expect(refusal(h, { type: "motion.make", kind, text: "x" })).toMatch(
        /no motion/i,
      );
    }
    // Privileged motions are in order with nothing pending.
    moved(h, "recess");
    expect(pendingKinds(h)).toEqual(["recess"]);
  });

  test("a motion must outrank the one immediately pending", () => {
    const h = meeting();
    moved(h, "main", { text: "Buy a banner" });
    moved(h, "lay_on_table");
    expect(
      refusal(h, { type: "motion.make", kind: "commit", text: "To comms" }),
    ).toMatch(/outrank/i);
    moved(h, "adjourn");
    expect(pendingKinds(h)).toEqual(["main", "lay_on_table", "adjourn"]);
    expect(refusal(h, { type: "motion.make", kind: "recess" })).toMatch(
      /outrank/i,
    );
  });

  test("no new motion while a vote is under way", () => {
    const h = meeting();
    const id = moved(h, "main", { text: "Buy a banner" });
    h.run(FACILITATOR, { type: "motion.put", motionId: id });
    expect(refusal(h, { type: "motion.make", kind: "adjourn" })).toMatch(
      /vote/i,
    );
  });

  test("deciding the top motion returns the floor to the one beneath", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const commit = moved(h, "commit", { text: "To the comms committee" });
    expect(topMotion(h.state)?.id).toBe(commit);
    decide(h, commit, "lost");
    expect(topMotion(h.state)?.id).toBe(main);
    expect(motion(h, main).status).toBe("pending");
  });
});

describe("amendments", () => {
  test("two levels, no third", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const primary = moved(h, "amend", {
      text: "Insert 'red' before 'banner'",
      newText: "Buy a red banner",
    });
    const secondary = moved(h, "amend", {
      text: "Strike 'red', insert 'green'",
      newText: "Insert 'green' before 'banner'",
    });
    expect(motion(h, primary).appliesTo).toBe(main);
    expect(motion(h, secondary).appliesTo).toBe(primary);
    expect(
      refusal(h, { type: "motion.make", kind: "amend", text: "And blue" }),
    ).toMatch(/can't be amended/i);
  });

  test("adopting an amendment rewords what it amends", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const primary = moved(h, "amend", {
      text: "Insert 'red' before 'banner'",
      newText: "Buy a red banner",
    });
    const secondary = moved(h, "amend", {
      text: "Strike 'red', insert 'green'",
      newText: "Insert 'green' before 'banner'",
    });
    decide(h, secondary, "adopted");
    expect(motion(h, primary).text).toBe("Insert 'green' before 'banner'");
    // The main motion's resulting wording is no longer known.
    expect(motion(h, primary).newText).toBeNull();
    h.run(FACILITATOR, {
      type: "motion.edit",
      motionId: primary,
      newText: "Buy a green banner",
    });
    decide(h, primary, "adopted");
    expect(motion(h, main).text).toBe("Buy a green banner");
    expect(topMotion(h.state)?.id).toBe(main);
  });

  test("an amendment without the resulting wording leaves the text as it was", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const amend = moved(h, "amend", { text: "Add 'by May'" });
    decide(h, amend, "adopted");
    expect(motion(h, main).text).toBe("Buy a banner");
  });

  test("motions that can't be amended", () => {
    const h = meeting();
    moved(h, "main", { text: "Buy a banner" });
    moved(h, "previous_question");
    expect(
      refusal(h, { type: "motion.make", kind: "amend", text: "x" }),
    ).toMatch(/can't be amended/i);
  });
});

describe("subsidiary motions do what they say", () => {
  test("the previous question takes two-thirds and goes straight to the vote", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const pq = moved(h, "previous_question");
    expect(motion(h, pq)).toMatchObject({
      threshold: "two_thirds",
      debatable: false,
      appliesTo: main,
    });
    decide(h, pq, "adopted");
    expect(motion(h, main)).toMatchObject({
      status: "voting",
      debateClosed: true,
    });
  });

  test("a failed previous question leaves debate open", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    decide(h, moved(h, "previous_question"), "lost");
    expect(motion(h, main)).toMatchObject({
      status: "pending",
      debateClosed: false,
    });
  });

  test.each([
    ["postpone_definitely", "postponed"],
    ["commit", "referred"],
    ["lay_on_table", "tabled"],
    ["postpone_indefinitely", "killed"],
  ] as const)(
    "%s carries off the main motion and its amendments",
    (kind, outcome) => {
      const h = meeting();
      const main = moved(h, "main", { text: "Buy a banner" });
      const amend =
        kind === "postpone_indefinitely"
          ? null
          : moved(h, "amend", { text: "Make it red" });
      const sub = moved(h, kind, { text: "x" });
      decide(h, sub, "adopted");
      expect(h.state.motions.pending).toEqual([]);
      expect(motion(h, main)).toMatchObject({ outcome, disposedBy: sub });
      if (amend)
        expect(motion(h, amend)).toMatchObject({ outcome, disposedBy: sub });
      expect(motion(h, sub).outcome).toBe("adopted");
    },
  );

  test("withdrawing the main motion takes its amendments with it", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const amend = moved(h, "amend", { text: "Make it red" });
    h.run(FACILITATOR, {
      type: "motion.drop",
      motionId: main,
      outcome: "withdrawn",
    });
    expect(h.state.motions.pending).toEqual([]);
    expect(motion(h, amend)).toMatchObject({
      outcome: "withdrawn",
      disposedBy: main,
    });
  });
});

describe("how it was decided", () => {
  test("things the chair rules on need no second and no vote", () => {
    const h = meeting();
    const id = make(h, "question_of_privilege", { text: "It's too cold" });
    expect(motion(h, id)).toMatchObject({ status: "pending", threshold: null });
    expect(refusal(h, { type: "motion.put", motionId: id })).toMatch(
      /chair rules/i,
    );
    expect(
      refusal(h, {
        type: "motion.decide",
        motionId: id,
        outcome: "adopted",
        method: "voice",
      }),
    ).toMatch(/chair rules/i);
    decide(h, id, "adopted");
    expect(motion(h, id).method).toBe("chair");
  });

  test("unanimous consent only adopts", () => {
    const h = meeting();
    const id = moved(h, "main", { text: "Approve the minutes" });
    expect(
      refusal(h, {
        type: "motion.decide",
        motionId: id,
        outcome: "lost",
        method: "unanimous_consent",
      }),
    ).toMatch(/unanimous consent/i);
    decide(h, id, "adopted", { method: "unanimous_consent" });
    expect(motion(h, id).outcome).toBe("adopted");
  });

  test("a vote taken in the app must agree with the outcome", () => {
    const h = meeting();
    const ana = h.person("Ana");
    h.run(FACILITATOR, {
      type: "participant.credential",
      id: ana,
      voting: true,
    });
    const id = moved(h, "main", { text: "Buy a banner" });
    const voteId = h.run(CHAIR, {
      type: "vote.open",
      question: "Buy a banner",
    })[0]!;
    const decideWithVote = { type: "motion.decide", motionId: id, voteId };
    expect(refusal(h, { ...decideWithVote, outcome: "adopted" })).toMatch(
      /still open/i,
    );
    h.run(member(ana), { type: "vote.cast", voteId, choice: "no" });
    h.run(CHAIR, { type: "vote.close", voteId });
    expect(refusal(h, { ...decideWithVote, outcome: "adopted" })).toMatch(
      /failed/i,
    );
    decide(h, id, "lost", { voteId });
    expect(motion(h, id)).toMatchObject({ method: "app", voteId });
  });

  test("a vote counted at the wrong threshold can't decide it", () => {
    const h = meeting();
    const ana = h.person("Ana");
    h.run(FACILITATOR, {
      type: "participant.credential",
      id: ana,
      voting: true,
    });
    moved(h, "main", { text: "Buy a banner" });
    const pq = moved(h, "previous_question");
    const voteId = h.run(CHAIR, {
      type: "vote.open",
      question: "Close debate",
    })[0]!;
    h.run(member(ana), { type: "vote.cast", voteId, choice: "yes" });
    h.run(CHAIR, { type: "vote.close", voteId });
    expect(
      refusal(h, {
        type: "motion.decide",
        motionId: pq,
        outcome: "adopted",
        voteId,
      }),
    ).toMatch(/two-thirds/i);
  });
});

describe("take back", () => {
  test("walks back one step at a time, to an empty floor", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const amend = moved(h, "amend", { text: "Make it red" });
    decide(h, amend, "adopted");
    undo(h); // the decision
    expect(motion(h, amend).status).toBe("pending");
    expect(topMotion(h.state)?.id).toBe(amend);
    undo(h); // the amendment's second
    expect(motion(h, amend).status).toBe("awaiting_second");
    undo(h); // the amendment
    expect(h.state.motions.byId[amend]).toBeUndefined();
    expect(h.state.motions.pending).toEqual([main]);
    undo(h); // the main motion's second
    undo(h); // the main motion
    expect(h.state.motions.pending).toEqual([]);
    expect(h.state.motions.order).toEqual([]);
    expect(refusal(h, { type: "motion.undo", step: 0 })).toMatch(
      /nothing to take back/i,
    );
  });

  test("a stale take-back is refused, so two clerks can't undo twice", () => {
    const h = meeting();
    moved(h, "main", { text: "Buy a banner" });
    const step = h.state.motions.steps.length;
    h.run(FACILITATOR, { type: "motion.undo", step });
    expect(refusal(h, { type: "motion.undo", step })).toMatch(/changed/i);
  });

  test("taking back a carried-off motion restores the whole stack", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    const amend = moved(h, "amend", { text: "Make it red" });
    const table = moved(h, "lay_on_table");
    decide(h, table, "adopted");
    undo(h);
    expect(h.state.motions.pending).toEqual([main, amend, table]);
    expect(motion(h, main).outcome).toBeNull();
  });

  test("the log replays to the same state, take-backs included", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    moved(h, "amend", { text: "Make it red" });
    undo(h); // its second
    undo(h); // the amendment
    decide(h, main, "adopted");
    expect(replay(h.log)).toEqual(h.state);
  });
});

describe("the steps on offer", () => {
  /** Runs every option offered; each must be accepted. */
  function everyOptionWorks(h: Harness) {
    for (const option of motionOptions(h.state)) {
      const copy = h.fork();
      const input =
        option.kind === "make"
          ? {
              type: "motion.make",
              kind: option.motion,
              ...(option.needsText ? { text: "Some words" } : {}),
            }
          : option.command;
      const r = copy.try(FACILITATOR, input);
      expect({ option: option.label, ok: r.ok }).toEqual({
        option: option.label,
        ok: true,
      });
    }
  }

  /** Every motion kind not offered must be refused. */
  function nothingElseWorks(h: Harness) {
    const offered = new Set(
      motionOptions(h.state).flatMap((o) =>
        o.kind === "make" ? [o.motion] : [],
      ),
    );
    for (const kind of MOTION_KINDS) {
      if (offered.has(kind)) continue;
      const r = h.try(FACILITATOR, {
        type: "motion.make",
        kind,
        text: "Some words",
      });
      expect({ kind, ok: r.ok }).toEqual({ kind, ok: false });
    }
  }

  const check = (h: Harness) => {
    everyOptionWorks(h);
    nothingElseWorks(h);
  };

  test("offers exactly what decide accepts, at each point of a meeting", () => {
    const h = meeting();
    check(h);
    const labels = () => motionOptions(h.state).map((o) => o.label);
    expect(labels()).toContain("Main motion");
    expect(labels()).not.toContain("Amend");

    const main = make(h, "main", { text: "Buy a banner" });
    check(h);
    expect(labels()).toEqual(
      expect.arrayContaining(["Seconded", "No second", "Take back"]),
    );
    second(h, main);
    check(h);
    expect(labels()).toEqual(
      expect.arrayContaining(["Amend", "Adopted", "Lost", "Put to a vote"]),
    );

    moved(h, "amend", { text: "Make it red" });
    moved(h, "amend", { text: "Make it green" });
    check(h);
    expect(labels()).not.toContain("Amend");

    moved(h, "previous_question");
    check(h);
    moved(h, "fix_time_to_adjourn", { text: "9 PM" });
    check(h);
    h.run(FACILITATOR, {
      type: "motion.put",
      motionId: topMotion(h.state)!.id,
    });
    check(h);
  });

  test("option commands run in a copy don't touch the original", () => {
    const h = meeting();
    make(h, "main", { text: "Buy a banner" });
    const before = h.state;
    const logged = h.log.length;
    everyOptionWorks(h);
    expect(h.state).toBe(before);
    expect(h.log.length).toBe(logged);
  });
});

describe("what people see", () => {
  test("everyone sees the pending motions and what was decided", () => {
    const h = meeting();
    const main = moved(h, "main", { text: "Buy a banner" });
    moved(h, "amend", { text: "Make it red", newText: "Buy a red banner" });
    const view = viewFor(h.state, { kind: "display" }, NO_EPHEMERAL);
    expect(view.motions.pending.map((m) => m.label)).toEqual([
      "Main motion",
      "Amend",
    ]);
    expect(view.motions.pending[0]!.id).toBe(main);
    expect(view.motions.lastStep?.label).toMatch(/seconded/i);
    expect(view.officer).toBeNull();
  });

  test("officers also get the steps on offer", () => {
    const h = meeting();
    const view = viewFor(
      h.state,
      { kind: "officer", deviceId: "d", name: "Clerk", role: "facilitator" },
      NO_EPHEMERAL,
    );
    expect(view.officer?.motionOptions.length).toBeGreaterThan(0);
  });
});
