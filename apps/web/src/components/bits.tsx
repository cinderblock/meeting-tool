import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  ENTRY_KIND_LABELS,
  elapsed,
  formatDuration,
  type Command,
  type EntryView,
  type MeetingPhase,
  type PersonRef,
  type QueueReason,
  type Stopwatch,
} from "@meeting/core";

export function Qr({ value, label }: { value: string; label: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(value, {
      type: "svg",
      margin: 2,
      errorCorrectionLevel: "M",
    }).then((s) => live && setSvg(s));
    return () => {
      live = false;
    };
  }, [value]);
  return (
    <div
      className="qr"
      role="img"
      aria-label={label}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/**
 * A link for someone else, shown once: its QR code to scan from this screen, and
 * the URL to copy or share. Only the link's hash is kept, so closing this loses it.
 */
export function Handout({
  url,
  expiresAt,
  label,
  onClose,
}: {
  url: string;
  expiresAt: number;
  label: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="handout">
      <Qr value={url} label={`QR code: ${label}`} />
      <code>{url}</code>
      <span className="small muted">
        Works once, until {new Date(expiresAt).toLocaleString()}.
      </span>
      <span className="row">
        <button
          type="button"
          className="btn-small"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
        {"share" in navigator && (
          <button
            type="button"
            className="btn-small"
            onClick={() =>
              navigator.share({ title: label, url }).catch((err: Error) => {
                // Closing the share sheet isn't a failure.
                if (err.name !== "AbortError") throw err;
              })
            }
          >
            Share…
          </button>
        )}
        <button type="button" className="btn-small" onClick={onClose}>
          Done
        </button>
      </span>
    </div>
  );
}

export function Person({ person }: { person: PersonRef }) {
  return (
    <span>
      <span className="person-name">{person.name}</span>
      {person.pronouns && (
        <span className="pronouns"> ({person.pronouns})</span>
      )}
      {person.location === "remote" && (
        <span
          className="badge badge-info"
          title="Participating online"
          style={{ marginLeft: "0.4em" }}
        >
          Online
        </span>
      )}
    </span>
  );
}

/**
 * Why someone is where they are in the stack. Shown on every surface,
 * because a queue the room can't explain is a queue the room won't trust.
 */
export function ReasonBadges({
  entry,
  reason,
}: {
  entry: EntryView;
  reason?: QueueReason;
}) {
  const badges: { text: string; tone: string; title: string }[] = [];
  if (entry.kind !== "speak") {
    badges.push({
      text: ENTRY_KIND_LABELS[entry.kind],
      tone: "badge-accent",
      title: "Goes ahead of the speaking stack",
    });
  }
  if (reason?.kind === "chair_next") {
    badges.push({
      text: "Moved up by chair",
      tone: "badge-warn",
      title: "The facilitator moved this person forward",
    });
  }
  if (reason?.kind === "chair_back") {
    badges.push({
      text: "Moved back by chair",
      tone: "badge-warn",
      title: "The facilitator moved this person back",
    });
  }
  if (entry.kind === "speak" && entry.speechesOnItem === 0) {
    badges.push({
      text: "First time on this",
      tone: "badge-good",
      title: "Hasn't spoken on this item yet",
    });
  }
  if (entry.stance) {
    badges.push({
      text: entry.stance === "for" ? "For" : "Against",
      tone: entry.stance === "for" ? "badge-good" : "badge-bad",
      title:
        reason?.kind === "progressive" && reason.alternated
          ? "Moved up to alternate for and against"
          : "Speaking for or against",
    });
  }
  return (
    <>
      {badges.map((b) => (
        <span key={b.text} className={`badge ${b.tone}`} title={b.title}>
          {b.text}
        </span>
      ))}
    </>
  );
}

export const PHASE_LABELS: Record<MeetingPhase, string> = {
  not_started: "Not started",
  in_session: "In session",
  recess: "Recess",
  ended: "Adjourned",
};

export function PhaseBadge({ phase }: { phase: MeetingPhase }) {
  const tone =
    phase === "in_session"
      ? "badge-good"
      : phase === "recess"
        ? "badge-warn"
        : "";
  return <span className={`badge ${tone}`}>{PHASE_LABELS[phase]}</span>;
}

/** Marks a practice run everywhere, so nobody takes it for the real meeting. */
export function PracticeBadge({ run }: { run: number | null }) {
  if (run === null) return null;
  return <span className="badge badge-warn">Practice run {run}</span>;
}

/** Remaining (for a limit) or elapsed time, with a progress bar. */
export function TimeBar({
  clock,
  limitMs,
  now,
  showBar = true,
}: {
  clock: Stopwatch;
  limitMs: number | null;
  now: number;
  showBar?: boolean;
}) {
  const spent = elapsed(clock, now);
  if (limitMs === null) {
    return <span className="tabular">{formatDuration(spent)}</span>;
  }
  const remaining = limitMs - spent;
  const fraction = limitMs === 0 ? 1 : Math.min(1, spent / limitMs);
  const tone =
    remaining < 0
      ? "over"
      : remaining < Math.min(30_000, limitMs * 0.2)
        ? "near"
        : "";
  return (
    <span className="stack-v" style={{ gap: "0.35rem" }}>
      <span className="tabular">
        {remaining < 0
          ? `+${formatDuration(-remaining)} over`
          : formatDuration(remaining)}
      </span>
      {showBar && (
        <div className={`progress ${tone}`} aria-hidden>
          <div style={{ width: `${fraction * 100}%` }} />
        </div>
      )}
    </span>
  );
}

export type Run = (command: Command) => Promise<boolean>;

/** A small set of exclusive choices, as one row of buttons. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/**
 * Two-step confirmation without a browser dialog: the first click arms it,
 * a second click within a few seconds confirms. Browser `confirm()` dialogs
 * block everything, including the socket updates other officers depend on.
 */
const armed = new Map<string, number>();
export function confirmTwice(message: string): boolean {
  const last = armed.get(message) ?? 0;
  if (Date.now() - last < 4000) {
    armed.delete(message);
    return true;
  }
  armed.set(message, Date.now());
  toast(`${message} Click again to confirm.`);
  return false;
}

/** Shows a toast from anywhere, without threading a callback through. */
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent("meeting-toast", { detail: message }));
}

export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const listener = (e: Event) =>
      setMessage((e as CustomEvent<string>).detail);
    window.addEventListener("meeting-toast", listener);
    return () => window.removeEventListener("meeting-toast", listener);
  }, []);
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(id);
  }, [message]);
  const node = message ? (
    <div className="toast" role="status">
      {message}
    </div>
  ) : null;
  return [node, setMessage] as const;
}

export const minutes = (ms: number | null) =>
  ms === null ? "" : String(Math.round(ms / 60_000));
export const fromMinutes = (s: string) => {
  const n = Number(s);
  return s.trim() === "" || !Number.isFinite(n) || n < 0
    ? null
    : Math.round(n * 60_000);
};
