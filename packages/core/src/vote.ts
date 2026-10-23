import type {
  MeetingState,
  Participant,
  Tally,
  Threshold,
  Vote,
  VoteResult,
} from "./types.ts";

export const emptyTally = (): Tally => ({ yes: 0, no: 0, abstain: 0 });

export const addTallies = (a: Tally, b: Tally | null): Tally =>
  b
    ? { yes: a.yes + b.yes, no: a.no + b.no, abstain: a.abstain + b.abstain }
    : a;

/** The app ballots of a vote, counted. */
export function tallyBallots(vote: Vote): Tally {
  const t = emptyTally();
  for (const b of Object.values(vote.ballots)) t[b.choice]++;
  return t;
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

/** Whether a participant may cast a ballot under the meeting's rules. */
export function canVote(state: MeetingState, p: Participant | undefined) {
  if (!p || p.removedAt !== null) return false;
  return state.config.voterEligibility === "anyone" || p.voting;
}

export function eligibleCount(state: MeetingState): number {
  return Object.values(state.participants).filter((p) => canVote(state, p))
    .length;
}

/** The result as it stands now. Frozen into `vote.closed` when it closes. */
export function computeResult(state: MeetingState, vote: Vote): VoteResult {
  const app = tallyBallots(vote);
  const total = addTallies(app, vote.hand);
  return {
    app,
    hand: vote.hand,
    total,
    passed: passes(vote.threshold, total),
    eligible: eligibleCount(state),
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
