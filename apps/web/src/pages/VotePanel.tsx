import { useState } from "react";
import {
  BALLOT_MODE_LABELS,
  THRESHOLD_LABELS,
  VOTE_CHOICES,
  currentHandCounts,
  type BallotMode,
  type HandCount,
  type HandCountKind,
  type MeetingView,
  type Tally,
  type Threshold,
  type VoteView,
} from "@meeting/core";
import {
  confirmTwice,
  Person,
  Segmented,
  type Run,
} from "../components/bits.tsx";
import {
  CHOICE_LABELS,
  ResultBadge,
  ResultSources,
  ruleText,
  tallyText,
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
      {vote && <ClosedVote vote={vote} view={view} run={run} shown />}
      <CallVote view={view} run={run} />
    </>
  );
}

const MODE_HELP: Record<BallotMode, string> = {
  counted:
    "Only officers see how each person voted. Voters can change their vote until it closes.",
  roll_call:
    "Everyone sees how each person voted once it closes. Voters can change their vote until it closes.",
  secret:
    "Nobody sees how anyone voted, or a running count. A secret ballot can't be changed once cast.",
};

function CallVote({ view, run }: { view: MeetingView; run: Run }) {
  const item = view.agenda.find((i) => i.id === view.currentItemId);
  const [question, setQuestion] = useState("");
  const [threshold, setThreshold] = useState<Threshold>("majority");
  const [mode, setMode] = useState<BallotMode>("counted");
  const inSession = view.meeting.phase === "in_session";
  const voters = view.officer!.participants.filter(
    (p) => view.meeting.config.voterEligibility === "anyone" || p.voting,
  );
  const byHand = voters.filter((p) => p.method === "hand").length;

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
        <span className="small muted">To pass</span>
        <Segmented
          label="To pass"
          value={threshold}
          onChange={setThreshold}
          options={(Object.keys(THRESHOLD_LABELS) as Threshold[]).map(
            (t) => [t, THRESHOLD_LABELS[t]] as const,
          )}
        />
        <span className="small muted">Ballots</span>
        <Segmented
          label="Ballots"
          value={mode}
          onChange={setMode}
          options={(["counted", "roll_call", "secret"] as const).map(
            (m) => [m, BALLOT_MODE_LABELS[m]] as const,
          )}
        />
        <p className="small faint" style={{ margin: 0 }}>
          {MODE_HELP[mode]} Counted against votes cast; abstentions don't count
          either way.
        </p>
        <button
          className="btn-primary"
          disabled={!inSession || !question.trim()}
        >
          {inSession
            ? `Open the vote (${voters.length} eligible${byHand ? `, ${byHand} by hand` : ""})`
            : "Not in session"}
        </button>
        {voters.length === 0 && inSession && (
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
  const byHand = vote.rooms.reduce((n, r) => n + r.handVoters, 0);
  const onDevices = vote.eligible - byHand;
  return (
    <section className="card stack-v vote-card">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Vote open</h2>
        <span className="small muted">{ruleText(vote)}</span>
      </header>
      <p className="vote-question">{vote.question}</p>
      <div className="row">
        <strong className="tabular">
          {vote.cast} of {onDevices} voted in the app
        </strong>
        {byHand > 0 && (
          <span className="small muted tabular">· {byHand} by hand</span>
        )}
        <span className="spacer" />
        {vote.tally ? (
          <span className="small muted tabular">
            Running: {tallyText(vote.tally)}
          </span>
        ) : (
          vote.mode === "secret" && (
            <span className="small muted">Secret: no running count</span>
          )
        )}
      </div>
      <HandCounts vote={vote} run={run} canEnter />
      <div className="row">
        <button
          className="btn-primary"
          onClick={() => {
            const missing = onDevices - vote.cast;
            const ask =
              missing > 0
                ? `Close the vote with ${missing} not voted in the app?`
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
          {vote.mode !== "secret" && (
            <p className="small faint" style={{ margin: "0.3rem 0" }}>
              Enter a ballot for someone without a device. It's recorded as
              entered by this console.
            </p>
          )}
          <ul className="list">
            {notVoted.map((p) => (
              <li key={p.id}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <Person person={p} />
                </span>
                {vote.mode !== "secret" &&
                  VOTE_CHOICES.map((c) => (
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

const KIND_LABELS: Record<HandCountKind, string> = {
  tally: "Hand count",
  check: "Check count",
};

/**
 * Tellers' counts, room by room. A hand count counts the room's hand voters
 * and is added to the result; a check count is everyone in the room, for
 * comparing with the app, and is never added. Nothing is edited: a recount is
 * a new entry that replaces the room's current one and says why.
 */
function HandCounts({
  vote,
  run,
  canEnter,
}: {
  vote: VoteView;
  run: Run;
  canEnter: boolean;
}) {
  const entries = vote.handCounts ?? [];
  const tallies = currentHandCounts(entries, "tally");
  const checks = currentHandCounts(entries, "check");
  const [editing, setEditing] = useState<{
    room: string;
    kind: HandCountKind;
  } | null>(null);
  const closed = vote.status === "closed";
  const rooms = vote.rooms.filter((r) => r.voters > 0);

  return (
    <div className="stack-v" style={{ gap: "0.4rem" }}>
      {rooms.map((r) => {
        const tally = tallies.get(r.room) ?? null;
        const check = checks.get(r.room) ?? null;
        const isEditing = editing?.room === r.room;
        return (
          <div key={r.room} className="stack-v" style={{ gap: "0.25rem" }}>
            <div className="row small">
              <strong>{r.room}</strong>
              <span className="faint tabular">
                {r.voters} {r.voters === 1 ? "voter" : "voters"}
                {r.handVoters > 0 && `, ${r.handVoters} by hand`}
              </span>
              <span className="spacer" />
              {canEnter && !isEditing && r.handVoters > 0 && (
                <button
                  className="btn-small"
                  onClick={() => setEditing({ room: r.room, kind: "tally" })}
                >
                  {tally ? "Recount" : "Enter hand count"}
                </button>
              )}
              {canEnter && !isEditing && (
                <button
                  className="btn-small"
                  onClick={() => setEditing({ room: r.room, kind: "check" })}
                >
                  {check ? "Recheck" : "Check count"}
                </button>
              )}
            </div>
            {tally && (
              <span className="small tabular">
                Hand count: {tallyText(tally.tally)}{" "}
                <span className="faint">· {tally.enteredBy}</span>
              </span>
            )}
            {check && (
              <span className="small tabular">
                Check count (not added): {tallyText(check.tally)}{" "}
                <span className="faint">· {check.enteredBy}</span>
              </span>
            )}
            {isEditing && (
              <CountForm
                room={r.room}
                kind={editing.kind}
                limit={editing.kind === "tally" ? r.handVoters : r.voters}
                replaces={editing.kind === "tally" ? tally : check}
                closed={closed}
                onCancel={() => setEditing(null)}
                onSubmit={async (count, note) => {
                  const replaces = editing.kind === "tally" ? tally : check;
                  const ok = await run({
                    type: "vote.hand_enter",
                    voteId: vote.id,
                    room: r.room,
                    kind: editing.kind,
                    tally: count,
                    supersedes: replaces?.id ?? null,
                    note,
                  });
                  if (ok) setEditing(null);
                }}
              />
            )}
          </div>
        );
      })}
      {entries.length > 0 && <CountHistory entries={entries} />}
    </div>
  );
}

function CountForm({
  room,
  kind,
  limit,
  replaces,
  closed,
  onCancel,
  onSubmit,
}: {
  room: string;
  kind: HandCountKind;
  limit: number;
  replaces: HandCount | null;
  closed: boolean;
  onCancel: () => void;
  onSubmit: (tally: Tally, note: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<keyof Tally, string>>({
    yes: "",
    no: "",
    abstain: "",
  });
  const [note, setNote] = useState("");
  const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
  const tally: Tally = {
    yes: n(draft.yes),
    no: n(draft.no),
    abstain: n(draft.abstain),
  };
  const valid = VOTE_CHOICES.every(
    (c) => Number.isInteger(tally[c]) && tally[c] >= 0,
  );
  const size = tally.yes + tally.no + tally.abstain;
  const needsNote = replaces !== null || closed;
  return (
    <form
      className="stack-v"
      style={{ gap: "0.4rem" }}
      onSubmit={async (e) => {
        e.preventDefault();
        await onSubmit(tally, note.trim());
      }}
    >
      <span className="small muted">
        {KIND_LABELS[kind]}, {room}:{" "}
        {kind === "tally"
          ? `only the ${limit} who vote by hand here.`
          : `everyone voting here, ${limit} at most. Shown for comparison, not added.`}
        {closed && " The vote is closed, so this corrects its result."}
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
      {needsNote && (
        <label>
          {closed ? "Why it's being corrected" : "Why it was recounted"}
          <input
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            required
          />
        </label>
      )}
      {size > limit && (
        <span className="small error">
          That's {size}; {room} has {limit}.
        </span>
      )}
      <div className="row">
        <button
          className="btn-primary"
          disabled={!valid || size > limit || (needsNote && !note.trim())}
        >
          {replaces ? "Save recount" : "Save count"}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Every count entered, superseded ones struck through, newest first. */
function CountHistory({ entries }: { entries: HandCount[] }) {
  const superseded = new Set(entries.map((e) => e.supersedes));
  return (
    <details>
      <summary className="small">
        Count history <span className="faint">({entries.length})</span>
      </summary>
      <ul className="list">
        {[...entries].reverse().map((e) => (
          <li key={e.id} style={{ alignItems: "flex-start" }}>
            <span
              className="small"
              style={{
                flex: 1,
                minWidth: 0,
                textDecoration: superseded.has(e.id) ? "line-through" : "none",
              }}
            >
              {e.room}, {KIND_LABELS[e.kind].toLowerCase()}:{" "}
              <span className="tabular">{tallyText(e.tally)}</span>
              <span className="faint">
                {" "}
                · {e.enteredBy} · {new Date(e.at).toLocaleTimeString()}
                {e.afterClose && " · after close"}
              </span>
              {e.note && <span className="faint"> · “{e.note}”</span>}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ClosedVote({
  vote,
  view,
  run,
  shown,
}: {
  vote: VoteView;
  view: MeetingView;
  run: Run;
  shown: boolean;
}) {
  const result = vote.result;
  const chair = view.viewer.kind === "officer" && view.viewer.role === "chair";
  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>
          Result{vote.revisions.length > 0 && " (corrected)"}
        </h2>
        {result && <ResultBadge passed={result.passed} />}
      </header>
      <p className="vote-question">{vote.question}</p>
      <span className="small muted">{ruleText(vote)}</span>
      {result && (
        <>
          <TallyBars tally={result.total} />
          <ResultSources result={result} />
        </>
      )}
      {vote.announced && (
        <span className="small faint tabular">
          First announced: {vote.announced.passed ? "passed" : "failed"},{" "}
          {tallyText(vote.announced.total)}. Corrected by{" "}
          {vote.revisions.map((r) => r.by).join(", ")}.
        </span>
      )}
      {chair ? (
        <details>
          <summary className="small">Correct a count</summary>
          <HandCounts vote={vote} run={run} canEnter />
        </details>
      ) : (
        vote.handCounts &&
        vote.handCounts.length > 0 && <CountHistory entries={vote.handCounts} />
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
                {v.revisions.length > 0 && " · corrected"}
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
