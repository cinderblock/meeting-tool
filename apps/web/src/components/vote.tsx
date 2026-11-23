import {
  BALLOT_MODE_LABELS,
  THRESHOLD_LABELS,
  VOTE_CHOICES,
  type Tally,
  type VoteChoice,
  type VoteResult,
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

export const tallyText = (t: Tally) =>
  `${t.yes} yes · ${t.no} no · ${t.abstain} abstain`;

const size = (t: Tally) => t.yes + t.no + t.abstain;

/**
 * Where the total came from: the app, then each room's hand count, with any
 * check count beside it. The combined number is always explainable.
 */
export function ResultSources({ result }: { result: VoteResult }) {
  return (
    <ul className="sources small tabular">
      <li>
        <span>In the app</span>
        <span>{tallyText(result.app)}</span>
      </li>
      {result.rooms
        .filter((r) => r.hand || r.check)
        .map((r) => (
          <li key={r.room}>
            <span>{r.room}, by hand</span>
            <span>
              {r.hand ? tallyText(r.hand) : "not counted"}
              {r.check && (
                <span className="faint">
                  {" "}
                  · check count {size(r.check)} of {r.voters}:{" "}
                  {tallyText(r.check)}
                </span>
              )}
            </span>
          </li>
        ))}
      <li className="faint">
        <span>Eligible</span>
        <span>{result.eligible}</span>
      </li>
    </ul>
  );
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
