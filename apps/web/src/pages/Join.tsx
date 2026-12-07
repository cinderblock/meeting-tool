import { PresenterRemote } from "./PresenterRemote.tsx";
import { useEffect, useState } from "react";
import {
  ENTRY_KIND_LABELS,
  INTERRUPT_KINDS,
  type EntryKind,
  type JoinResponse,
  type Location,
  type MeetingView,
  type Stance,
  VOTE_CHOICES,
} from "@meeting/core";
import {
  CHOICE_LABELS,
  ResultBadge,
  ruleText,
  TallyBars,
} from "../components/vote.tsx";
import { ScrollHome } from "../components/ScrollHome.tsx";
import {
  confirmTwice,
  Person,
  PhaseBadge,
  ReasonBadges,
  TimeBar,
  useToast,
} from "../components/bits.tsx";
import { useConnection, useNow, type Connection } from "../lib/connection.ts";
import { useLayoutWatch } from "../lib/layout.ts";
import { at } from "../lib/base.ts";
import { api, useToken } from "../lib/session.ts";

/** A check-in link carries its code in the fragment: `/join#checkin=<code>`. */
function checkinCode(): string | null {
  return new URLSearchParams(location.hash.slice(1)).get("checkin");
}

/** The member's phone: join once, then get on the stack in one tap. */
export function Join() {
  const [token, setToken] = useToken("member");
  const [checkin, setCheckin] = useState<{
    code: string;
    error: string | null;
  } | null>(() => {
    const code = checkinCode();
    return code ? { code, error: null } : null;
  });
  const { conn, view, viewer, status, tokenRejected, revoked } = useConnection(
    checkin ? null : token,
  );
  const [toast, showToast] = useToast();
  useLayoutWatch(conn, "join");

  // A check-in link: trade its code for this device's member token, once.
  useEffect(() => {
    if (!checkin || checkin.error) return;
    api<JoinResponse>(at("/api/checkin"), {
      body: { code: checkin.code },
    }).then(
      (res) => {
        history.replaceState(null, "", location.pathname);
        setToken(res.token);
        setCheckin(null);
      },
      (err: Error) => {
        history.replaceState(null, "", location.pathname);
        setCheckin({ code: checkin.code, error: err.message });
      },
    );
  }, []);

  const joined = viewer?.kind === "member";
  const needsJoin = !token || tokenRejected || revoked !== null;

  if (checkin)
    return (
      <main className="page stack-v">
        {checkin.error ? (
          <>
            <h1>Check-in link</h1>
            <p className="banner">{checkin.error}</p>
            {token && (
              <button className="btn-primary" onClick={() => setCheckin(null)}>
                Back to the meeting
              </button>
            )}
          </>
        ) : (
          <p className="empty">Checking you in…</p>
        )}
      </main>
    );

  return (
    <main className="page">
      {status !== "open" && <div className="banner">Reconnecting…</div>}
      {view && view.meeting.practiceRun !== null && (
        <div className="banner">
          Practice run {view.meeting.practiceRun}: nothing here counts.
        </div>
      )}
      {needsJoin && view?.meeting.config.joining === "links" ? (
        <div className="stack-v">
          <h1>{view.meeting.title}</h1>
          {revoked && <p className="banner">{revoked}</p>}
          <p>
            This meeting lets people in with their own check-in link. Ask at the
            check-in desk for yours, then open it on this phone.
          </p>
        </div>
      ) : needsJoin ? (
        <JoinForm
          title={view?.meeting.title}
          notice={
            revoked ??
            (tokenRejected
              ? "Your session has ended. Please join again."
              : null)
          }
          onJoined={setToken}
        />
      ) : !joined || !view?.me ? (
        <p className="empty">Connecting…</p>
      ) : (
        <Member
          view={view}
          conn={conn}
          showToast={showToast}
          onLeave={() => setToken(null)}
        />
      )}
      {toast}
    </main>
  );
}

function JoinForm({
  title,
  notice,
  onJoined,
}: {
  title: string | undefined;
  notice: string | null;
  onJoined: (token: string) => void;
}) {
  const [name, setName] = useState("");
  const [pronouns, setPronouns] = useState("");
  const [location, setLocation] = useState<Location>("room");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<JoinResponse>(at("/api/join"), {
        body: { name, pronouns, location },
      });
      onJoined(res.token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack-v" onSubmit={submit}>
      <h1>{title ?? "Join the meeting"}</h1>
      {notice && <p className="banner">{notice}</p>}
      <p className="muted">
        Your name is shown on the stack, on the screen in the room and on Zoom.
      </p>
      <label>
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          maxLength={80}
          required
          autoFocus
        />
      </label>
      <label>
        Pronouns <span className="faint small">(optional)</span>
        <input
          value={pronouns}
          onChange={(e) => setPronouns(e.target.value)}
          maxLength={40}
          placeholder="she/her, they/them…"
        />
      </label>
      <div className="stack-v" style={{ gap: "0.3rem" }}>
        <span style={{ fontWeight: 550, fontSize: "0.9rem" }}>
          Where are you?
        </span>
        <div className="segmented">
          <button
            type="button"
            aria-pressed={location === "room"}
            onClick={() => setLocation("room")}
          >
            In the room
          </button>
          <button
            type="button"
            aria-pressed={location === "remote"}
            onClick={() => setLocation("remote")}
          >
            Online
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn-primary btn-big" disabled={busy || !name.trim()}>
        Join
      </button>
    </form>
  );
}

function Member({
  view,
  conn,
  showToast,
  onLeave,
}: {
  view: MeetingView;
  conn: Connection;
  showToast: (m: string) => void;
  onLeave: () => void;
}) {
  const now = useNow(conn, 500);
  const [picking, setPicking] = useState(false);
  const me = view.me!;
  const item = view.agenda.find((i) => i.id === view.currentItemId) ?? null;
  const floor = view.floor;
  const speaking =
    floor?.speaker?.person.id === me.person.id ? floor.speaker : null;
  const myQueued =
    floor?.queue
      .map((q, i) => ({ q, position: i + 1 }))
      .filter(({ q }) => q.person.id === me.person.id) ?? [];

  const run = async (command: Parameters<Connection["send"]>[0]) => {
    const result = await conn.send(command);
    if (!result.ok) showToast(result.error);
    return result.ok;
  };

  return (
    <div className="stack-v">
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div className="stack-v" style={{ gap: "0.2rem", flex: 1 }}>
          <span className="small muted">{view.meeting.title}</span>
          <h1>{item?.title ?? "Waiting to begin"}</h1>
        </div>
        <PhaseBadge phase={view.meeting.phase} />
      </header>

      <PresenterRemote view={view} run={run} now={now} />

      <MemberVote view={view} run={run} />

      {speaking ? (
        <section className="card" style={{ borderColor: "var(--accent)" }}>
          <h2 style={{ fontSize: "1.4rem" }}>You have the floor</h2>
          <div
            style={{ fontSize: "2rem", fontWeight: 750, marginTop: "0.4rem" }}
          >
            <TimeBar
              clock={speaking.clock}
              limitMs={speaking.limitMs}
              now={now}
            />
          </div>
          {speaking.paused && (
            <span className="badge badge-warn">Paused by the facilitator</span>
          )}
        </section>
      ) : myQueued.length > 0 ? (
        myQueued.map(({ q, position }) => (
          <section key={q.id} className="card row">
            <div className="stack-v" style={{ gap: "0.2rem", flex: 1 }}>
              <span style={{ fontSize: "1.5rem", fontWeight: 750 }}>
                {position === 1 ? "You're next" : `You're #${position}`}
              </span>
              <span className="row" style={{ gap: "0.3rem" }}>
                <span className="muted">{ENTRY_KIND_LABELS[q.kind]}</span>
                <ReasonBadges entry={q} reason={q.reason} />
              </span>
            </div>
            <button
              className="btn-danger"
              onClick={() => run({ type: "stack.withdraw", entryId: q.id })}
            >
              Withdraw
            </button>
          </section>
        ))
      ) : null}

      {item ? (
        picking ? (
          <StackPicker
            debate={item.debateMode}
            canSpeak={
              !speaking && !myQueued.some(({ q }) => q.kind === "speak")
            }
            selfPriorityEnabled={view.meeting.config.selfPriorityEnabled}
            onCancel={() => setPicking(false)}
            onPick={async (kind, stance, selfPriority) => {
              if (
                await run({ type: "stack.request", kind, stance, selfPriority })
              )
                setPicking(false);
            }}
          />
        ) : (
          <button
            className="btn-primary btn-big"
            disabled={!item.stackOpen}
            onClick={() => setPicking(true)}
          >
            {!item.stackOpen
              ? "The stack is closed"
              : speaking || myQueued.some(({ q }) => q.kind === "speak")
                ? "Raise a point or question"
                : "Get on the stack"}
          </button>
        )
      ) : (
        <p className="empty">
          The stack opens when the first agenda item starts.
        </p>
      )}

      {item && (
        <button
          className={`btn-big ${me.elmoRaised ? "btn-on" : ""}`}
          aria-pressed={me.elmoRaised}
          onClick={() =>
            run({ type: me.elmoRaised ? "elmo.lower" : "elmo.raise" })
          }
          title="Enough, Let's Move On"
        >
          {me.elmoRaised
            ? "ELMO raised (tap to lower)"
            : "ELMO: Enough, let's move on"}
          {floor && floor.elmoCount > 0 && (
            <span className="badge">{floor.elmoCount}</span>
          )}
        </button>
      )}

      {floor && (floor.speaker || floor.queue.length > 0) && (
        <section className="card">
          <h2>Stack</h2>
          <ScrollHome
            label="Speaking stack"
            resetKey={floor.speaker?.id ?? null}
          >
            <ol className="list">
              {floor.speaker && (
                <li>
                  <span
                    className="pos"
                    style={{
                      background: "var(--accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    ▶
                  </span>
                  <Person person={floor.speaker.person} />
                </li>
              )}
              {floor.queue.map((q, i) => (
                <li key={q.id}>
                  <span className="pos">{i + 1}</span>
                  <span style={{ flex: 1 }}>
                    <Person person={q.person} />{" "}
                    <ReasonBadges entry={q} reason={q.reason} />
                  </span>
                </li>
              ))}
            </ol>
          </ScrollHome>
        </section>
      )}

      <Profile view={view} run={run} onLeave={onLeave} />
    </div>
  );
}

/**
 * The ballot. Big, unmissable buttons while a vote is open, the member's
 * current choice clearly marked, and changeable until the chair closes it.
 */
function MemberVote({
  view,
  run,
}: {
  view: MeetingView;
  run: (c: Parameters<Connection["send"]>[0]) => Promise<boolean>;
}) {
  const vote = view.vote;
  const me = view.me!;
  if (!vote) return null;
  if (vote.status !== "open") {
    const result = vote.result;
    return (
      <section className="card stack-v">
        <header style={{ marginBottom: 0 }}>
          <h2 style={{ flex: 1 }}>Vote result</h2>
          {result && <ResultBadge passed={result.passed} />}
        </header>
        <p className="vote-question">{vote.question}</p>
        {result && <TallyBars tally={result.total} />}
        {vote.revisions.length > 0 && (
          <span className="small muted">
            Corrected after it closed: a room's count was revised.
          </span>
        )}
        {me.ballot ? (
          <span className="small muted">
            You voted {CHOICE_LABELS[me.ballot].toLowerCase()}.
          </span>
        ) : me.voted ? (
          <span className="small muted">Your secret ballot was counted.</span>
        ) : (
          me.voteMethod === "hand" && (
            <span className="small muted">You voted by hand.</span>
          )
        )}
      </section>
    );
  }
  const secret = vote.mode === "secret";
  const onDevices =
    vote.eligible - vote.rooms.reduce((n, r) => n + r.handVoters, 0);
  return (
    <section className="card stack-v vote-card" aria-live="polite">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Vote now</h2>
        <span className="small muted tabular">
          {vote.cast} of {onDevices} voted in the app
        </span>
      </header>
      <p className="vote-question">{vote.question}</p>
      <span className="small muted">{ruleText(vote)}</span>
      {me.voteMethod === "device" ? (
        secret && me.voted ? (
          <p className="banner" style={{ margin: 0 }}>
            Your secret ballot is in. Nobody can see how you voted, and it can't
            be changed.
          </p>
        ) : (
          <>
            <div className="vote-buttons">
              {VOTE_CHOICES.map((c) => (
                <button
                  key={c}
                  className={`btn-big choice-${c} ${me.ballot === c ? "chosen" : ""}`}
                  aria-pressed={me.ballot === c}
                  onClick={() => {
                    if (
                      secret &&
                      !confirmTwice(
                        `Cast a secret ballot: ${CHOICE_LABELS[c]}? It can't be changed.`,
                      )
                    )
                      return;
                    run({ type: "vote.cast", voteId: vote.id, choice: c });
                  }}
                >
                  {me.ballot === c && "✓ "}
                  {CHOICE_LABELS[c]}
                </button>
              ))}
            </div>
            <span className="small muted">
              {me.ballot
                ? `Recorded: ${CHOICE_LABELS[me.ballot]}. You can change it until the vote closes.`
                : secret
                  ? "Secret ballot: nobody will see how you voted. You can't change it once it's cast."
                  : vote.mode === "roll_call"
                    ? "Roll call: everyone will see how you voted."
                    : "Only officers can see how you voted."}
            </span>
          </>
        )
      ) : me.voteMethod === "hand" ? (
        <p className="banner" style={{ margin: 0 }}>
          You're voting by hand{me.room ? ` in ${me.room}` : ""}: raise your
          hand or placard when the chair calls for it, and the tellers will
          count you.
        </p>
      ) : me.canVote ? (
        <p className="banner" style={{ margin: 0 }}>
          You were credentialed after this vote opened, so you'll vote from the
          next one.
        </p>
      ) : (
        <p className="banner" style={{ margin: 0 }}>
          You aren't credentialed to vote in this meeting. If you're a member,
          check in with the credentials desk (or the chat, if you're online).
        </p>
      )}
    </section>
  );
}

function StackPicker({
  debate,
  canSpeak,
  selfPriorityEnabled,
  onPick,
  onCancel,
}: {
  debate: boolean;
  /** False once they're already waiting to speak (or speaking). */
  canSpeak: boolean;
  selfPriorityEnabled: boolean;
  onPick: (
    kind: EntryKind,
    stance: Stance | null,
    selfPriority: boolean,
  ) => void;
  onCancel: () => void;
}) {
  const [selfPriority, setSelfPriority] = useState(false);
  return (
    <section className="card stack-v">
      <h2>What do you want to do?</h2>
      {!canSpeak ? null : debate ? (
        <div
          className="row"
          style={{ flexWrap: "nowrap", alignItems: "stretch" }}
        >
          <button
            className="btn-primary btn-big"
            onClick={() => onPick("speak", "for", selfPriority)}
          >
            Speak for
          </button>
          <button
            className="btn-primary btn-big"
            onClick={() => onPick("speak", "against", selfPriority)}
          >
            Speak against
          </button>
        </div>
      ) : (
        <button
          className="btn-primary btn-big"
          onClick={() => onPick("speak", null, selfPriority)}
        >
          Speak
        </button>
      )}
      {canSpeak && selfPriorityEnabled && (
        <label className="inline">
          <input
            type="checkbox"
            checked={selfPriority}
            onChange={(e) => setSelfPriority(e.target.checked)}
          />
          <span>
            Progressive stack priority{" "}
            <span className="faint small">(private: never shown or saved)</span>
          </span>
        </label>
      )}
      <div className="small muted">These go ahead of the speaking stack:</div>
      {INTERRUPT_KINDS.map((kind) => (
        <button key={kind} onClick={() => onPick(kind, null, false)}>
          {ENTRY_KIND_LABELS[kind]}
        </button>
      ))}
      <button className="btn-small" onClick={onCancel}>
        Cancel
      </button>
    </section>
  );
}

function Profile({
  view,
  run,
  onLeave,
}: {
  view: MeetingView;
  run: (c: Parameters<Connection["send"]>[0]) => Promise<boolean>;
  onLeave: () => void;
}) {
  const me = view.me!;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.person.name);
  const [pronouns, setPronouns] = useState(me.person.pronouns);

  if (!editing) {
    return (
      <footer
        className="row small muted"
        style={{ justifyContent: "space-between" }}
      >
        <span>
          Joined as <Person person={me.person} />
        </span>
        <button className="btn-small" onClick={() => setEditing(true)}>
          Edit
        </button>
      </footer>
    );
  }
  return (
    <form
      className="card stack-v"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          await run({
            type: "participant.update",
            id: me.person.id,
            changes: { name, pronouns },
          })
        ) {
          setEditing(false);
        }
      }}
    >
      <label>
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          required
        />
      </label>
      <label>
        Pronouns
        <input
          value={pronouns}
          onChange={(e) => setPronouns(e.target.value)}
          maxLength={40}
        />
      </label>
      <div className="segmented">
        <button
          type="button"
          aria-pressed={me.person.location === "room"}
          onClick={() =>
            run({
              type: "participant.update",
              id: me.person.id,
              changes: { location: "room" },
            })
          }
        >
          In the room
        </button>
        <button
          type="button"
          aria-pressed={me.person.location === "remote"}
          onClick={() =>
            run({
              type: "participant.update",
              id: me.person.id,
              changes: { location: "remote" },
            })
          }
        >
          Online
        </button>
      </div>
      <div className="row">
        <button className="btn-primary">Save</button>
        <button type="button" onClick={() => setEditing(false)}>
          Cancel
        </button>
        <span className="spacer" />
        <button type="button" className="btn-danger" onClick={onLeave}>
          Leave this device
        </button>
      </div>
    </form>
  );
}
