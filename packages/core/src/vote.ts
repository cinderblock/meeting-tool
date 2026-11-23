import type {
  Actor,
  HandCount,
  HandCountKind,
  Id,
  MeetingState,
  Participant,
  RoomResult,
  Tally,
  Threshold,
  Vote,
  VoteResult,
  VoterSnapshot,
} from "./types.ts";

export const emptyTally = (): Tally => ({ yes: 0, no: 0, abstain: 0 });

/** Who an entry is attributed to: an officer's device name. */
export function actorName(actor: Actor): string {
  if (actor.kind === "officer") return actor.name;
  if (actor.kind === "system") return "System";
  return `Participant ${actor.participantId}`;
}

export const addTallies = (a: Tally, b: Tally | null): Tally =>
  b
    ? { yes: a.yes + b.yes, no: a.no + b.no, abstain: a.abstain + b.abstain }
    : a;

export const tallySize = (t: Tally) => t.yes + t.no + t.abstain;

/** The app ballots of a vote, named and secret, counted. */
export function tallyBallots(vote: Vote): Tally {
  const t = { ...vote.secretTally };
  for (const b of Object.values(vote.ballots)) t[b.choice]++;
  return t;
}

/** How many have voted in the app. */
export function castCount(vote: Vote): number {
  return Object.keys(vote.ballots).length + Object.keys(vote.secretCast).length;
}

/** Whether someone has voted in the app on this vote. */
export function hasVoted(vote: Vote, participantId: Id): boolean {
  return Boolean(vote.ballots[participantId] ?? vote.secretCast[participantId]);
}

/**
 * Whether a tally meets the threshold. Counted against votes cast, so
 * abstentions don't count either way. A vote nobody cast fails.
 */
export function passes(threshold: Threshold, t: Tally): boolean {
  const cast = t.yes + t.no;
  if (cast === 0) return false;
  switch (threshold) {
    case "majority":
      return t.yes * 2 > cast;
    case "two_thirds":
      return t.yes * 3 >= cast * 2;
    case "unanimous":
      return t.no === 0;
  }
}

/** Whether a participant may vote under the meeting's rules. */
export function canVote(state: MeetingState, p: Participant | undefined) {
  if (!p || p.removedAt !== null) return false;
  return state.config.voterEligibility === "anyone" || p.voting;
}

/** Who may vote right now, and how: frozen into a vote when it opens. */
export function votersNow(state: MeetingState): Record<Id, VoterSnapshot> {
  const voters: Record<Id, VoterSnapshot> = {};
  for (const p of Object.values(state.participants)) {
    if (canVote(state, p)) voters[p.id] = { method: p.method, room: p.room };
  }
  return voters;
}

/**
 * The entries of one kind that count now: per room, the one no later entry
 * supersedes. `decide` only lets a recount supersede the room's current entry,
 * so this is the end of each room's chain.
 */
export function currentHandCounts(
  entries: readonly HandCount[],
  kind: HandCountKind,
): Map<string, HandCount> {
  const superseded = new Set(entries.map((e) => e.supersedes));
  const current = new Map<string, HandCount>();
  for (const e of entries) {
    if (e.kind === kind && !superseded.has(e.id)) current.set(e.room, e);
  }
  return current;
}

/** Voters in a room, by any method and by hand only, from the vote's snapshot. */
export function roomVoters(vote: Vote, room: string) {
  let voters = 0;
  let handVoters = 0;
  for (const v of Object.values(vote.voters)) {
    if (v.room !== room) continue;
    voters++;
    if (v.method === "hand") handVoters++;
  }
  return { voters, handVoters };
}

/**
 * The result from every source: app ballots, each room's current hand count
 * (added), and each room's current check count (shown, never added). Frozen
 * into `vote.closed` when it closes.
 */
export function computeResult(
  vote: Vote,
  entries: readonly HandCount[] = vote.handCounts,
): VoteResult {
  const app = tallyBallots(vote);
  const tallies = currentHandCounts(entries, "tally");
  const checks = currentHandCounts(entries, "check");
  let hand: Tally | null = null;
  const rooms: RoomResult[] = vote.rooms.map((room) => {
    const t = tallies.get(room)?.tally ?? null;
    if (t) hand = addTallies(hand ?? emptyTally(), t);
    return {
      room,
      ...roomVoters(vote, room),
      hand: t,
      check: checks.get(room)?.tally ?? null,
    };
  });
  const total = addTallies(app, hand);
  return {
    app,
    hand,
    rooms,
    total,
    passed: passes(vote.threshold, total),
    eligible: Object.keys(vote.voters).length,
  };
}

/** The one vote that's open, if any. Only one may be open at a time. */
export function openVote(state: MeetingState): Vote | null {
  for (let i = state.voteOrder.length - 1; i >= 0; i--) {
    const v = state.votes[state.voteOrder[i]!];
    if (v?.status === "open") return v;
  }
  return null;
}
