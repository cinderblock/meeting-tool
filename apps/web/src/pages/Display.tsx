import "./display.css";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ENTRY_KIND_LABELS,
  elapsed,
  formatDuration,
  type DisplayLayout,
  type MeetingView,
  type PublicInfo,
  type VoteView,
  VOTE_CHOICES,
} from "@meeting/core";
import {
  Person,
  PhaseBadge,
  PracticeBadge,
  Qr,
  ReasonBadges,
} from "../components/bits.tsx";
import {
  CHOICE_LABELS,
  ResultBadge,
  ruleText,
  TallyBars,
} from "../components/vote.tsx";
import { useConnection, useNow } from "../lib/connection.ts";
import { useLayoutWatch } from "../lib/layout.ts";
import { api } from "../lib/session.ts";

const LAYOUTS: DisplayLayout[] = [
  "standard",
  "stack",
  "agenda",
  "message",
  "slides",
];

// The slideshow engine is large; only screens that show slides load it.
const SlideStage = lazy(() => import("../components/SlideStage.tsx"));

/**
 * The big screen. Read-only and unauthenticated: it shows exactly what anyone
 * in the room can see, so it's safe to screen-share to Zoom as-is.
 *
 * `?layout=` pins a layout regardless of what the chair picks (a second screen
 * that always shows the stack); `?theme=light|dark` suits the projector.
 * `?app` means the desktop app opened it, maybe fullscreen with no window
 * controls: Esc asks the app to put it back in a window.
 */
export function Display() {
  const params = new URLSearchParams(location.search);
  const pinned = params.get("layout") as DisplayLayout | null;
  const theme = params.get("theme");
  useEffect(() => {
    if (theme === "light" || theme === "dark")
      document.documentElement.dataset.theme = theme;
  }, [theme]);
  const inApp = params.has("app");
  useEffect(() => {
    if (!inApp) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape")
        api("/api/host/screens", { body: { target: "window" } }).catch(
          () => {},
        );
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [inApp]);

  const { conn, view, status, info } = useConnection(null);
  const now = useNow(conn, 250);
  const layout =
    pinned && LAYOUTS.includes(pinned)
      ? pinned
      : (view?.display.layout ?? "standard");
  // A vote takes over every layout: what's being voted on matters most.
  // Only a screen pinned to a layout (`?layout=`) keeps showing it.
  const showingVote = Boolean(view?.vote && !pinned);
  useLayoutWatch(conn, `display/${showingVote ? "vote" : layout}`);

  if (!view) {
    return <div className="display d-message">Connecting…</div>;
  }
  const presentation = view.display.presentation;
  if (layout === "slides" && presentation && !showingVote) {
    // Slides take the whole screen, as a slide show does.
    return (
      <div className="display d-slides">
        {status !== "open" && <div className="d-offline">Reconnecting…</div>}
        {view.meeting.practiceRun !== null && (
          <div className="d-practice">
            Practice run {view.meeting.practiceRun}
          </div>
        )}
        <Suspense fallback={null}>
          <SlideStage presentation={presentation} />
        </Suspense>
        {view.display.message && (
          <div className="d-banner d-slides-banner">{view.display.message}</div>
        )}
      </div>
    );
  }
  return (
    <div className="display" data-fit-screen>
      {status !== "open" && <div className="d-offline">Reconnecting…</div>}
      <TopBar view={view} now={now} />
      {showingVote ? (
        <VoteLayout vote={view.vote!} />
      ) : layout === "message" ? (
        <MessageLayout text={view.display.message || view.meeting.title} />
      ) : layout === "agenda" ? (
        <AgendaLayout view={view} now={now} />
      ) : (
        <FloorLayout view={view} now={now} stackFocus={layout === "stack"} />
      )}
      <div>
        {(layout !== "message" || showingVote) && view.display.message && (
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
      <div className="d-title" data-overflow-ok>
        {view.meeting.title}
      </div>
      <PhaseBadge phase={view.meeting.phase} />
      <PracticeBadge run={view.meeting.practiceRun} />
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
  const listRef = useRef<HTMLOListElement>(null);
  const speakerRef = useShrinkToFit<HTMLElement>(
    `${speaker?.id}|${speaker?.person.name}|${speaker?.person.pronouns}|${speaker?.paused}`,
  );
  const shown = useFitCount(listRef, queue);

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
          <div
            className={`d-item-title ${lengthClass(item?.title ?? "", 50, 90)}`}
          >
            {item?.title ?? "Waiting to begin"}
          </div>
          {item?.notes && !stackFocus && (
            <div className="d-notes" data-overflow-ok>
              {item.notes}
            </div>
          )}
        </section>

        <section className="d-panel d-speaker" ref={speakerRef}>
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
              <div
                className={`d-speaker-name ${lengthClass(speaker.person.name, 22, 40)}`}
              >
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
          <ol className="d-queue" ref={listRef}>
            {queue.map((q, i) => (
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
        {queue.length > shown && (
          <div className="d-more">+ {queue.length - shown} more</div>
        )}
      </section>
    </main>
  );
}

/**
 * What's being voted on, verbatim, and nothing else competing with it. The
 * running tally stays hidden until the vote closes, so nobody votes with the
 * crowd; the room sees only how many ballots are in.
 */
function VoteLayout({ vote }: { vote: VoteView }) {
  const length = vote.question.length;
  const size = length < 140 ? "q-short" : length < 420 ? "q-medium" : "q-long";
  const open = vote.status === "open";
  const questionRef = useShrinkToFit<HTMLElement>(`${vote.question}|${open}`);
  const sideRef = useShrinkToFit<HTMLElement>(
    `${open}|${vote.cast}|${JSON.stringify(vote.result)}`,
  );
  const rollRef = useShrinkToFit<HTMLElement>(JSON.stringify(vote.roster));
  const result = vote.result;
  const byHand = vote.rooms.reduce((n, r) => n + r.handVoters, 0);
  const onDevices = vote.eligible - byHand;
  return (
    <main className={`d-vote ${open ? "" : "closed"}`}>
      <section className="d-panel d-vote-question" ref={questionRef}>
        <div className="d-label">
          {open ? "Vote open" : "Vote result"} · {ruleText(vote)}
        </div>
        {/* Shown in full while open; once closed the result matters most,
            so a long motion is clamped to make room for it. */}
        <div
          className={`d-question ${size}`}
          data-overflow-ok={open ? undefined : true}
        >
          {vote.question}
        </div>
      </section>
      <section className="d-panel d-vote-side" ref={sideRef}>
        {open ? (
          <>
            <div className="d-label">Ballots in</div>
            <div className="d-vote-count tabular">
              {vote.cast}
              <span className="faint"> / {onDevices}</span>
            </div>
            <div className="progress">
              <div
                style={{
                  width: `${(vote.cast / Math.max(1, onDevices)) * 100}%`,
                }}
              />
            </div>
            <div className="d-vote-hint">
              Vote on your phone
              {byHand > 0 && ` · ${byHand} voting by hand`}
            </div>
          </>
        ) : result ? (
          <>
            <ResultBadge passed={result.passed} />
            <TallyBars tally={result.total} />
            {result.hand && (
              <div className="d-vote-hint tabular">
                Includes{" "}
                {result.hand.yes + result.hand.no + result.hand.abstain} counted
                by hand
              </div>
            )}
            {vote.revisions.length > 0 && (
              <div className="d-vote-hint">Corrected after closing</div>
            )}
          </>
        ) : null}
      </section>
      {!open && vote.roster && vote.roster.length > 0 && (
        <section className="d-panel d-roll-call" ref={rollRef}>
          {VOTE_CHOICES.map((c) => {
            const names = vote.roster!.filter((r) => r.choice === c);
            return (
              <div key={c}>
                <div className="d-label">
                  {CHOICE_LABELS[c]} · {names.length}
                </div>
                <ul>
                  {names.map((r) => (
                    <li key={r.person.id} data-overflow-ok>
                      {r.person.name}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      )}
    </main>
  );
}

/**
 * Shrinks an element's type until its content fits its box, down to a floor
 * past which it would be unreadable from the back of the room (the layout
 * check reports anything still cut off then). `key` is whatever the content
 * depends on; the box's own size is watched too.
 */
function useShrinkToFit<T extends HTMLElement>(key: string, min = 0.5) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fits = () =>
      el.scrollHeight <= el.clientHeight + 1 &&
      el.scrollWidth <= el.clientWidth + 1;
    const fit = () => {
      el.style.fontSize = "";
      if (fits()) return;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let lo = min;
      let hi = 1;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        el.style.fontSize = `${base * mid}px`;
        if (fits()) lo = mid;
        else hi = mid;
      }
      el.style.fontSize = `${base * lo}px`;
    };
    fit();
    // The parent's size is what's given; the element's follows its font.
    // Its box can change without its parent's (a banner appears below it).
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    if (el.parentElement) observer.observe(el.parentElement);
    document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [key, min]);
  return ref;
}

/** `short`, `medium` or `long`, for type that shrinks as text grows. */
function lengthClass(text: string, medium: number, long: number) {
  return text.length < medium
    ? "len-short"
    : text.length < long
      ? "len-medium"
      : "len-long";
}

/**
 * How many rows of a list fit in its box. Rows that don't fit are hidden
 * and counted in "+N more", rather than cut off halfway: the screen never
 * shows half a name. Re-measured when the rows or the box change.
 */
function useFitCount(
  ref: React.RefObject<HTMLOListElement | null>,
  rows: unknown,
) {
  const [shown, setShown] = useState(Infinity);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const measure = () => {
      const items = [...list.children] as HTMLElement[];
      for (const li of items) li.hidden = false;
      const bottom = list.getBoundingClientRect().bottom;
      const first = items.findIndex(
        (li) => li.getBoundingClientRect().bottom > bottom + 1,
      );
      const n = first === -1 ? items.length : first;
      items.forEach((li, i) => (li.hidden = i >= n));
      setShown(n);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [ref, rows]);
  return shown;
}

function MessageLayout({ text }: { text: string }) {
  const ref = useShrinkToFit<HTMLDivElement>(text);
  return (
    <div className="d-message" ref={ref}>
      {text}
    </div>
  );
}

function AgendaLayout({ view, now }: { view: MeetingView; now: number }) {
  const ref = useShrinkToFit<HTMLElement>(
    view.agenda.map((i) => i.title).join("|"),
  );
  return (
    <main className="d-agenda" ref={ref}>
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
            <span className="d-chip-label" data-overflow-ok title={t.label}>
              {t.label}
            </span>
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
      {view.display.showJoinCode && view.meeting.config.joining === "links" && (
        <div className="d-join">
          <div className="d-join-text">
            <div className="muted">Join the stack</div>
            <div>Get your link at the check-in desk</div>
          </div>
        </div>
      )}
      {view.display.showJoinCode &&
        view.meeting.config.joining === "open" &&
        joinUrl && (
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
