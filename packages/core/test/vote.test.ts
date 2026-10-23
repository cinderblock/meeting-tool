import { describe, expect, test } from "bun:test";
import { passes, replay, viewFor, NO_EPHEMERAL } from "../src/index.ts";
import { CHAIR, FACILITATOR, Harness, member } from "./harness.ts";

/** A meeting in session on one item, with credentialed voters. */
function meeting(names: string[], credential = names) {
  const h = new Harness();
  const ids = names.map((n) => h.person(n));
  names.forEach((n, i) => {
    if (credential.includes(n))
      h.run(FACILITATOR, {
        type: "participant.credential",
        id: ids[i],
        voting: true,
      });
  });
  h.run(CHAIR, { type: "meeting.start" });
  h.item("Endorsement");
  return { h, ids: ids as string[] };
}

function open(h: Harness, extra: object = {}): string {
  return h.run(CHAIR, {
    type: "vote.open",
    question: "Endorse the tenant union's rent strike",
    ...extra,
  })[0]!;
}

const cast = (h: Harness, who: string, voteId: string, choice: string) =>
  h.run(member(who), { type: "vote.cast", voteId, choice });

describe("thresholds, counted against votes cast", () => {
  test("majority needs more yes than no; a tie fails", () => {
    expect(passes("majority", { yes: 3, no: 2, abstain: 9 })).toBe(true);
    expect(passes("majority", { yes: 2, no: 2, abstain: 0 })).toBe(false);
  });
  test("two-thirds is met exactly at two-thirds", () => {
    expect(passes("two_thirds", { yes: 2, no: 1, abstain: 0 })).toBe(true);
    expect(passes("two_thirds", { yes: 19, no: 10, abstain: 0 })).toBe(false);
  });
  test("unanimous allows abstentions but no no-votes", () => {
    expect(passes("unanimous", { yes: 5, no: 0, abstain: 2 })).toBe(true);
    expect(passes("unanimous", { yes: 5, no: 1, abstain: 0 })).toBe(false);
  });
  test("nobody voting yes fails, even with no opposition", () => {
    expect(passes("majority", { yes: 0, no: 0, abstain: 4 })).toBe(false);
    expect(passes("unanimous", { yes: 0, no: 0, abstain: 0 })).toBe(false);
  });
});

describe("a vote", () => {
  test("opens, takes ballots, and freezes its result on close", () => {
    const { h, ids } = meeting(["Ana", "Ben", "Cai", "Dee"]);
    const vote = open(h);
    cast(h, ids[0]!, vote, "yes");
    cast(h, ids[1]!, vote, "yes");
    cast(h, ids[2]!, vote, "no");
    cast(h, ids[3]!, vote, "abstain");
    h.run(CHAIR, { type: "vote.close", voteId: vote });

    const result = h.state.votes[vote]!.result!;
    expect(result.total).toEqual({ yes: 2, no: 1, abstain: 1 });
    expect(result.passed).toBe(true);
    expect(result.eligible).toBe(4);
    // The announced result is in the log, so replaying it can't change it.
    const closed = h.log.find((e) => e.type === "vote.closed");
    expect(closed).toMatchObject({ result });
    expect(replay(h.log)!.votes[vote]).toEqual(h.state.votes[vote]!);
  });

  test("a member can change their vote until it closes, then not at all", () => {
    const { h, ids } = meeting(["Ana"]);
    const vote = open(h);
    cast(h, ids[0]!, vote, "no");
    cast(h, ids[0]!, vote, "yes");
    expect(h.state.votes[vote]!.ballots[ids[0]!]!.choice).toBe("yes");
    h.run(CHAIR, { type: "vote.close", voteId: vote });
    expect(
      h.try(member(ids[0]!), { type: "vote.cast", voteId: vote, choice: "no" }),
    ).toMatchObject({ ok: false });
  });

  test("only credentialed members vote, unless the meeting allows anyone", () => {
    const { h, ids } = meeting(["Ana", "Walk-in"], ["Ana"]);
    const vote = open(h);
    const refused = h.try(member(ids[1]!), {
      type: "vote.cast",
      voteId: vote,
      choice: "yes",
    });
    expect(refused).toEqual({
      ok: false,
      error:
        "You aren't credentialed to vote. Check in with the credentials desk.",
    });
    h.run(CHAIR, {
      type: "meeting.configure",
      config: { voterEligibility: "anyone" },
    });
    cast(h, ids[1]!, vote, "yes");
  });

  test("members can't credential themselves", () => {
    const { h, ids } = meeting(["Ana"], []);
    expect(
      h.try(member(ids[0]!), {
        type: "participant.credential",
        id: ids[0],
        voting: true,
      }),
    ).toMatchObject({ ok: false });
  });

  test("an officer can enter a ballot for someone without a device, attributed", () => {
    const { h, ids } = meeting(["Phone caller"]);
    const vote = open(h);
    h.run(FACILITATOR, {
      type: "vote.cast",
      voteId: vote,
      choice: "no",
      participantId: ids[0],
    });
    expect(h.state.votes[vote]!.ballots[ids[0]!]).toMatchObject({
      choice: "no",
      enteredBy: "Facilitator phone",
    });
  });

  test("a hand count is added to the app ballots", () => {
    const { h, ids } = meeting(["Ana", "Ben"]);
    const vote = open(h, { threshold: "two_thirds" });
    cast(h, ids[0]!, vote, "yes");
    cast(h, ids[1]!, vote, "no");
    h.run(FACILITATOR, {
      type: "vote.hand_count",
      voteId: vote,
      tally: { yes: 12, no: 4, abstain: 1 },
    });
    h.run(CHAIR, { type: "vote.close", voteId: vote });
    const result = h.state.votes[vote]!.result!;
    expect(result.app).toEqual({ yes: 1, no: 1, abstain: 0 });
    expect(result.total).toEqual({ yes: 13, no: 5, abstain: 1 });
    expect(result.passed).toBe(true);
  });

  test("one vote at a time, and only in session", () => {
    const { h } = meeting(["Ana"]);
    const vote = open(h);
    expect(h.try(CHAIR, { type: "vote.open", question: "Second" })).toEqual({
      ok: false,
      error: "Close or cancel the open vote first.",
    });
    h.run(CHAIR, { type: "vote.cancel", voteId: vote });
    h.run(FACILITATOR, { type: "meeting.recess" });
    expect(h.try(CHAIR, { type: "vote.open", question: "Third" })).toEqual({
      ok: false,
      error: "Votes happen while in session.",
    });
  });

  test("cancelling clears it from the display; closing keeps the result up", () => {
    const { h } = meeting(["Ana"]);
    const first = open(h);
    expect(h.state.display.voteId).toBe(first);
    h.run(CHAIR, { type: "vote.cancel", voteId: first });
    expect(h.state.display.voteId).toBeNull();
    const second = open(h);
    h.run(CHAIR, { type: "vote.close", voteId: second });
    expect(h.state.display.voteId).toBe(second);
    h.run(FACILITATOR, { type: "display.set", changes: { voteId: null } });
    expect(h.state.display.voteId).toBeNull();
  });
});

describe("who sees what", () => {
  function closedVote(mode: "roll_call" | "counted") {
    const { h, ids } = meeting(["Ana", "Ben"]);
    const vote = open(h, { mode });
    cast(h, ids[0]!, vote, "yes");
    return { h, ids, vote };
  }

  test("while open, only officers see the running tally and names", () => {
    const { h, ids } = closedVote("roll_call");
    const display = viewFor(h.state, { kind: "display" }, NO_EPHEMERAL).vote!;
    expect(display.cast).toBe(1);
    expect(display.eligible).toBe(2);
    expect(display.tally).toBeNull();
    expect(display.roster).toBeNull();

    const officer = viewFor(
      h.state,
      { kind: "officer", deviceId: "d", name: "Chair", role: "chair" },
      NO_EPHEMERAL,
    );
    expect(officer.vote!.tally).toEqual({ yes: 1, no: 0, abstain: 0 });
    expect(officer.officer!.notVoted.map((p) => p.name)).toEqual(["Ben"]);

    const ana = viewFor(
      h.state,
      { kind: "member", participantId: ids[0]! },
      NO_EPHEMERAL,
    );
    expect(ana.me!.ballot).toBe("yes");
    expect(ana.vote!.tally).toBeNull();
  });

  test("after closing, a roll call shows names to everyone; a counted vote doesn't", () => {
    for (const mode of ["roll_call", "counted"] as const) {
      const { h, vote } = closedVote(mode);
      h.run(CHAIR, { type: "vote.close", voteId: vote });
      const display = viewFor(h.state, { kind: "display" }, NO_EPHEMERAL).vote!;
      expect(display.result!.total.yes).toBe(1);
      if (mode === "roll_call")
        expect(display.roster!.map((r) => r.person.name)).toEqual(["Ana"]);
      else expect(display.roster).toBeNull();
    }
  });
});
