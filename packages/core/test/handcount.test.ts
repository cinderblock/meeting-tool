import { describe, expect, test } from "bun:test";
import { NO_EPHEMERAL, replay, viewFor, type Actor } from "../src/index.ts";
import { CHAIR, FACILITATOR, Harness, member } from "./harness.ts";

/**
 * A meeting with two rooms: Ana and Ben vote on devices in the main room, Cai
 * and Dee by hand there, and Eve by hand in the overflow room.
 */
function hybrid() {
  const h = new Harness();
  h.run(CHAIR, {
    type: "meeting.configure",
    config: { rooms: ["Main room", "Overflow"] },
  });
  const ids: Record<string, string> = {};
  for (const name of ["Ana", "Ben", "Cai", "Dee", "Eve"]) {
    ids[name] = h.person(name);
    h.run(FACILITATOR, {
      type: "participant.credential",
      id: ids[name],
      voting: true,
    });
  }
  const byHand = (name: string, room: string) =>
    h.run(FACILITATOR, {
      type: "participant.set_voting",
      id: ids[name],
      method: "hand",
      room,
    });
  byHand("Cai", "Main room");
  byHand("Dee", "Main room");
  byHand("Eve", "Overflow");
  h.run(CHAIR, { type: "meeting.start" });
  h.item("Endorsement");
  return { h, ids };
}

const open = (h: Harness, extra: object = {}) =>
  h.run(CHAIR, { type: "vote.open", question: "Endorse it", ...extra })[0]!;

const cast = (h: Harness, who: string, voteId: string, choice: string) =>
  h.try(member(who), { type: "vote.cast", voteId, choice });

function enter(
  h: Harness,
  voteId: string,
  room: string,
  tally: { yes: number; no: number; abstain: number },
  extra: { kind?: string; supersedes?: string | null; note?: string } = {},
  actor: Actor = FACILITATOR,
) {
  return h.try(actor, {
    type: "vote.hand_enter",
    voteId,
    room,
    kind: extra.kind ?? "tally",
    tally,
    supersedes: extra.supersedes ?? null,
    note: extra.note ?? "",
  });
}

const entryId = (r: ReturnType<typeof enter>) => {
  if (!r.ok) throw new Error(r.error);
  return r.ids[0]!;
};

describe("check-in method", () => {
  test("hand voters can't also vote in the app, so nobody counts twice", () => {
    const { h, ids } = hybrid();
    const vote = open(h);
    expect(cast(h, ids.Cai!, vote, "yes")).toEqual({
      ok: false,
      error: "You're voting by hand on this one; the tellers will count you.",
    });
  });

  test("switching method mid-vote applies to the next vote only", () => {
    const { h, ids } = hybrid();
    const vote = open(h);
    expect(cast(h, ids.Ana!, vote, "yes")).toMatchObject({ ok: true });
    h.run(FACILITATOR, {
      type: "participant.set_voting",
      id: ids.Ana,
      method: "hand",
      room: "Main room",
    });
    // Ana is still a device voter on this vote, so the main room's hand
    // count is still capped at its two hand voters.
    expect(
      enter(h, vote, "Main room", { yes: 3, no: 0, abstain: 0 }),
    ).toMatchObject({ ok: false });
    h.run(CHAIR, { type: "vote.close", voteId: vote });
    const next = open(h);
    expect(cast(h, ids.Ana!, next, "yes")).toMatchObject({ ok: false });
  });

  test("remote participants vote on a device, and rooms in use can't be removed", () => {
    const { h, ids } = hybrid();
    expect(
      h.try(FACILITATOR, {
        type: "participant.update",
        id: ids.Cai,
        changes: { location: "remote" },
      }),
    ).toMatchObject({ ok: false });
    h.run(FACILITATOR, {
      type: "participant.update",
      id: ids.Ana,
      changes: { location: "remote" },
    });
    expect(h.state.participants[ids.Ana!]!.room).toBeNull();
    expect(
      h.try(CHAIR, {
        type: "meeting.configure",
        config: { rooms: ["Main room"] },
      }),
    ).toEqual({
      ok: false,
      error: "Eve is in Overflow; move them before removing it.",
    });
  });
});

describe("hand counts", () => {
  test("each room's count is added; check counts are shown but not added", () => {
    const { h, ids } = hybrid();
    const vote = open(h);
    cast(h, ids.Ana!, vote, "yes");
    cast(h, ids.Ben!, vote, "no");
    entryId(enter(h, vote, "Main room", { yes: 2, no: 0, abstain: 0 }));
    entryId(enter(h, vote, "Overflow", { yes: 0, no: 1, abstain: 0 }));
    entryId(
      enter(
        h,
        vote,
        "Main room",
        { yes: 3, no: 1, abstain: 0 },
        { kind: "check" },
      ),
    );
    h.run(CHAIR, { type: "vote.close", voteId: vote });
    const r = h.state.votes[vote]!.result!;
    expect(r.app).toEqual({ yes: 1, no: 1, abstain: 0 });
    expect(r.hand).toEqual({ yes: 2, no: 1, abstain: 0 });
    expect(r.total).toEqual({ yes: 3, no: 2, abstain: 0 });
    expect(r.rooms).toEqual([
      {
        room: "Main room",
        voters: 4,
        handVoters: 2,
        hand: { yes: 2, no: 0, abstain: 0 },
        check: { yes: 3, no: 1, abstain: 0 },
      },
      {
        room: "Overflow",
        voters: 1,
        handVoters: 1,
        hand: { yes: 0, no: 1, abstain: 0 },
        check: null,
      },
    ]);
  });

  test("a count can't exceed the room's voters", () => {
    const { h } = hybrid();
    const vote = open(h);
    expect(enter(h, vote, "Overflow", { yes: 1, no: 1, abstain: 0 })).toEqual({
      ok: false,
      error: "Overflow has 1 hand voter on this vote; that count has 2.",
    });
    expect(
      enter(
        h,
        vote,
        "Main room",
        { yes: 5, no: 0, abstain: 0 },
        { kind: "check" },
      ),
    ).toEqual({
      ok: false,
      error: "Main room has 4 voters on this vote; that count has 5.",
    });
  });

  test("a recount supersedes the current count, says why, and keeps the old one", () => {
    const { h } = hybrid();
    const vote = open(h);
    const first = entryId(
      enter(h, vote, "Main room", { yes: 1, no: 1, abstain: 0 }),
    );
    expect(
      enter(h, vote, "Main room", { yes: 2, no: 0, abstain: 0 }),
    ).toMatchObject({
      ok: false,
      error: "That room already has a newer count. Recount against it.",
    });
    expect(
      enter(
        h,
        vote,
        "Main room",
        { yes: 2, no: 0, abstain: 0 },
        { supersedes: first },
      ),
    ).toEqual({ ok: false, error: "Say why it was recounted." });
    const second = entryId(
      enter(
        h,
        vote,
        "Main room",
        { yes: 2, no: 0, abstain: 0 },
        { supersedes: first, note: "Two hands were missed" },
      ),
    );
    // Recounting against the old one again is refused: it's no longer current.
    expect(
      enter(
        h,
        vote,
        "Main room",
        { yes: 0, no: 2, abstain: 0 },
        { supersedes: first, note: "again" },
      ),
    ).toMatchObject({ ok: false });
    h.run(CHAIR, { type: "vote.close", voteId: vote });
    const v = h.state.votes[vote]!;
    expect(v.handCounts.map((e) => e.id)).toEqual([first, second]);
    expect(v.handCounts[0]).toMatchObject({ enteredBy: "Facilitator phone" });
    expect(v.result!.hand).toEqual({ yes: 2, no: 0, abstain: 0 });
  });

  test("after close, only the chair corrects, with a note, and the announced result stays on record", () => {
    const { h, ids } = hybrid();
    const vote = open(h);
    cast(h, ids.Ana!, vote, "no");
    cast(h, ids.Ben!, vote, "no");
    entryId(enter(h, vote, "Main room", { yes: 2, no: 0, abstain: 0 }));
    h.run(CHAIR, { type: "vote.close", voteId: vote });
    expect(h.state.votes[vote]!.result!.passed).toBe(false);

    expect(
      enter(
        h,
        vote,
        "Overflow",
        { yes: 1, no: 0, abstain: 0 },
        { note: "late" },
      ),
    ).toEqual({
      ok: false,
      error: "Only the chair can correct a closed vote.",
    });
    expect(
      enter(h, vote, "Overflow", { yes: 1, no: 0, abstain: 0 }, {}, CHAIR),
    ).toEqual({
      ok: false,
      error: "Say why the closed vote is being corrected.",
    });
    entryId(
      enter(
        h,
        vote,
        "Overflow",
        { yes: 1, no: 0, abstain: 0 },
        { note: "Overflow's count arrived after close" },
        CHAIR,
      ),
    );
    const v = h.state.votes[vote]!;
    expect(v.announced!.total).toEqual({ yes: 2, no: 2, abstain: 0 });
    expect(v.result!.total).toEqual({ yes: 3, no: 2, abstain: 0 });
    expect(v.result!.passed).toBe(true);
    expect(v.revisions).toHaveLength(1);
    expect(v.revisions[0]).toMatchObject({ by: "Chair laptop" });
    expect(v.handCounts.at(-1)!.afterClose).toBe(true);
    // Replaying the log reproduces both the announced result and the correction.
    expect(replay(h.log)!.votes[vote]).toEqual(v);
  });
});

describe("secret ballots", () => {
  function secretVote() {
    const { h, ids } = hybrid();
    const voteId = open(h, { mode: "secret" });
    const castSecret = (who: string, choice: string) =>
      cast(h, who, voteId, choice);
    return { h, ids, voteId, castSecret };
  }

  test("the log records that someone voted, never how", () => {
    const { h, ids, voteId, castSecret } = secretVote();
    expect(castSecret(ids.Ana!, "yes")).toMatchObject({ ok: true });
    const event = h.log.at(-1)!;
    expect(event).toMatchObject({
      type: "vote.secret_cast",
      participantId: ids.Ana,
    });
    expect(JSON.stringify(event)).not.toContain("yes");
    expect(h.state.votes[voteId]!.ballots).toEqual({});
  });

  test("a secret ballot can't be changed or entered by an officer", () => {
    const { h, ids, voteId, castSecret } = secretVote();
    castSecret(ids.Ana!, "yes");
    expect(castSecret(ids.Ana!, "no")).toEqual({
      ok: false,
      error: "You've already voted. A secret ballot can't be changed.",
    });
    expect(
      h.try(FACILITATOR, {
        type: "vote.cast",
        voteId,
        choice: "no",
        participantId: ids.Ben,
      }),
    ).toEqual({
      ok: false,
      error: "Secret ballots are cast on the voter's own device.",
    });
  });

  test("nobody sees the running tally or names; the result counts every ballot", () => {
    const { h, ids, voteId, castSecret } = secretVote();
    castSecret(ids.Ana!, "yes");
    castSecret(ids.Ben!, "no");
    const officer = viewFor(
      h.state,
      { kind: "officer", deviceId: "d", name: "Chair", role: "chair" },
      NO_EPHEMERAL,
    ).vote!;
    expect(officer.cast).toBe(2);
    expect(officer.tally).toBeNull();
    expect(officer.roster).toBeNull();
    h.run(CHAIR, { type: "vote.close", voteId });
    expect(h.state.votes[voteId]!.result!.app).toEqual({
      yes: 1,
      no: 1,
      abstain: 0,
    });
    const display = viewFor(h.state, { kind: "display" }, NO_EPHEMERAL).vote!;
    expect(display.roster).toBeNull();
    // On reload, the ballots are applied after the log.
    const reloaded = replay(h.log, h.secretBallots)!;
    expect(reloaded.votes[voteId]).toEqual(h.state.votes[voteId]!);
  });
});
