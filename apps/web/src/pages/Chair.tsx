import "./chair.css";
import { useEffect, useState } from "react";
import {
  ENTRY_KIND_LABELS,
  INTERRUPT_KINDS,
  elapsed,
  formatDuration,
  type EntryKind,
  type MeetingView,
  type PairResponse,
} from "@meeting/core";
import {
  confirmTwice,
  Person,
  PhaseBadge,
  PracticeBadge,
  ReasonBadges,
  TimeBar,
  useToast,
  type Run,
} from "../components/bits.tsx";
import { useConnection, useNow, type Connection } from "../lib/connection.ts";
import { useLayoutWatch } from "../lib/layout.ts";
import { CLOUD, at } from "../lib/base.ts";
import { useAccountsEnabled } from "../lib/passkey.ts";
import { api, useToken } from "../lib/session.ts";
import {
  AgendaPanel,
  DisplayPanel,
  MeetingPanel,
  ParticipantsPanel,
  SettingsPanel,
  TimersPanel,
} from "./ChairPanels.tsx";
import { ScrollHome } from "../components/ScrollHome.tsx";
import { VoteHistory, VotePanel } from "./VotePanel.tsx";
import { SlidesPanel } from "./SlidesPanel.tsx";
import {
  ConsoleModeSwitch,
  MotionsPanel,
  useConsoleMode,
  type ConsoleMode,
} from "./MotionsPanel.tsx";

/** The officers' console: runs the agenda, the floor, timers and the display. */
export function Chair() {
  const [token, setToken] = useToken("officer");
  const { conn, view, viewer, status, tokenRejected, revoked } =
    useConnection(token);
  const [toast, showToast] = useToast();
  const [mode, setMode] = useConsoleMode();
  useLayoutWatch(conn, "chair");
  const accounts = useAccountsEnabled();

  if (accounts === undefined && !token)
    return <main className="page empty">Loading…</main>;
  if (accounts && (!token || tokenRejected || revoked)) {
    return (
      <AccountPairing
        notice={
          revoked ?? (tokenRejected ? "Your officer session ended." : null)
        }
        onPaired={setToken}
      />
    );
  }
  if (!token || tokenRejected || revoked) {
    return (
      <main className="page stack-v">
        <h1>Officer console</h1>
        {(tokenRejected || revoked) && (
          <p className="banner">
            {revoked ?? "This device is no longer paired."}
          </p>
        )}
        <p>
          This device isn't paired. On the meeting computer, open{" "}
          <code>http://localhost:7790/host</code> and scan the pairing QR code
          with this device.
        </p>
        <p className="muted small">
          Lost every officer device?{" "}
          <a href="/recover">Use the recovery code</a>.
        </p>
        {token && (
          <button onClick={() => setToken(null)} className="btn-small">
            Forget the old pairing
          </button>
        )}
      </main>
    );
  }
  if (!view || viewer?.kind !== "officer") {
    return <main className="page empty">Connecting…</main>;
  }

  const run: Run = async (command) => {
    const result = await conn.send(command);
    if (!result.ok) showToast(result.error);
    return result.ok;
  };
  const isChair = viewer.role === "chair";
  const header = (
    <ChairHeader
      view={view}
      conn={conn}
      run={run}
      isChair={isChair}
      online={status === "open"}
      mode={mode}
      onMode={setMode}
    />
  );

  if (mode === "motions") {
    const item = view.agenda.find((i) => i.id === view.currentItemId);
    return (
      <main className="page-wide">
        {header}
        <div className="clerk-grid">
          <div className="chair-col">
            <p className="muted" style={{ margin: 0 }}>
              {item ? item.title : "No agenda item is active."}
            </p>
            <MotionsPanel view={view} run={run} keys />
          </div>
          <div className="chair-col">
            <VotePanel view={view} run={run} />
          </div>
        </div>
        {toast}
      </main>
    );
  }

  return (
    <main className="page-wide">
      {header}
      {view.meeting.practiceRun !== null && (
        <PracticeBar view={view} run={run} isChair={isChair} />
      )}
      <div className="chair-grid">
        <div className="chair-col">
          <AgendaPanel view={view} conn={conn} run={run} isChair={isChair} />
        </div>
        <div className="chair-col chair-floor">
          <VotePanel view={view} run={run} />
          <MotionsPanel view={view} run={run} />
          <FloorPanel view={view} conn={conn} run={run} />
        </div>
        <div className="chair-col">
          <TimersPanel view={view} conn={conn} run={run} />
          <SlidesPanel view={view} run={run} token={token} />
          <DisplayPanel view={view} run={run} />
          <ParticipantsPanel view={view} run={run} token={token} />
          <VoteHistory view={view} run={run} />
          {isChair && <SettingsPanel view={view} run={run} />}
          {isChair && (
            <MeetingPanel view={view} token={token} showToast={showToast} />
          )}
        </div>
      </div>
      {toast}
    </main>
  );
}

/**
 * A practice run: nothing counts. The chair runs it again from the setup, or
 * makes it the real meeting, for good.
 */
function PracticeBar({
  view,
  run,
  isChair,
}: {
  view: MeetingView;
  run: Run;
  isChair: boolean;
}) {
  return (
    <div className="banner row practice-bar">
      <span>
        Practice run {view.meeting.practiceRun}: votes and the record don't
        count, and nothing goes to Slack.
      </span>
      {isChair && (
        <>
          <button
            className="btn-small"
            onClick={() => {
              if (
                confirmTwice(
                  "Reset practice? Everyone is signed out and joins again; the agenda, slides and settings stay.",
                )
              )
                void run({ type: "meeting.restart", real: false });
            }}
          >
            Reset practice
          </button>
          <button
            className="btn-small btn-primary"
            onClick={() => {
              if (
                confirmTwice(
                  "Make this the real meeting? Practice ends for good, and everyone joins again.",
                )
              )
                void run({ type: "meeting.restart", real: true });
            }}
          >
            Make it the real meeting
          </button>
        </>
      )}
    </div>
  );
}

function ChairHeader({
  view,
  conn,
  run,
  isChair,
  online,
  mode,
  onMode,
}: {
  view: MeetingView;
  conn: Connection;
  run: Run;
  isChair: boolean;
  online: boolean;
  mode: ConsoleMode;
  onMode: (m: ConsoleMode) => void;
}) {
  const now = useNow(conn, 1000);
  const phase = view.meeting.phase;
  const viewer = view.viewer.kind === "officer" ? view.viewer : null;
  return (
    <header className="page-header">
      <span
        className={`status-dot ${online ? "" : "down"}`}
        title={online ? "Connected" : "Reconnecting"}
      />
      <h1>{view.meeting.title}</h1>
      <PhaseBadge phase={phase} />
      <PracticeBadge run={view.meeting.practiceRun} />
      {view.meeting.startedAt !== null && (
        <span className="tabular muted" title="Time in session">
          {formatDuration(elapsed(view.meeting.clock, now))}
        </span>
      )}
      <span className="spacer" />
      <ConsoleModeSwitch mode={mode} onChange={onMode} />
      {phase === "not_started" && isChair && (
        <button
          className="btn-primary"
          onClick={() => run({ type: "meeting.start" })}
        >
          Call to order
        </button>
      )}
      {phase === "in_session" && (
        <button onClick={() => run({ type: "meeting.recess" })}>Recess</button>
      )}
      {phase === "recess" && (
        <button
          className="btn-primary"
          onClick={() => run({ type: "meeting.resume" })}
        >
          Resume
        </button>
      )}
      {(phase === "in_session" || phase === "recess") && isChair && (
        <button
          className="btn-danger"
          onClick={() => {
            if (confirmTwice("Adjourn the meeting? This can't be undone."))
              run({ type: "meeting.end" });
          }}
        >
          Adjourn
        </button>
      )}
      {viewer && (
        <span className="small faint">
          {viewer.name} · {viewer.role}
        </span>
      )}
    </header>
  );
}

function FloorPanel({
  view,
  conn,
  run,
}: {
  view: MeetingView;
  conn: Connection;
  run: Run;
}) {
  const now = useNow(conn, 250);
  const item = view.agenda.find((i) => i.id === view.currentItemId);
  const floor = view.floor;
  if (!item || !floor) {
    return (
      <section className="card">
        <h2>Floor</h2>
        <p className="empty">Start an agenda item to open its stack.</p>
      </section>
    );
  }
  const speaker = floor.speaker;
  const officer = view.officer!;

  return (
    <>
      <section className="card stack-v">
        <header>
          <h2 style={{ flex: 1 }}>{item.title}</h2>
          <span className="tabular small muted">
            {formatDuration(elapsed(item.clock, now))}
            {item.plannedMs !== null && ` / ${formatDuration(item.plannedMs)}`}
          </span>
        </header>
        <div className="row">
          <button
            className={item.stackOpen ? "" : "btn-on"}
            onClick={() =>
              run({
                type: item.stackOpen ? "stack.close" : "stack.open",
                itemId: item.id,
              })
            }
          >
            {item.stackOpen ? "Close the stack" : "Reopen the stack"}
          </button>
          <span className="spacer" />
          <span
            className={`badge ${floor.elmoCount ? "badge-warn" : ""}`}
            title={officer.elmoNames.join(", ")}
          >
            ELMO {floor.elmoCount}
            {view.meeting.config.elmoThreshold !== null &&
              ` / ${view.meeting.config.elmoThreshold}`}
          </span>
          {floor.elmoCount > 0 && (
            <button
              className="btn-small"
              onClick={() => run({ type: "elmo.clear" })}
            >
              Clear ELMO
            </button>
          )}
        </div>
      </section>

      {speaker ? (
        <section className="card speaker-card stack-v">
          <header>
            <h2 style={{ flex: 1 }}>
              {speaker.kind === "speak"
                ? "Has the floor"
                : ENTRY_KIND_LABELS[speaker.kind]}
            </h2>
            {speaker.paused && <span className="badge badge-warn">Paused</span>}
          </header>
          <div className="big-name">
            <Person person={speaker.person} />
          </div>
          <div className="big-time">
            <TimeBar
              clock={speaker.clock}
              limitMs={speaker.limitMs}
              now={now}
            />
          </div>
          <div className="row">
            <button
              className="btn-primary"
              onClick={() =>
                run(
                  floor.queue.length
                    ? { type: "floor.give" }
                    : { type: "floor.end" },
                )
              }
            >
              {floor.queue.length
                ? `Next: ${floor.queue[0]!.person.name}`
                : "Done"}
            </button>
            {floor.queue.length > 0 && (
              <button onClick={() => run({ type: "floor.end" })}>Done</button>
            )}
            <button
              onClick={() =>
                run({ type: speaker.paused ? "floor.resume" : "floor.pause" })
              }
            >
              {speaker.paused ? "Resume clock" : "Pause clock"}
            </button>
          </div>
        </section>
      ) : (
        <section className="card stack-v">
          <h2>The floor is open</h2>
          <button
            className="btn-primary btn-big"
            disabled={floor.queue.length === 0}
            onClick={() => run({ type: "floor.give" })}
          >
            {floor.queue.length
              ? `Call ${floor.queue[0]!.person.name}`
              : "Nobody waiting"}
          </button>
        </section>
      )}

      <section className="card">
        <header>
          <h2 style={{ flex: 1 }}>Stack</h2>
          <span className="small muted">{floor.queue.length} waiting</span>
        </header>
        {floor.queue.length === 0 ? (
          <p className="empty">Nobody waiting.</p>
        ) : (
          <ScrollHome label="Speaking stack" resetKey={speaker?.id ?? null}>
            <ol className="list">
              {floor.queue.map((q, i) => (
                <li key={q.id} style={{ alignItems: "flex-start" }}>
                  <span className="pos">{i + 1}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <Person person={q.person} />
                    <div
                      className="row"
                      style={{ gap: "0.25rem", marginTop: "0.2rem" }}
                    >
                      <ReasonBadges entry={q} reason={q.reason} />
                      {q.speechesInMeeting > 0 && (
                        <span className="small faint">
                          spoken {q.speechesInMeeting}× today
                        </span>
                      )}
                    </div>
                  </span>
                  <span className="queue-actions">
                    <button
                      className="btn-small"
                      onClick={() => run({ type: "floor.give", entryId: q.id })}
                    >
                      Call
                    </button>
                    {q.kind === "speak" &&
                      (q.reason.kind === "chair_next" ||
                      q.reason.kind === "chair_back" ? (
                        <button
                          className="btn-small"
                          onClick={() =>
                            run({ type: "stack.move", entryId: q.id, to: null })
                          }
                        >
                          Undo move
                        </button>
                      ) : (
                        <>
                          <button
                            className="btn-small"
                            title="Move to the front of the speaking stack"
                            onClick={() =>
                              run({
                                type: "stack.move",
                                entryId: q.id,
                                to: "next",
                              })
                            }
                          >
                            ↑ Next
                          </button>
                          <button
                            className="btn-small"
                            title="Move to the back of the speaking stack"
                            onClick={() =>
                              run({
                                type: "stack.move",
                                entryId: q.id,
                                to: "back",
                              })
                            }
                          >
                            ↓ Back
                          </button>
                        </>
                      ))}
                    <button
                      className="btn-small btn-danger"
                      title="Take off the stack"
                      onClick={() =>
                        run({ type: "stack.remove", entryId: q.id })
                      }
                    >
                      ✕
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          </ScrollHome>
        )}
        <AddToStack view={view} run={run} />
      </section>

      {officer.history.length > 0 && (
        <details className="card">
          <summary>
            Earlier on this item{" "}
            <span className="faint">({officer.history.length})</span>
          </summary>
          <ul className="list">
            {officer.history.map((e) => (
              <li key={e.id}>
                <span style={{ flex: 1 }}>
                  <Person person={e.person} />{" "}
                  <span className="small faint">
                    {e.kind !== "speak" && `${ENTRY_KIND_LABELS[e.kind]} · `}
                    {e.status}
                  </span>
                </span>
                <button
                  className="btn-small"
                  onClick={() => run({ type: "stack.requeue", entryId: e.id })}
                >
                  Put back
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/**
 * Adding someone by hand: a raised hand in the room, a Zoom participant
 * without the app. Typing a new name adds them as a participant first.
 */
function AddToStack({ view, run }: { view: MeetingView; run: Run }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<EntryKind>("speak");
  const [location, setLocation] = useState<"room" | "remote">("room");
  const participants = view.officer!.participants;
  const match = participants.find(
    (p) => p.name.toLowerCase() === name.trim().toLowerCase(),
  );
  const item = view.agenda.find((i) => i.id === view.currentItemId);
  const [stance, setStance] = useState<"for" | "against" | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const ok = await run({
      type: "stack.request",
      kind,
      stance: item?.debateMode && kind === "speak" ? stance : null,
      ...(match
        ? { participantId: match.id }
        : { newParticipant: { name: trimmed, location } }),
    });
    if (ok) {
      setName("");
      setKind("speak");
    }
  }

  return (
    <form
      onSubmit={add}
      className="stack-v"
      style={{ marginTop: "0.75rem", gap: "0.5rem" }}
    >
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input
          list="participant-names"
          placeholder="Add someone to the stack…"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <datalist id="participant-names">
          {participants.map((p) => (
            <option key={p.id} value={p.name} />
          ))}
        </datalist>
        <button className="btn-primary" disabled={!name.trim()}>
          Add
        </button>
      </div>
      {name.trim() && (
        <div className="row small">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as EntryKind)}
            style={{ width: "auto" }}
          >
            <option value="speak">Speak</option>
            {INTERRUPT_KINDS.map((k) => (
              <option key={k} value={k}>
                {ENTRY_KIND_LABELS[k]}
              </option>
            ))}
          </select>
          {item?.debateMode && kind === "speak" && (
            <select
              value={stance ?? ""}
              onChange={(e) =>
                setStance((e.target.value || null) as "for" | "against" | null)
              }
              style={{ width: "auto" }}
            >
              <option value="">No stance</option>
              <option value="for">For</option>
              <option value="against">Against</option>
            </select>
          )}
          {!match && (
            <>
              <span className="faint">New participant,</span>
              <select
                value={location}
                onChange={(e) =>
                  setLocation(e.target.value as "room" | "remote")
                }
                style={{ width: "auto" }}
              >
                <option value="room">in the room</option>
                <option value="remote">online</option>
              </select>
            </>
          )}
        </div>
      )}
    </form>
  );
}

/**
 * On the Cloudflare host, an account the meeting lists as an officer is what
 * pairs a device: no QR code. Tries once on load; signing in comes first.
 */
function AccountPairing({
  notice,
  onPaired,
}: {
  notice: string | null;
  onPaired: (token: string) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  async function pair() {
    setBusy(true);
    setProblem(null);
    try {
      const res = await api<PairResponse>(at("/api/pair"), { body: {} });
      onPaired(res.token);
    } catch (err) {
      const message = (err as Error).message;
      setSignIn(message === "Sign in first.");
      setProblem(message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!notice) void pair();
    // Once, on arrival; after a revoked session, wait for a click.
  }, []);
  return (
    <main className="page stack-v">
      <h1>Officer console</h1>
      {notice && <p className="banner">{notice}</p>}
      {signIn ? (
        <p>
          <a
            className="btn btn-primary"
            href={`/meetings?next=${encodeURIComponent(location.pathname)}`}
          >
            Sign in to open the console
          </a>
        </p>
      ) : (
        <>
          {problem && <p className="banner">{problem}</p>}
          <button className="btn-primary" disabled={busy} onClick={pair}>
            {busy ? "Opening…" : "Open the console with my account"}
          </button>
        </>
      )}
      <p className="muted small">
        <a href="/meetings">Your meetings</a>
        {!CLOUD &&
          " · On the meeting computer, the host console can pair this device instead."}
      </p>
    </main>
  );
}
