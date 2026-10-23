import {
  BALLOT_MODE_LABELS,
  THRESHOLD_LABELS,
  VOTE_CHOICES,
  type Tally,
  type VoteChoice,
  type VoteSummary,
} from "@meeting/core";

export const CHOICE_LABELS: Record<VoteChoice, string> = {
  yes: "Yes",
  no: "No",
  abstain: "Abstain",
};

/** "Majority of votes cast · Counted": the rule, in the room's words. */
export function ruleText(vote: Pick<VoteSummary, "threshold" | "mode">) {
  const threshold =
    vote.threshold === "unanimous"
      ? "Unanimous"
      : `${THRESHOLD_LABELS[vote.threshold]} of votes cast`;
  return `${threshold} · ${BALLOT_MODE_LABELS[vote.mode]}`;
}

export function ResultBadge({ passed }: { passed: boolean }) {
  return (
    <span className={`vote-result ${passed ? "passed" : "failed"}`}>
      {passed ? "Passed" : "Failed"}
    </span>
  );
}

/**
 * One bar per choice, scaled to the largest. Abstentions are shown but
 * marked as not counting, so nobody reads them as opposition.
 */
export function TallyBars({ tally }: { tally: Tally }) {
  const max = Math.max(1, tally.yes, tally.no, tally.abstain);
  return (
    <div className="tally">
      {VOTE_CHOICES.map((c) => (
        <div key={c} className={`tally-row tally-${c}`}>
          <span className="tally-label">
            {CHOICE_LABELS[c]}
            {c === "abstain" && <span className="faint"> (not counted)</span>}
          </span>
          <span className="tally-bar">
            <span style={{ width: `${(tally[c] / max) * 100}%` }} />
          </span>
          <span className="tally-n tabular">{tally[c]}</span>
        </div>
      ))}
    </div>
  );
}
