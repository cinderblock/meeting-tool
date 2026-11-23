// A member's phone as the remote for a deck they've been made presenter of: next and back
// through builds and slides, jump, triggers, and their speaker notes.
import { useEffect, useState } from "react";
import { elapsed, formatDuration, type MeetingView } from "@meeting/core";
import type { Run } from "../components/bits.tsx";
import { loadNotes } from "../lib/decks.ts";
import { readToken } from "../lib/session.ts";
import { PresentControls } from "./SlidesPanel.tsx";

export function PresenterRemote({
  view,
  run,
  now,
}: {
  view: MeetingView;
  run: Run;
  now: number;
}) {
  const me = view.me!;
  const mine = view.decks.filter((d) => d.presenterId === me.person.id);
  const p = view.display.presentation;
  const live = p ? mine.find((d) => d.id === p.deckId) : undefined;
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    if (!live) return;
    const token = readToken("member");
    if (token) loadNotes(live.id, token).then(setNotes, () => setNotes([]));
  }, [live?.id]);

  if (!mine.length) return null;
  if (!live || !p) {
    return (
      <section className="card stack-v">
        <h2>You're presenting</h2>
        <p className="small">
          {mine.map((d) => d.title).join(", ")}. An officer starts it on the
          display; then this page turns into your remote.
        </p>
      </section>
    );
  }
  const note = notes[p.slide];
  return (
    <section className="card stack-v" style={{ borderColor: "var(--accent)" }}>
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>{live.title}</h2>
        <span className="small muted">
          {formatDuration(
            elapsed({ runningSince: p.startedAt, accumulatedMs: 0 }, now),
          )}
        </span>
      </header>
      <PresentControls deck={live} at={p} run={run} stop={false} />
      {note && <p className="speaker-notes">{note}</p>}
    </section>
  );
}
