import { useState } from "react";
import {
  PROGRESSIVE_TIER_LABELS,
  elapsed,
  formatDuration,
  type AgendaItem,
  type AgendaKind,
  type CheckinLinkRequest,
  type CheckinLinkResponse,
  type DisplayLayout,
  type Location,
  type MeetingView,
  type ProgressiveTier,
} from "@meeting/core";
import {
  confirmTwice,
  fromMinutes,
  Handout,
  Segmented,
  minutes,
  Person,
  type Run,
} from "../components/bits.tsx";
import { useNow, type Connection } from "../lib/connection.ts";
import { at, CLOUD } from "../lib/base.ts";
import { useAccountsEnabled } from "../lib/passkey.ts";
import { api } from "../lib/session.ts";

const KINDS: { value: AgendaKind; label: string }[] = [
  { value: "business", label: "Business" },
  { value: "discussion", label: "Discussion" },
  { value: "presentation", label: "Presentation" },
  { value: "report", label: "Report" },
  { value: "breakout", label: "Breakout" },
  { value: "break", label: "Break" },
  { value: "other", label: "Other" },
];

// ------------------------------------------------------------------ agenda

export function AgendaPanel({
  view,
  conn,
  run,
  isChair,
}: {
  view: MeetingView;
  conn: Connection;
  run: Run;
  isChair: boolean;
}) {
  const now = useNow(conn, 1000);
  const [editing, setEditing] = useState<string | null>(null);
  const planned = view.agenda.reduce((sum, i) => sum + (i.plannedMs ?? 0), 0);
  const spent = view.agenda.reduce((sum, i) => sum + elapsed(i.clock, now), 0);
  const remainingPlanned = view.agenda
    .filter((i) => i.status !== "done")
    .reduce(
      (sum, i) => sum + Math.max(0, (i.plannedMs ?? 0) - elapsed(i.clock, now)),
      0,
    );

  return (
    <section className="card">
      <header>
        <h2 style={{ flex: 1 }}>Agenda</h2>
        {planned > 0 && (
          <span
            className="small muted tabular"
            title="Time spent / time planned"
          >
            {formatDuration(spent)} / {formatDuration(planned)}
          </span>
        )}
      </header>
      {planned > 0 && view.meeting.phase !== "ended" && (
        <p className="small faint" style={{ marginTop: "-0.4rem" }}>
          On plan, the rest takes {formatDuration(remainingPlanned)}: done about{" "}
          {new Date(now + remainingPlanned).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })}
          .
        </p>
      )}
      {view.agenda.length === 0 && (
        <p className="empty">No agenda items yet.</p>
      )}
      <div>
        {view.agenda.map((item, index) =>
          editing === item.id ? (
            <ItemEditor
              key={item.id}
              item={item}
              onCancel={() => setEditing(null)}
              onSave={async (changes) => {
                if (await run({ type: "agenda.update", id: item.id, changes }))
                  setEditing(null);
              }}
              onRemove={async () => {
                if (await run({ type: "agenda.remove", id: item.id }))
                  setEditing(null);
              }}
              onMove={(delta) => {
                const target = index + delta;
                if (target >= 0 && target < view.agenda.length) {
                  run({ type: "agenda.move", id: item.id, index: target });
                }
              }}
              canMoveUp={index > 0}
              canMoveDown={index < view.agenda.length - 1}
            />
          ) : (
            <div key={item.id} className={`agenda-item ${item.status}`}>
              <span className="tabular faint">{index + 1}</span>
              <span className="agenda-title">
                {item.title}
                <div className="small faint" style={{ fontWeight: 450 }}>
                  {KINDS.find((k) => k.value === item.kind)?.label}
                  {(item.status !== "pending" || item.plannedMs !== null) &&
                    " · "}
                  {item.status !== "pending" &&
                    formatDuration(elapsed(item.clock, now))}
                  {item.status !== "pending" &&
                    item.plannedMs !== null &&
                    " / "}
                  {item.plannedMs !== null && formatDuration(item.plannedMs)}
                </div>
              </span>
              <span className="row" style={{ gap: "0.25rem" }}>
                {item.status === "active" ? (
                  <button
                    className="btn-small"
                    onClick={() =>
                      run({ type: "agenda.complete", id: item.id })
                    }
                  >
                    Finish
                  </button>
                ) : item.status === "done" ? (
                  <button
                    className="btn-small"
                    onClick={() =>
                      run({ type: "agenda.activate", id: item.id })
                    }
                  >
                    Return to
                  </button>
                ) : (
                  <button
                    className="btn-small btn-primary"
                    onClick={() =>
                      run({ type: "agenda.activate", id: item.id })
                    }
                  >
                    Start
                  </button>
                )}
                {isChair && (
                  <button
                    className="btn-small"
                    onClick={() => setEditing(item.id)}
                  >
                    Edit
                  </button>
                )}
              </span>
            </div>
          ),
        )}
      </div>
      {isChair && <AddItem run={run} />}
    </section>
  );
}

function AddItem({ run }: { run: Run }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<AgendaKind>("discussion");
  const [mins, setMins] = useState("");
  return (
    <form
      className="stack-v"
      style={{ marginTop: "0.75rem", gap: "0.5rem" }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          await run({
            type: "agenda.add",
            title,
            kind,
            plannedMs: fromMinutes(mins),
          })
        ) {
          setTitle("");
          setMins("");
        }
      }}
    >
      <input
        placeholder="Add an agenda item…"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={80}
      />
      {title.trim() && (
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as AgendaKind)}
          >
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          <input
            inputMode="numeric"
            placeholder="Minutes"
            value={mins}
            onChange={(e) => setMins(e.target.value)}
            style={{ width: "7rem" }}
          />
          <button className="btn-primary">Add</button>
        </div>
      )}
    </form>
  );
}

function ItemEditor({
  item,
  onSave,
  onCancel,
  onRemove,
  onMove,
  canMoveUp,
  canMoveDown,
}: {
  item: AgendaItem;
  onSave: (changes: Partial<AgendaItem>) => void;
  onCancel: () => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const [title, setTitle] = useState(item.title);
  const [kind, setKind] = useState(item.kind);
  const [notes, setNotes] = useState(item.notes);
  const [planned, setPlanned] = useState(minutes(item.plannedMs));
  const [limit, setLimit] = useState(
    item.speakerLimitMs === null ? "" : String(item.speakerLimitMs / 1000),
  );
  const [debate, setDebate] = useState(item.debateMode);

  return (
    <form
      className="stack-v"
      style={{ padding: "0.75rem 0", borderBottom: "1px solid var(--border)" }}
      onSubmit={(e) => {
        e.preventDefault();
        const seconds = Number(limit);
        onSave({
          title,
          kind,
          notes,
          plannedMs: fromMinutes(planned),
          speakerLimitMs:
            limit.trim() === "" || !Number.isFinite(seconds)
              ? null
              : Math.round(seconds * 1000),
          debateMode: debate,
        });
      }}
    >
      <label>
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          required
        />
      </label>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <label style={{ flex: 1 }}>
          Kind
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as AgendaKind)}
          >
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label style={{ width: "6rem" }}>
          Minutes
          <input
            inputMode="numeric"
            value={planned}
            onChange={(e) => setPlanned(e.target.value)}
          />
        </label>
        <label style={{ width: "8rem" }} title="Blank uses the meeting default">
          Speaker secs
          <input
            inputMode="numeric"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder="default"
          />
        </label>
      </div>
      <label>
        Notes{" "}
        <span className="faint small">
          (shown on the display: motion text, presenter, links)
        </span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={4000}
        />
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={debate}
          onChange={(e) => setDebate(e.target.checked)}
        />
        Debate: alternate speakers for and against
      </label>
      <div className="row">
        <button className="btn-primary">Save</button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <span className="spacer" />
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={() => onMove(-1)}
          title="Move earlier"
        >
          ↑
        </button>
        <button
          type="button"
          disabled={!canMoveDown}
          onClick={() => onMove(1)}
          title="Move later"
        >
          ↓
        </button>
        {item.status === "pending" && (
          <button type="button" className="btn-danger" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ timers

const PRESETS = [1, 2, 3, 5, 10, 15];

export function TimersPanel({
  view,
  conn,
  run,
}: {
  view: MeetingView;
  conn: Connection;
  run: Run;
}) {
  const now = useNow(conn, 250);
  const [label, setLabel] = useState("");
  const [mins, setMins] = useState("5");
  const current = view.agenda.find((i) => i.id === view.currentItemId);

  return (
    <section className="card">
      <header>
        <h2>Timers</h2>
      </header>
      {view.timers.length > 0 && (
        <ul className="list">
          {view.timers.map((t) => {
            const spent = elapsed(t.clock, now);
            const value = t.durationMs === null ? spent : t.durationMs - spent;
            const running = t.clock.runningSince !== null;
            return (
              <li key={t.id}>
                <span style={{ flex: 1 }}>
                  <span className="person-name">{t.label}</span>
                  <div
                    className={`tabular ${value < 0 ? "error" : ""}`}
                    style={{ fontSize: "1.3rem", fontWeight: 700 }}
                  >
                    {value < 0
                      ? `+${formatDuration(-value)}`
                      : formatDuration(value)}
                  </div>
                </span>
                <button
                  className="btn-small"
                  onClick={() =>
                    run({
                      type: running ? "timer.pause" : "timer.start",
                      id: t.id,
                    })
                  }
                >
                  {running ? "Pause" : "Start"}
                </button>
                <button
                  className="btn-small"
                  onClick={() => run({ type: "timer.reset", id: t.id })}
                >
                  Reset
                </button>
                <button
                  className="btn-small btn-danger"
                  onClick={() => run({ type: "timer.delete", id: t.id })}
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="stack-v"
        style={{ gap: "0.5rem", marginTop: "0.5rem" }}
        onSubmit={async (e) => {
          e.preventDefault();
          const durationMs = fromMinutes(mins);
          const fallback =
            current?.kind === "presentation"
              ? "Presentation"
              : current?.kind === "breakout"
                ? "Breakout"
                : "Timer";
          if (
            await run({
              type: "timer.create",
              label: label.trim() || fallback,
              durationMs,
              itemId: current?.id ?? null,
              start: true,
            })
          ) {
            setLabel("");
          }
        }}
      >
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input
            placeholder="Label (optional)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
          />
          <input
            inputMode="numeric"
            value={mins}
            onChange={(e) => setMins(e.target.value)}
            style={{ width: "5rem" }}
            title="Minutes; blank for a stopwatch"
          />
          <button className="btn-primary">Start</button>
        </div>
        <div className="row" style={{ gap: "0.25rem" }}>
          {PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              className="btn-small"
              onClick={() => setMins(String(m))}
            >
              {m}m
            </button>
          ))}
          <button
            type="button"
            className="btn-small"
            onClick={() => setMins("")}
            title="Counts up"
          >
            Stopwatch
          </button>
        </div>
      </form>
    </section>
  );
}

// ----------------------------------------------------------------- display

const LAYOUTS: { value: Exclude<DisplayLayout, "slides">; label: string }[] = [
  { value: "standard", label: "Floor" },
  { value: "stack", label: "Stack" },
  { value: "agenda", label: "Agenda" },
  { value: "message", label: "Message" },
];

export function DisplayPanel({ view, run }: { view: MeetingView; run: Run }) {
  const [message, setMessage] = useState(view.display.message);
  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Display</h2>
        <a
          className="small"
          href={at("/display")}
          target="_blank"
          rel="noreferrer"
        >
          Open
        </a>
      </header>
      <div className="segmented">
        {LAYOUTS.map((l) => (
          <button
            key={l.value}
            aria-pressed={view.display.layout === l.value}
            onClick={() =>
              run({ type: "display.set", changes: { layout: l.value } })
            }
          >
            {l.label}
          </button>
        ))}
      </div>
      <form
        className="row"
        style={{ flexWrap: "nowrap" }}
        onSubmit={(e) => {
          e.preventDefault();
          run({ type: "display.set", changes: { message } });
        }}
      >
        <input
          placeholder="Message or announcement"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={500}
        />
        <button>Show</button>
        {view.display.message && (
          <button
            type="button"
            onClick={() => {
              setMessage("");
              run({ type: "display.set", changes: { message: "" } });
            }}
          >
            Clear
          </button>
        )}
      </form>
      <label className="inline">
        <input
          type="checkbox"
          checked={view.display.showJoinCode}
          onChange={(e) =>
            run({
              type: "display.set",
              changes: { showJoinCode: e.target.checked },
            })
          }
        />
        Show the join QR code
      </label>
    </section>
  );
}

// ------------------------------------------------------------ participants

export function ParticipantsPanel({
  view,
  run,
  token,
}: {
  view: MeetingView;
  run: Run;
  token: string;
}) {
  const people = view.officer!.participants;
  const [filter, setFilter] = useState("");
  const [handout, setHandout] = useState<
    (CheckinLinkResponse & { name: string }) | null
  >(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const issue = async (request: CheckinLinkRequest, name: string) => {
    setLinkError(null);
    try {
      const link = await api<CheckinLinkResponse>(at("/api/checkin-links"), {
        body: request,
        token,
      });
      setHandout({ ...link, name });
      return link;
    } catch (err) {
      setLinkError((err as Error).message);
      return null;
    }
  };
  const [onlyUncredentialed, setOnlyUncredentialed] = useState(false);
  const shown = people.filter(
    (p) =>
      p.name.toLowerCase().includes(filter.toLowerCase()) &&
      (!onlyUncredentialed || !p.voting),
  );
  const room = people.filter((p) => p.location === "room").length;
  const voting = people.filter((p) => p.voting).length;
  const anyone = view.meeting.config.voterEligibility === "anyone";
  const rooms = view.meeting.config.rooms;
  return (
    <details className="card">
      <summary>
        Participants{" "}
        <span className="faint small">
          {people.length} · {room} in the room · {people.length - room} online ·{" "}
          {anyone ? "anyone may vote" : `${voting} voting`}
        </span>
      </summary>
      {handout ? (
        <div className="stack-v" style={{ margin: "0.5rem 0" }}>
          <strong>{handout.name}'s check-in link</strong>
          <span className="small muted">
            Have them scan it, or send it to them. Making a new one signs out
            the phone this one let in.
          </span>
          <Handout
            url={handout.url}
            expiresAt={handout.expiresAt}
            label={`check-in link for ${handout.name}`}
            onClose={() => setHandout(null)}
          />
        </div>
      ) : (
        <CheckIn
          canVote={!anyone}
          onCheckIn={async (request, voting) => {
            const link = await issue(request, request.name);
            if (link && voting)
              await run({
                type: "participant.credential",
                id: link.participantId,
                voting: true,
              });
            return link !== null;
          }}
        />
      )}
      {linkError && <p className="error">{linkError}</p>}
      <div className="row" style={{ margin: "0.5rem 0", flexWrap: "nowrap" }}>
        <input
          placeholder="Filter…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {!anyone && (
          <label className="inline small" style={{ whiteSpace: "nowrap" }}>
            <input
              type="checkbox"
              checked={onlyUncredentialed}
              onChange={(e) => setOnlyUncredentialed(e.target.checked)}
            />
            Not voting
          </label>
        )}
      </div>
      <ul className="list">
        {shown.map((p) => (
          <li key={p.id} className="participant">
            <span
              className="stack-v"
              style={{ flex: "1 1 16rem", minWidth: 0, gap: "0.25rem" }}
            >
              <Person person={p} />
              {(anyone || p.voting) && p.location === "room" && (
                <VotingMethod person={p} rooms={rooms} run={run} />
              )}
            </span>
            <button
              className="btn-small"
              onClick={() => void issue({ participantId: p.id }, p.name)}
            >
              Link
            </button>
            {!anyone && (
              <button
                className={`btn-small ${p.voting ? "btn-on" : ""}`}
                aria-pressed={p.voting}
                onClick={() =>
                  run({
                    type: "participant.credential",
                    id: p.id,
                    voting: !p.voting,
                  })
                }
              >
                {p.voting ? "Voting" : "Credential"}
              </button>
            )}
            <button
              className="btn-small btn-danger"
              onClick={() => {
                if (confirmTwice(`Remove ${p.name}?`))
                  run({ type: "participant.remove", id: p.id });
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

type Participant = NonNullable<MeetingView["officer"]>["participants"][number];

/**
 * The check-in desk: someone arrives, an officer types their name and hands
 * them their own link as a QR code. It works once, on the phone that opens it.
 */
function CheckIn({
  canVote,
  onCheckIn,
}: {
  canVote: boolean;
  onCheckIn: (
    request: { name: string; location: Location },
    voting: boolean,
  ) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [location, setLocation] = useState<Location>("room");
  const [voting, setVoting] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="stack-v"
      style={{ gap: "0.4rem", margin: "0.5rem 0" }}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        if (await onCheckIn({ name: name.trim(), location }, canVote && voting))
          setName("");
        setBusy(false);
      }}
    >
      <label>
        Check someone in
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Their name"
          maxLength={80}
        />
      </label>
      <div className="row" style={{ gap: "0.4rem" }}>
        <Segmented
          label="Where they are"
          value={location}
          onChange={setLocation}
          options={[
            ["room", "In the room"],
            ["remote", "Online"],
          ]}
        />
        {canVote && (
          <Segmented
            label="Voting"
            value={voting ? "yes" : "no"}
            onChange={(v) => setVoting(v === "yes")}
            options={[
              ["yes", "Member, can vote"],
              ["no", "Not voting"],
            ]}
          />
        )}
      </div>
      <button className="btn-primary" disabled={busy || !name.trim()}>
        Check in and show their link
      </button>
    </form>
  );
}

/**
 * How an in-room voter votes, and in which room: one method each, so a hand
 * voter can't also vote in the app. A change applies from the next vote.
 */
function VotingMethod({
  person,
  rooms,
  run,
}: {
  person: Participant;
  rooms: string[];
  run: Run;
}) {
  const set = (method: "device" | "hand", room: string | null) =>
    run({ type: "participant.set_voting", id: person.id, method, room });
  return (
    <span className="row" style={{ gap: "0.4rem" }}>
      <Segmented
        label={`How ${person.name} votes`}
        value={person.method}
        onChange={(m) => set(m, person.room ?? rooms[0] ?? null)}
        options={[
          ["device", "In the app"],
          ["hand", "By hand"],
        ]}
      />
      {rooms.length > 1 && (
        <Segmented
          label={`Room for ${person.name}`}
          value={person.room ?? ""}
          onChange={(room) => set(person.method, room)}
          options={rooms.map((r) => [r, r] as const)}
        />
      )}
    </span>
  );
}

/** The rooms hand counts are kept for. The first is where arrivals land. */
function RoomsSetting({ rooms, run }: { rooms: string[]; run: Run }) {
  const [name, setName] = useState("");
  const setRooms = (next: string[]) =>
    run({ type: "meeting.configure", config: { rooms: next } });
  return (
    <div>
      <span>Rooms</span>
      <p className="small faint" style={{ margin: "0.2rem 0 0.4rem" }}>
        Hand counts are kept per room. Add one for an overflow room.
      </p>
      <ul className="list">
        {rooms.map((r) => (
          <li key={r}>
            <span style={{ flex: 1 }}>{r}</span>
            {rooms.length > 1 && (
              <button
                className="btn-small btn-danger"
                onClick={() => setRooms(rooms.filter((x) => x !== r))}
              >
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
      {rooms.length < 10 && (
        <form
          className="row"
          style={{ flexWrap: "nowrap", marginTop: "0.4rem" }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await setRooms([...rooms, name.trim()])) setName("");
          }}
        >
          <input
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            aria-label="New room"
            placeholder="Overflow room"
          />
          <button disabled={!name.trim()}>Add room</button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- settings

export function SettingsPanel({ view, run }: { view: MeetingView; run: Run }) {
  const config = view.meeting.config;
  const [title, setTitle] = useState(view.meeting.title);
  const [limit, setLimit] = useState(
    config.speakerLimitMs === null ? "" : String(config.speakerLimitMs / 1000),
  );
  const [elmo, setElmo] = useState(
    config.elmoThreshold === null ? "" : String(config.elmoThreshold),
  );
  const tiers = config.progressiveTiers;
  const allTiers = Object.keys(PROGRESSIVE_TIER_LABELS) as ProgressiveTier[];
  const unused = allTiers.filter((t) => !tiers.includes(t));
  const setTiers = (progressiveTiers: ProgressiveTier[]) =>
    run({ type: "meeting.configure", config: { progressiveTiers } });

  return (
    <details className="card">
      <summary>Settings</summary>
      <div className="stack-v" style={{ marginTop: "0.75rem" }}>
        <form
          className="row"
          style={{ flexWrap: "nowrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            run({ type: "meeting.rename", title });
          }}
        >
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            aria-label="Meeting title"
          />
          <button>Rename</button>
        </form>
        <form
          className="row"
          style={{ flexWrap: "nowrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(limit);
            run({
              type: "meeting.configure",
              config: {
                speakerLimitMs:
                  limit.trim() === "" || !Number.isFinite(n)
                    ? null
                    : Math.round(n * 1000),
              },
            });
          }}
        >
          <label style={{ flex: 1 }}>
            Speaker time limit (seconds; blank for none)
            <input
              inputMode="numeric"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </label>
          <button style={{ alignSelf: "flex-end" }}>Set</button>
        </form>
        <form
          className="row"
          style={{ flexWrap: "nowrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(elmo);
            run({
              type: "meeting.configure",
              config: {
                elmoThreshold:
                  elmo.trim() === "" || !Number.isInteger(n) || n < 1
                    ? null
                    : n,
              },
            });
          }}
        >
          <label style={{ flex: 1 }}>
            ELMO threshold (highlights on the display; blank for none)
            <input
              inputMode="numeric"
              value={elmo}
              onChange={(e) => setElmo(e.target.value)}
            />
          </label>
          <button style={{ alignSelf: "flex-end" }}>Set</button>
        </form>

        <div>
          <div style={{ fontWeight: 550, fontSize: "0.9rem" }}>
            Progressive stack order
          </div>
          <p className="small faint" style={{ margin: "0.2rem 0 0.4rem" }}>
            Points and questions always go first, then the chair's explicit
            moves, then these rules in order, then whoever asked first.
          </p>
          <ol className="list tier-list">
            {tiers.map((t, i) => (
              <li key={t}>
                <span className="pos">{i + 1}</span>
                <span style={{ flex: 1 }}>
                  {PROGRESSIVE_TIER_LABELS[t]}
                  {t === "self_priority" && !config.selfPriorityEnabled && (
                    <span className="badge badge-warn">off</span>
                  )}
                </span>
                <button
                  className="btn-small"
                  disabled={i === 0}
                  onClick={() => {
                    const next = [...tiers];
                    [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                    setTiers(next);
                  }}
                >
                  ↑
                </button>
                <button
                  className="btn-small btn-danger"
                  onClick={() => setTiers(tiers.filter((x) => x !== t))}
                >
                  ✕
                </button>
              </li>
            ))}
            {tiers.length === 0 && (
              <li className="faint">First come, first served.</li>
            )}
          </ol>
          {unused.length > 0 && (
            <div
              className="row"
              style={{ gap: "0.25rem", marginTop: "0.4rem" }}
            >
              {unused.map((t) => (
                <button
                  key={t}
                  className="btn-small"
                  onClick={() => setTiers([...tiers, t])}
                >
                  + {PROGRESSIVE_TIER_LABELS[t]}
                </button>
              ))}
            </div>
          )}
        </div>
        <label>
          Who can vote
          <select
            value={config.voterEligibility}
            onChange={(e) =>
              run({
                type: "meeting.configure",
                config: {
                  voterEligibility: e.target.value as "credentialed" | "anyone",
                },
              })
            }
          >
            <option value="credentialed">
              Credentialed members only (checked by an officer)
            </option>
            <option value="anyone">
              Anyone who joined (informal meetings, testing)
            </option>
          </select>
        </label>
        <Segmented
          label="How members get in"
          value={config.joining}
          onChange={(joining) =>
            run({ type: "meeting.configure", config: { joining } })
          }
          options={[
            ["open", "Anyone with the join link"],
            ["links", "Only check-in links"],
          ]}
        />
        <RoomsSetting rooms={config.rooms} run={run} />
        <label className="inline">
          <input
            type="checkbox"
            checked={config.selfPriorityEnabled}
            onChange={(e) =>
              run({
                type: "meeting.configure",
                config: { selfPriorityEnabled: e.target.checked },
              })
            }
          />
          <span>
            Let members mark themselves as priority{" "}
            <span className="small faint">
              (kept in memory only, never displayed or saved)
            </span>
          </span>
        </label>
      </div>
    </details>
  );
}

// ----------------------------------------------------------------- meeting

export function MeetingPanel({
  view,
  token,
  showToast,
}: {
  view: MeetingView;
  token: string;
  showToast: (m: string) => void;
}) {
  const [title, setTitle] = useState("");
  const accounts = useAccountsEnabled();
  async function exportLog(scope: "run" | "all") {
    const res = await fetch(at(`/api/meetings/active/log?scope=${scope}`), {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) return showToast("Export failed.");
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    const run = view.meeting.practiceRun;
    a.download = `meeting-${view.meeting.id}${
      scope === "all" ? "-all-runs" : run === null ? "" : `-practice-${run}`
    }.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <details className="card">
      <summary>Meeting</summary>
      <div className="stack-v" style={{ marginTop: "0.75rem" }}>
        <button onClick={() => exportLog("run")}>
          {view.meeting.practiceRun === null
            ? "Download the record (JSON)"
            : `Download practice run ${view.meeting.practiceRun} (JSON)`}
        </button>
        <button className="btn-small" onClick={() => exportLog("all")}>
          Download every run, practice included (JSON)
        </button>
        {CLOUD ? (
          <a className="small" href="/meetings">
            Your meetings, officers and new meetings
          </a>
        ) : (
          <>
            {accounts && (
              <a className="small" href="/meetings">
                Officers, invites and your devices
              </a>
            )}
            <form
              className="stack-v"
              style={{ gap: "0.5rem" }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  !confirmTwice(
                    "Start a new meeting? Members will need to join again.",
                  )
                )
                  return;
                try {
                  await api("/api/meetings", { body: { title }, token });
                  setTitle("");
                } catch (err) {
                  showToast((err as Error).message);
                }
              }}
            >
              <label>
                Start a new meeting
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="General meeting, November"
                  maxLength={80}
                  required
                />
              </label>
              <button>Start new meeting</button>
              <p className="small faint">
                The current meeting's record is kept on this computer. Officer
                devices stay paired.
              </p>
            </form>
          </>
        )}
      </div>
    </details>
  );
}
