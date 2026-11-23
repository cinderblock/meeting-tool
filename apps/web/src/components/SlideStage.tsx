// The running presentation on a screen: the slideshow engine playing the deck the meeting
// says, at the position the meeting says. One step forward animates; anything else
// (joining late, reconnecting, the chair jumping) goes straight there.
import { useEffect, useRef, useState } from "react";
import type { Presentation } from "@meeting/core";
import { Player } from "@meeting/slideshow";
import { deckFile, loadDeck } from "../lib/decks.ts";

export default function SlideStage({
  presentation,
}: {
  presentation: Presentation;
}) {
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { deckId, slide, step } = presentation;
  const trigger = presentation.trigger;
  // The newest position, for a player that finishes loading after the meeting moved on.
  const latest = useRef({ slide, step });
  latest.current = { slide, step };

  // One player per deck.
  useEffect(() => {
    let cancelled = false;
    let p: Player | null = null;
    setError(null);
    loadDeck(deckId)
      .then((deck) => {
        if (cancelled || !box.current) return;
        // Only the meeting moves the presentation: PowerPoint's timed auto-advance is off.
        const passive = {
          ...deck,
          slides: deck.slides.map((s) => ({ ...s, advanceAfterMs: undefined })),
        };
        p = new Player({
          container: box.current,
          deck: passive,
          files: (path) => deckFile(deckId, path),
          onError: (e) => setError(String(e)),
        });
        p.start(latest.current);
        player.current = p;
      })
      .catch((e) => setError(String(e)));
    return () => {
      cancelled = true;
      p?.destroy();
      player.current = null;
    };
    // Position changes are handled below; only a new deck makes a new player.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId]);

  useEffect(() => {
    player.current?.show({ slide, step });
  }, [slide, step]);

  const lastTrigger = useRef(trigger?.seq ?? 0);
  useEffect(() => {
    if (!trigger || trigger.seq <= lastTrigger.current) return;
    lastTrigger.current = trigger.seq;
    player.current?.trigger(trigger.shape);
  }, [trigger]);

  return (
    <div className="slide-stage" ref={box}>
      {error && (
        <p className="slide-error">The slides couldn't be shown: {error}</p>
      )}
    </div>
  );
}
