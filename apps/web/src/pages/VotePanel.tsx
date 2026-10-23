import { useState } from "react";
import {
  BALLOT_MODE_LABELS,
  THRESHOLD_LABELS,
  VOTE_CHOICES,
  type BallotMode,
  type MeetingView,
  type Tally,
  type Threshold,
  type VoteView,
} from "@meeting/core";
import { confirmTwice, Person, type Run } from "../components/bits.tsx";
import {
  CHOICE_LABELS,
  ResultBadge,
  ruleText,
  TallyBars,
} from "../components/vote.tsx";

/**
 * Calling, running and closing a vote. One vote is open at a time; while it
 * is, this is the most important thing on the console, so it sits on top.
 */
export function VotePanel({ view, run }: { view: MeetingView; run: Run }) {
  const vote = view.vote;
  if (vote?.status === "open")
    return <OpenVote vote={vote} view={view} run={run} />;
  return (
    <>
      {vote && <ClosedVote vote={vote} run={run} shown />}
      <CallVote view={view} run={run} />
    </>
  );
}

function CallVote({ view, run }: { view: MeetingView; run: Run }) {
  const item = view.agenda.find((i) => i.id === view.currentItemId);
  const [question, setQuestion] = useState("");
  const [threshold, setThreshold] = useState<Threshold>("majority");
  const [mode, setMode] = useState<BallotMode>("counted");
  const inSession = view.meeting.phase === "in_session";
  const eligible = view.officer!.participants.filter(
    (p) => view.meeting.config.voterEligibility === "anyone" || p.voting,
  ).length;

  return (
    <details className="card">
      <summary>Call a vote</summary>
      <form
        className="stack-v"
        style={{ marginTop: "0.75rem" }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run({ type: "vote.open", question, threshold, mode }))
            setQuestion("");
        }}
      >
        <label>
          Exactly what's being voted on
          <textarea
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={2000}
            placeholder="Shall the chapter…"
            required
          />
        </label>
        {item?.notes && !question && (
          <button
            type="button"
            className="btn-small"
            style={{ alignSelf: "flex-start" }}
            onClick={() => setQuestion(item.notes)}
          >
            Use the agenda item's text
          </button>
        )}
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <label style={{ flex: 1 }}>
            To pass
            <select
              value={threshold}
              onChange={(e) => setThreshold(e.target.value as Threshold)}
            >
              {(Object.keys(THRESHOLD_LABELS) as Threshold[]).map((t) => (
                <option key={t} value={t}>
                  {THRESHOLD_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label style={{ flex: 1 }}>
            Ballots
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as BallotMode)}
            >
              {(Object.keys(BALLOT_MODE_LABELS) as BallotMode[]).map((m) => (
                <option key={m} value={m}>
                  {BALLOT_MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="small faint" style={{ margin: 0 }}>
          {mode === "roll_call"
            ? "Everyone sees how each person voted once it closes."
            : "Only officers see how each person voted."}{" "}
          Counted against votes cast; abstentions don't count either way.
        </p>
        <button
          className="btn-primary"
          disabled={!inSession || !question.trim()}
        >
          {inSession
            ? `Open the vote (${eligible} eligible)`
            : "Not in session"}
        </button>
        {eligible === 0 && inSession && (
          <p className="small error" style={{ margin: 0 }}>
            Nobody is credentialed to vote yet. Mark voting members under
            Participants.
          </p>
        )}
      </form>
    </details>
  );
}

function OpenVote({
  vote,
  view,
  run,
}: {
  vote: VoteView;
  view: MeetingView;
  run: Run;
}) {
  const notVoted = view.officer!.notVoted;
  return (
    <section className="card stack-v vote-card">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Vote open</h2>
        <span className="small muted">{ruleText(vote)}</span>
      </header>
      <p className="vote-question">{vote.question}</p>
      <div className="row">
        <strong className="tabular">
          {vote.cast} of {vote.eligible} voted
        </strong>
        <span className="spacer" />
        {vote.tally && (
          <span className="small muted tabular">
            Running: {vote.tally.yes} yes · {vote.tally.no} no ·{" "}
            {vote.tally.abstain} abstain
          </span>
        )}
      </div>
      <HandCount vote={vote} run={run} />
      <div className="row">
        <button
          className="btn-primary"
          onClick={() => {
            const missing = vote.eligible - vote.cast;
            const ask =
              missing > 0
                ? `Close the vote with ${missing} not voted?`
                : "Close the vote?";
            if (confirmTwice(ask)) run({ type: "vote.close", voteId: vote.id });
          }}
        >
          Close and announce
        </button>
        <span className="spacer" />
        <button
          className="btn-danger"
          onClick={() => {
            if (confirmTwice("Cancel this vote? No result will be recorded."))
              run({ type: "vote.cancel", voteId: vote.id });
          }}
        >
          Cancel vote
        </button>
      </div>
      {notVoted.length > 0 && (
        <details>
          <summary>
            Not voted yet <span className="faint">({notVoted.length})</span>
          </summary>
          <p className="small faint" style={{ margin: "0.3rem 0" }}>
            Enter a ballot for someone without a device. It's recorded as
            entered by this console.
          </p>
          <ul className="list">
            {notVoted.map((p) => (
              <li key={p.id}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <Person person={p} />
                </span>
                {VOTE_CHOICES.map((c) => (
                  <button
                    key={c}
                    className="btn-small"
                    onClick={() =>
                      run({
                        type: "vote.cast",
                        voteId: vote.id,
                        choice: c,
                        participantId: p.id,
                      })
                    }
                  >
                    {CHOICE_LABELS[c]}
                  </button>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {vote.roster && vote.roster.length > 0 && (
        <details>
          <summary>
            Ballots <span className="faint">({vote.roster.length})</span>
          </summary>
          <ul className="list">
            {vote.roster.map((r) => (
              <li key={r.person.id}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <Person person={r.person} />
                  {r.enteredBy && (
                    <span className="small faint"> · by {r.enteredBy}</span>
                  )}
                </span>
                <span className={`badge choice-${r.choice}`}>
                  {CHOICE_LABELS[r.choice]}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** A placard or hand count from the room, added to the app's ballots. */
function HandCount({ vote, run }: { vote: VoteView; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<keyof Tally, string>>({
    yes: "",
    no: "",
    abstain: "",
  });
  if (!editing) {
    return (
      <div className="row small">
        {vote.hand ? (
          <span>
            Room count: {vote.hand.yes} yes · {vote.hand.no} no ·{" "}
            {vote.hand.abstain} abstain
          </span>
        ) : (
          <span className="faint">No room count.</span>
        )}
        <button
          className="btn-small"
          onClick={() => {
            setDraft({
              yes: String(vote.hand?.yes ?? ""),
              no: String(vote.hand?.no ?? ""),
              abstain: String(vote.hand?.abstain ?? ""),
            });
            setEditing(true);
          }}
        >
          {vote.hand ? "Change" : "Enter a room count"}
        </button>
        {vote.hand && (
          <button
            className="btn-small"
            onClick={() =>
              run({ type: "vote.hand_count", voteId: vote.id, tally: null })
            }
          >
            Remove
          </button>
        )}
      </div>
    );
  }
  const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
  const valid = VOTE_CHOICES.every(
    (c) => Number.isInteger(n(draft[c])) && n(draft[c]) >= 0,
  );
  return (
    <form
      className="stack-v"
      style={{ gap: "0.4rem" }}
      onSubmit={async (e) => {
        e.preventDefault();
        const tally = {
          yes: n(draft.yes),
          no: n(draft.no),
          abstain: n(draft.abstain),
        };
        if (await run({ type: "vote.hand_count", voteId: vote.id, tally }))
          setEditing(false);
      }}
    >
      <span className="small muted">
        Count only people who didn't vote in the app.
      </span>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        {VOTE_CHOICES.map((c) => (
          <label key={c} style={{ flex: 1 }}>
            {CHOICE_LABELS[c]}
            <input
              inputMode="numeric"
              value={draft[c]}
              onChange={(e) => setDraft({ ...draft, [c]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="row">
        <button className="btn-primary" disabled={!valid}>
          Save room count
        </button>
        <button type="button" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function ClosedVote({
  vote,
  run,
  shown,
}: {
  vote: VoteView;
  run: Run;
  shown: boolean;
}) {
  const result = vote.result;
  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Result</h2>
        {result && <ResultBadge passed={result.passed} />}
      </header>
      <p className="vote-question">{vote.question}</p>
      <span className="small muted">{ruleText(vote)}</span>
      {result && (
        <>
          <TallyBars tally={result.total} />
          <span className="small faint tabular">
            {result.app.yes + result.app.no + result.app.abstain} in the app
            {result.hand &&
              ` · ${result.hand.yes + result.hand.no + result.hand.abstain} in the room count`}{" "}
            · {result.eligible} eligible
          </span>
        </>
      )}
      {shown && (
        <button
          onClick={() =>
            run({ type: "display.set", changes: { voteId: null } })
          }
        >
          Clear from the display
        </button>
      )}
    </section>
  );
}

/** Every finished vote, for the record and for re-showing a result. */
export function VoteHistory({ view, run }: { view: MeetingView; run: Run }) {
  if (view.voteHistory.length === 0) return null;
  return (
    <details className="card">
      <summary>
        Votes <span className="faint">({view.voteHistory.length})</span>
      </summary>
      <ul className="list">
        {view.voteHistory.map((v) => (
          <li key={v.id} style={{ alignItems: "flex-start" }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="clamp-2" data-overflow-ok>
                {v.question}
              </span>
              <span className="small faint">
                {v.status === "cancelled"
                  ? "Cancelled"
                  : v.result &&
                    `${v.result.total.yes}–${v.result.total.no}–${v.result.total.abstain}`}
              </span>
            </span>
            {v.result && <ResultBadge passed={v.result.passed} />}
            {v.status === "closed" && view.display.voteId !== v.id && (
              <button
                className="btn-small"
                onClick={() =>
                  run({ type: "display.set", changes: { voteId: v.id } })
                }
              >
                Show
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
