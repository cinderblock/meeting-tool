import "./display.css";
import { useEffect, useState } from "react";
import {
  ENTRY_KIND_LABELS,
  elapsed,
  formatDuration,
  type DisplayLayout,
  type MeetingView,
  type PublicInfo,
} from "@meeting/core";
import { Person, PhaseBadge, Qr, ReasonBadges } from "../components/bits.tsx";
import { useConnection, useNow } from "../lib/connection.ts";
import { api } from "../lib/session.ts";

const LAYOUTS: DisplayLayout[] = ["standard", "stack", "agenda", "message"];

/**
 * The big screen. Read-only and unauthenticated: it shows exactly what anyone
 * in the room can see, so it's safe to screen-share to Zoom as-is.
 *
 * `?layout=` pins a layout regardless of what the chair picks (a second screen
 * that always shows the stack); `?theme=light|dark` suits the projector.
 */
export function Display() {
  const params = new URLSearchParams(location.search);
  const pinned = params.get("layout") as DisplayLayout | null;
  const theme = params.get("theme");
  useEffect(() => {
    if (theme === "light" || theme === "dark")
      document.documentElement.dataset.theme = theme;
  }, [theme]);

  const { conn, view, status } = useConnection(null);
  const now = useNow(conn, 250);
  const [info, setInfo] = useState<PublicInfo | null>(null);
  useEffect(() => {
    api<PublicInfo>("/api/public").then(setInfo, () => {});
  }, [view?.meeting.id]);

  if (!view) {
    return <div className="display d-message">Connecting…</div>;
  }
  const layout =
    pinned && LAYOUTS.includes(pinned) ? pinned : view.display.layout;

  return (
    <div className="display">
      {status !== "open" && <div className="d-offline">Reconnecting…</div>}
      <TopBar view={view} now={now} />
      {layout === "message" ? (
        <div className="d-message">
          {view.display.message || view.meeting.title}
        </div>
      ) : layout === "agenda" ? (
        <AgendaLayout view={view} now={now} />
      ) : (
        <FloorLayout view={view} now={now} stackFocus={layout === "stack"} />
      )}
      <div>
        {layout !== "message" && view.display.message && (
          <div className="d-banner">{view.display.message}</div>
        )}
        <BottomBar view={view} now={now} info={info} />
      </div>
    </div>
  );
}

function TopBar({ view, now }: { view: MeetingView; now: number }) {
  return (
    <header className="d-top">
      <div className="d-title">{view.meeting.title}</div>
      <PhaseBadge phase={view.meeting.phase} />
      <div className="spacer" />
      {view.meeting.startedAt !== null && (
        <div className="d-clock" title="Time in session">
          {formatDuration(elapsed(view.meeting.clock, now))}
        </div>
      )}
      <div className="d-clock faint">
        {new Date(now).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        })}
      </div>
    </header>
  );
}

function FloorLayout({
  view,
  now,
  stackFocus,
}: {
  view: MeetingView;
  now: number;
  stackFocus: boolean;
}) {
  const item = view.agenda.find((i) => i.id === view.currentItemId);
  const floor = view.floor;
  const speaker = floor?.speaker ?? null;
  const queue = floor?.queue ?? [];
  const maxRows = stackFocus ? 12 : 8;

  let timeClass = "";
  let timeText = "";
  let fraction = 0;
  if (speaker) {
    const spent = elapsed(speaker.clock, now);
    if (speaker.limitMs !== null) {
      const remaining = speaker.limitMs - spent;
      timeText =
        remaining < 0
          ? `+${formatDuration(-remaining)}`
          : formatDuration(remaining);
      timeClass = remaining < 0 ? "over" : remaining < 30_000 ? "near" : "";
      fraction = Math.min(1, spent / Math.max(1, speaker.limitMs));
    } else {
      timeText = formatDuration(spent);
    }
  }

  return (
    <main className={`d-main ${stackFocus ? "d-stack-only" : ""}`}>
      <div className="d-left">
        <section className="d-panel">
          <div className="d-label">
            {item ? `Now · ${item.kind}` : "Agenda"}
            {item && item.plannedMs !== null && (
              <span className="faint">
                {" "}
                · {formatDuration(elapsed(item.clock, now))} of{" "}
                {formatDuration(item.plannedMs)}
              </span>
            )}
          </div>
          <div className="d-item-title">
            {item?.title ?? "Waiting to begin"}
          </div>
          {item?.notes && !stackFocus && (
            <div className="d-notes">{item.notes}</div>
          )}
        </section>

        <section className="d-panel d-speaker">
          <div className="d-label">
            {speaker
              ? speaker.kind === "speak"
                ? "Has the floor"
                : ENTRY_KIND_LABELS[speaker.kind]
              : "The floor"}
            {speaker?.paused && (
              <span className="badge badge-warn"> Paused</span>
            )}
          </div>
          {speaker ? (
            <>
              <div className="d-speaker-name">
                <Person person={speaker.person} />
              </div>
              <div className={`d-speaker-time ${timeClass}`}>{timeText}</div>
              {speaker.limitMs !== null && (
                <div className={`progress ${timeClass}`}>
                  <div style={{ width: `${fraction * 100}%` }} />
                </div>
              )}
            </>
          ) : (
            <div className="d-speaker-name faint" style={{ fontSize: "2em" }}>
              {queue.length ? "Next speaker coming up" : "Open"}
            </div>
          )}
        </section>
      </div>

      <section className="d-panel">
        <div className="d-label">
          Stack{" "}
          {queue.length > 0 && (
            <span className="faint">· {queue.length} waiting</span>
          )}
          {item && !item.stackOpen && (
            <span className="badge badge-warn">Closed</span>
          )}
          {item?.debateMode && (
            <span className="badge badge-info">Alternating for / against</span>
          )}
        </div>
        {queue.length === 0 ? (
          <div className="empty" style={{ fontSize: "1.2em" }}>
            Nobody waiting
          </div>
        ) : (
          <ol className="d-queue">
            {queue.slice(0, maxRows).map((q, i) => (
              <li key={q.id}>
                <span className="pos">{i + 1}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <Person person={q.person} />
                  <span className="badges">
                    <ReasonBadges entry={q} reason={q.reason} />
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
        {queue.length > maxRows && (
          <div className="d-more">+ {queue.length - maxRows} more</div>
        )}
      </section>
    </main>
  );
}

function AgendaLayout({ view, now }: { view: MeetingView; now: number }) {
  return (
    <main className="d-agenda">
      <div className="d-label">Agenda</div>
      <ol>
        {view.agenda.map((item, i) => (
          <li key={item.id} className={item.status}>
            <span className="tabular faint">{i + 1}</span>
            <span>{item.title}</span>
            <span className="tabular faint">
              {item.status === "pending"
                ? item.plannedMs !== null
                  ? formatDuration(item.plannedMs)
                  : ""
                : formatDuration(elapsed(item.clock, now)) +
                  (item.plannedMs !== null
                    ? ` / ${formatDuration(item.plannedMs)}`
                    : "")}
            </span>
          </li>
        ))}
      </ol>
    </main>
  );
}

function BottomBar({
  view,
  now,
  info,
}: {
  view: MeetingView;
  now: number;
  info: PublicInfo | null;
}) {
  const elmo = view.floor?.elmoCount ?? 0;
  const threshold = view.meeting.config.elmoThreshold;
  const joinUrl = info?.joinUrl;
  return (
    <footer className="d-bottom">
      {view.timers.map((t) => {
        const spent = elapsed(t.clock, now);
        const value = t.durationMs === null ? spent : t.durationMs - spent;
        return (
          <div key={t.id} className="d-chip">
            {t.label}
            <span className={`tabular ${value < 0 ? "error" : ""}`}>
              {value < 0 ? `+${formatDuration(-value)}` : formatDuration(value)}
            </span>
          </div>
        );
      })}
      {elmo > 0 && (
        <div
          className={`d-chip d-elmo ${threshold !== null && elmo >= threshold ? "hot" : ""}`}
        >
          ELMO
          <span className="tabular">
            {elmo}
            {threshold !== null && (
              <span className="faint"> / {threshold}</span>
            )}
          </span>
        </div>
      )}
      {view.display.showJoinCode && joinUrl && (
        <div className="d-join">
          <div className="d-join-text">
            <div className="muted">Join the stack</div>
            <div className="d-join-url">
              {joinUrl.replace(/^https?:\/\//, "")}
            </div>
          </div>
          <Qr value={joinUrl} label={`QR code for ${joinUrl}`} />
        </div>
      )}
    </footer>
  );
}
