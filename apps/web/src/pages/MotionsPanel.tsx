import { useEffect, useState } from "react";
import {
  DECISION_METHOD_LABELS,
  MOTION_OUTCOME_LABELS,
  MOTION_RULES,
  THRESHOLD_LABELS,
  type Command,
  type DecisionMethod,
  type MeetingView,
  type MotionKind,
  type MotionOption,
  type MotionView,
} from "@meeting/core";
import { Segmented, type Run } from "../components/bits.tsx";

/**
 * Recording Robert's Rules motions by hand: what's pending, and one button for
 * each step that's in order now. The steps come from the engine
 * (`motionOptions`), so nothing offered here can be refused for being out of
 * order. In the clerk view (`keys`), each step also has a key.
 */
export function MotionsPanel({
  view,
  run,
  keys = false,
}: {
  view: MeetingView;
  run: Run;
  keys?: boolean;
}) {
  const options = view.officer!.motionOptions;
  const { pending, recent, lastStep } = view.motions;
  const top = pending.at(-1) ?? null;
  const [method, setMethod] = useState<DecisionMethod>("voice");
  const [making, setMaking] = useState<MotionKind | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const appVote = view.voteHistory.find((v) => v.status === "closed") ?? null;

  // A method chosen for one question shouldn't carry over to the next.
  useEffect(() => setMethod("voice"), [top?.id]);
  // Close a form when the step it was for is no longer in order.
  useEffect(() => {
    if (
      making &&
      !options.some((o) => o.kind === "make" && o.motion === making)
    )
      setMaking(null);
  }, [making, options]);

  const send = (option: MotionOption) => {
    if (option.kind === "make") {
      if (option.needsText) return setMaking(option.motion);
      return run({ type: "motion.make", kind: option.motion });
    }
    return run(withMethod(option.command));
  };
  const withMethod = (command: Command): Command => {
    if (command.type !== "motion.decide" || top?.threshold === null)
      return command;
    if (method === "app" && appVote)
      return { ...command, method, voteId: appVote.id };
    return { ...command, method };
  };

  const steps = options.filter(
    (o): o is Extract<MotionOption, { kind: "step" }> =>
      o.kind === "step" && o.label !== "Take back",
  );
  const takeBack = options.find((o) => o.label === "Take back");
  const makes = options.filter(
    (o): o is Extract<MotionOption, { kind: "make" }> => o.kind === "make",
  );

  useShortcuts(keys && !making && editing === null, options, send);

  /** The immediately pending question in full; those beneath it in brief. */
  const row = (m: MotionView) => (
    <div key={m.id} className={`motion-row ${m.id === top?.id ? "top" : ""}`}>
      <PendingMotion
        motion={m}
        isTop={m.id === top?.id}
        editing={editing === m.id}
        onEdit={() => setEditing(editing === m.id ? null : m.id)}
        onSave={async (changes) => {
          if (await run({ type: "motion.edit", motionId: m.id, ...changes }))
            setEditing(null);
        }}
      />
    </div>
  );
  const beneath = pending.slice(0, -1).reverse();

  return (
    <section className={`card stack-v motions ${keys ? "motions-big" : ""}`}>
      <header>
        <h2 style={{ flex: 1 }}>Motions</h2>
        {takeBack && lastStep && (
          <button
            type="button"
            className="btn-small"
            onClick={() => send(takeBack)}
          >
            <Key k={keys ? "Z" : null} />
            Take back: {lastStep.label}
          </button>
        )}
      </header>

      {top ? (
        <div className="motion-ladder">{row(top)}</div>
      ) : (
        <p className="empty">Nothing is pending.</p>
      )}

      {top && top.threshold !== null && top.status !== "awaiting_second" && (
        <div className="stack-v" style={{ gap: "0.35rem" }}>
          <span className="small muted">Decided by</span>
          <div className="chips" role="group" aria-label="Decided by">
            {METHODS.filter((m) => m !== "app" || appVote).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
              >
                {DECISION_METHOD_LABELS[m]}
              </button>
            ))}
          </div>
          {method === "app" && appVote && (
            <span className="small muted">
              “{appVote.question}”:{" "}
              {appVote.result?.passed ? "passed" : "failed"} at{" "}
              {THRESHOLD_LABELS[appVote.threshold].toLowerCase()}
            </span>
          )}
          {view.vote?.status !== "open" && (
            <button
              type="button"
              className="btn-small"
              style={{ alignSelf: "flex-start" }}
              onClick={() =>
                run({
                  type: "vote.open",
                  question: voteQuestion(top, pending),
                  threshold: top.threshold!,
                })
              }
            >
              Open an app vote on this
            </button>
          )}
        </div>
      )}

      {steps.length > 0 && (
        <div className="motion-steps">
          {steps.map((o) => (
            <button
              key={o.label}
              type="button"
              className={PRIMARY_STEPS.has(o.label) ? "btn-primary" : ""}
              onClick={() => send(o)}
            >
              <Key k={keys ? STEP_KEYS[o.label] : null} />
              {o.label}
            </button>
          ))}
        </div>
      )}

      {making ? (
        <MakeForm
          kind={making}
          top={top}
          onCancel={() => setMaking(null)}
          onSubmit={async (fields) => {
            if (await run({ type: "motion.make", kind: making, ...fields }))
              setMaking(null);
          }}
        />
      ) : (
        makes.length > 0 && (
          <div className="stack-v" style={{ gap: "0.35rem" }}>
            <span className="small muted">
              {top ? "In order now" : "Make a motion"}
            </span>
            <div className="motion-makes">
              {[...makes].reverse().map((o) => (
                <button key={o.motion} type="button" onClick={() => send(o)}>
                  <Key k={keys ? MAKE_KEYS[o.motion] : null} />
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        )
      )}

      {beneath.length > 0 && (
        <div className="stack-v" style={{ gap: "0.35rem" }}>
          <span className="small muted">Pending beneath it</span>
          <div className="motion-ladder">{beneath.map(row)}</div>
        </div>
      )}

      {recent.length > 0 && (
        <details>
          <summary className="small muted">Decided ({recent.length})</summary>
          <ul className="list motion-recent">
            {recent.map((m) => (
              <li key={m.id}>
                <span className={`badge ${OUTCOME_TONE[m.outcome!] ?? ""}`}>
                  {MOTION_OUTCOME_LABELS[m.outcome!]}
                </span>{" "}
                <strong>{m.label}</strong>
                {m.text && <> · {m.text}</>}
                {m.method && (
                  <span className="small muted">
                    {" "}
                    · {DECISION_METHOD_LABELS[m.method]}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const METHODS: DecisionMethod[] = [
  "voice",
  "hands",
  "rising",
  "unanimous_consent",
  "ballot",
  "roll_call",
  "app",
];

const PRIMARY_STEPS = new Set(["Seconded", "Adopted", "Chair grants"]);

const STATUS_TEXT: Record<MotionView["status"], string> = {
  awaiting_second: "Needs a second",
  pending: "On the floor",
  voting: "Being voted on",
  done: "Done",
};

const OUTCOME_TONE: Partial<Record<string, string>> = {
  adopted: "badge-good",
  lost: "badge-bad",
  not_seconded: "",
  postponed: "badge-warn",
  referred: "badge-warn",
  tabled: "badge-warn",
};

/** One key per step, the same every time, shown on its button in the clerk view. */
const STEP_KEYS: Record<string, string> = {
  Seconded: "S",
  "No second": "N",
  "Put to a vote": "V",
  Adopted: "A",
  Lost: "L",
  "Chair grants": "A",
  "Chair denies": "L",
  Withdrawn: "W",
  "Ruled out of order": "O",
  "Take back": "Z",
};

const MAKE_KEYS: Record<MotionKind, string> = {
  main: "M",
  amend: "E",
  commit: "R",
  postpone_definitely: "P",
  postpone_indefinitely: "I",
  limit_debate: "D",
  previous_question: "Q",
  lay_on_table: "T",
  orders_of_the_day: "Y",
  question_of_privilege: "G",
  recess: "C",
  adjourn: "J",
  fix_time_to_adjourn: "F",
};

function keyOf(option: MotionOption): string | undefined {
  return option.kind === "make"
    ? MAKE_KEYS[option.motion]
    : STEP_KEYS[option.label];
}

/** Single-letter shortcuts for every step on offer, outside text fields. */
function useShortcuts(
  enabled: boolean,
  options: MotionOption[],
  send: (o: MotionOption) => unknown,
) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable]")) return;
      const key = e.key.toUpperCase();
      const option = options.find((o) => keyOf(o) === key);
      if (!option) return;
      e.preventDefault();
      send(option);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, options, send]);
}

function Key({ k }: { k: string | null | undefined }) {
  if (!k) return null;
  return (
    <kbd className="key" aria-hidden="true">
      {k}
    </kbd>
  );
}

/** Motions beneath the pending one, shortened; Edit shows the whole text. */
const brief = (text: string, max = 140) =>
  text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;

/** What an app vote on the pending question asks, verbatim. */
function voteQuestion(top: MotionView, pending: MotionView[]): string {
  if (top.kind === "main") return top.text;
  if (top.kind === "amend") {
    const target = pending.find((m) => m.id === top.appliesTo);
    return `Amend${target?.text ? ` “${target.text}”` : ""}: ${top.text}`;
  }
  return top.text ? `${top.label}: ${top.text}` : top.label;
}

function PendingMotion({
  motion: m,
  isTop,
  editing,
  onEdit,
  onSave,
}: {
  motion: MotionView;
  isTop: boolean;
  editing: boolean;
  onEdit: () => void;
  onSave: (changes: { text?: string; newText?: string }) => void;
}) {
  const [text, setText] = useState(m.text);
  const [newText, setNewText] = useState(m.newText ?? "");
  useEffect(() => {
    setText(m.text);
    setNewText(m.newText ?? "");
  }, [m.text, m.newText, editing]);
  const rule = MOTION_RULES[m.kind];

  return (
    <div className="stack-v" style={{ gap: "0.3rem" }}>
      <div className="row" style={{ flexWrap: "wrap", gap: "0.35rem" }}>
        <strong>{m.label}</strong>
        <span className={`badge ${isTop ? "badge-accent" : ""}`}>
          {isTop ? STATUS_TEXT[m.status] : "Waiting beneath"}
        </span>
        <span className="badge">
          {m.threshold ? THRESHOLD_LABELS[m.threshold] : "Chair rules"}
        </span>
        {m.debateClosed ? (
          <span className="badge badge-warn">Debate closed</span>
        ) : (
          !m.debatable && <span className="badge">Not debatable</span>
        )}
        <span className="spacer" />
        <button type="button" className="btn-small" onClick={onEdit}>
          {editing
            ? "Cancel"
            : m.text || m.kind === "amend"
              ? "Edit"
              : "Add wording"}
        </button>
      </div>
      {editing ? (
        <form
          className="stack-v"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({
              ...(text !== m.text && { text }),
              ...(m.kind === "amend" &&
                newText !== (m.newText ?? "") && { newText }),
            });
          }}
        >
          <textarea
            rows={2}
            value={text}
            maxLength={4000}
            aria-label="Wording"
            required={rule.needsText}
            onChange={(e) => setText(e.target.value)}
          />
          {m.kind === "amend" && (
            <label>
              It would then read (optional)
              <textarea
                rows={2}
                value={newText}
                maxLength={4000}
                onChange={(e) => setNewText(e.target.value)}
              />
            </label>
          )}
          <button
            type="submit"
            className="btn-primary"
            style={{ alignSelf: "flex-start" }}
          >
            Save
          </button>
        </form>
      ) : (
        <>
          {m.text && (
            <span className="motion-text">
              {isTop ? m.text : brief(m.text)}
            </span>
          )}
          {m.newText && (
            <span className="small muted">
              Would read: {isTop ? m.newText : brief(m.newText)}
            </span>
          )}
          {m.mover && <span className="small faint">Moved by {m.mover}</span>}
        </>
      )}
    </div>
  );
}

function MakeForm({
  kind,
  top,
  onCancel,
  onSubmit,
}: {
  kind: MotionKind;
  top: MotionView | null;
  onCancel: () => void;
  onSubmit: (fields: {
    text: string;
    newText?: string;
    mover?: string;
  }) => void;
}) {
  const [text, setText] = useState("");
  const [newText, setNewText] = useState("");
  const [mover, setMover] = useState("");
  const amend = kind === "amend";
  return (
    <form
      className="stack-v motion-make-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          text,
          ...(amend && newText && { newText }),
          ...(mover && { mover }),
        });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <strong>{MOTION_RULES[kind].label}</strong>
      {amend && top?.text && (
        <span className="small muted">Amending: {top.text}</span>
      )}
      <label>
        {amend ? "The amendment, as moved" : "The motion, as moved"}
        <textarea
          rows={3}
          value={text}
          maxLength={4000}
          required
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
              e.currentTarget.form?.requestSubmit();
          }}
        />
      </label>
      {amend && (
        <label>
          It would then read (optional)
          <textarea
            rows={2}
            value={newText}
            maxLength={4000}
            onChange={(e) => setNewText(e.target.value)}
          />
        </label>
      )}
      <label>
        Moved by (optional)
        <input
          value={mover}
          maxLength={80}
          onChange={(e) => setMover(e.target.value)}
        />
      </label>
      <div className="row">
        <button type="submit" className="btn-primary">
          Record
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <span className="small faint">Ctrl+Enter records, Esc cancels</span>
      </div>
    </form>
  );
}

/** Which layout an officer device shows. Kept per device. */
export type ConsoleMode = "console" | "motions";
const MODE_KEY = "meeting.consoleMode";

export function useConsoleMode(): [ConsoleMode, (m: ConsoleMode) => void] {
  const [mode, setMode] = useState<ConsoleMode>(() => {
    try {
      return localStorage.getItem(MODE_KEY) === "motions"
        ? "motions"
        : "console";
    } catch {
      return "console";
    }
  });
  return [
    mode,
    (next) => {
      setMode(next);
      try {
        localStorage.setItem(MODE_KEY, next);
      } catch {
        // Private windows can refuse storage; the choice just won't persist.
      }
    },
  ];
}

export function ConsoleModeSwitch({
  mode,
  onChange,
}: {
  mode: ConsoleMode;
  onChange: (m: ConsoleMode) => void;
}) {
  return (
    <Segmented
      label="Layout"
      value={mode}
      onChange={onChange}
      options={[
        ["console", "Console"],
        ["motions", "Motions"],
      ]}
    />
  );
}
