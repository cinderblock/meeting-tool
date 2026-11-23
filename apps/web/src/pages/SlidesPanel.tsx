// Slides on the officer console: upload a deck (compiled in this browser), attach it to
// an agenda item, choose who may drive it from their phone, and present it.
import { useRef, useState } from "react";
import { nextPosition, type DeckInfo, type MeetingView } from "@meeting/core";
import { confirmTwice, Segmented, type Run } from "../components/bits.tsx";
import { ACCEPTED, uploadDeck } from "../lib/decks.ts";

export function SlidesPanel({
  view,
  run,
  token,
}: {
  view: MeetingView;
  run: Run;
  token: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [attach, setAttach] = useState<"item" | "none">("item");
  const item = view.currentItemId
    ? view.agenda.find((a) => a.id === view.currentItemId)
    : undefined;
  const presentation = view.display.presentation;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setReport(null);
    try {
      const result = await uploadDeck(
        file,
        {
          title: file.name.replace(/\.[^.]+$/, ""),
          itemId: attach === "item" && item ? item.id : null,
          token,
        },
        setStage,
      );
      const subs = result.fonts.filter((f) => f.source === "substitute");
      setReport(
        [
          `${result.slides} slides ready.`,
          subs.length
            ? `Fonts drawn with stand-ins: ${subs.map((f) => `${f.requested} → ${f.used}`).join(", ")}.`
            : "",
          result.warnings.length
            ? `Not shown yet: ${result.warnings.slice(0, 5).join("; ")}${result.warnings.length > 5 ? "; …" : ""}`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (e) {
      setReport(`The deck couldn't be added: ${(e as Error).message}`);
    } finally {
      setStage(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Slides</h2>
        <button
          className="btn-small"
          disabled={stage !== null}
          onClick={() => input.current?.click()}
        >
          {stage ?? "Add a deck…"}
        </button>
        <input
          ref={input}
          type="file"
          accept={ACCEPTED}
          hidden
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
      </header>
      {item && (
        <Segmented
          label="Attach new decks to"
          value={attach}
          options={[
            ["item", item.title],
            ["none", "No agenda item"],
          ]}
          onChange={setAttach}
        />
      )}
      {report && <p className="small">{report}</p>}
      {view.decks.length === 0 && (
        <p className="muted small">
          PowerPoint decks play here with their animations; PDFs and pictures
          work too. Add one to present it.
        </p>
      )}
      {view.decks.map((deck) => (
        <DeckRow
          key={deck.id}
          deck={deck}
          view={view}
          run={run}
          presenting={presentation?.deckId === deck.id}
        />
      ))}
    </section>
  );
}

function DeckRow({
  deck,
  view,
  run,
  presenting,
}: {
  deck: DeckInfo;
  view: MeetingView;
  run: Run;
  presenting: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState("");
  const people = view.officer?.participants ?? [];
  const presenter = people.find((p) => p.id === deck.presenterId);
  const itemTitle = view.agenda.find((a) => a.id === deck.itemId)?.title;
  const p = view.display.presentation;

  return (
    <div className="deck stack-v">
      <div className="row">
        <strong style={{ flex: 1 }}>{deck.title}</strong>
        <span className="muted small">
          {deck.slides.length} slides{itemTitle ? ` · ${itemTitle}` : ""}
        </span>
      </div>
      <div className="row">
        <button className="btn-small" onClick={() => setPicking(!picking)}>
          Presenter: {presenter?.name ?? "officers only"}
        </button>
        {!presenting && (
          <button
            className="btn-small btn-primary"
            onClick={() =>
              void run({ type: "presentation.start", deckId: deck.id })
            }
          >
            Present
          </button>
        )}
        <button
          className="btn-small"
          onClick={() => {
            if (confirmTwice(`Remove “${deck.title}”?`))
              void run({ type: "deck.remove", deckId: deck.id });
          }}
        >
          Remove
        </button>
      </div>
      {picking && (
        <div className="stack-v">
          <input
            placeholder="Find a participant"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Find a participant"
          />
          <div className="chips">
            <button
              aria-pressed={!deck.presenterId}
              onClick={() => {
                void run({
                  type: "deck.update",
                  deckId: deck.id,
                  presenterId: null,
                });
                setPicking(false);
              }}
            >
              Officers only
            </button>
            {people
              .filter((x) =>
                x.name.toLowerCase().includes(filter.toLowerCase()),
              )
              .slice(0, 12)
              .map((x) => (
                <button
                  key={x.id}
                  aria-pressed={x.id === deck.presenterId}
                  onClick={() => {
                    void run({
                      type: "deck.update",
                      deckId: deck.id,
                      presenterId: x.id,
                    });
                    setPicking(false);
                  }}
                >
                  {x.name}
                </button>
              ))}
          </div>
        </div>
      )}
      {presenting && p && <PresentControls deck={deck} at={p} run={run} />}
    </div>
  );
}

/** Next, back, a slide list to jump to, triggers, and stop. Shared with the presenter's phone. */
export function PresentControls({
  deck,
  at,
  run,
  stop = true,
}: {
  deck: DeckInfo;
  at: { slide: number; step: number };
  run: Run;
  stop?: boolean;
}) {
  const slide = deck.slides[at.slide];
  const [jumping, setJumping] = useState(false);
  return (
    <div className="stack-v present-controls">
      <div className="row">
        <button
          className="btn-big"
          onClick={() =>
            void run({ type: "presentation.step", direction: "prev" })
          }
        >
          Back
        </button>
        <button
          className="btn-big btn-primary"
          style={{ flex: 2 }}
          onClick={() =>
            void run({ type: "presentation.step", direction: "next" })
          }
        >
          {/* Past the last build, Next ends the deck and the presenter's control. */}
          {nextPosition(deck, at) ? "Next" : "End"}
        </button>
      </div>
      <div className="row small">
        <span style={{ flex: 1 }}>
          Slide {at.slide + 1} of {deck.slides.length}
          {slide && slide.steps > 0
            ? ` · build ${at.step} of ${slide.steps}`
            : ""}
          {slide?.name ? ` — ${slide.name}` : ""}
        </span>
        <button className="btn-small" onClick={() => setJumping(!jumping)}>
          Go to…
        </button>
        {stop && (
          <button
            className="btn-small"
            onClick={() => void run({ type: "presentation.stop" })}
          >
            Stop
          </button>
        )}
      </div>
      {slide && slide.triggers.length > 0 && (
        <div className="chips">
          {slide.triggers.map((t) => (
            <button
              key={t.shape}
              onClick={() =>
                void run({ type: "presentation.trigger", shape: t.shape })
              }
            >
              Play “{t.name}”
            </button>
          ))}
        </div>
      )}
      {jumping && (
        <ol className="slide-list">
          {deck.slides.map((s, i) => (
            <li key={i}>
              <button
                aria-current={i === at.slide}
                onClick={() => {
                  void run({ type: "presentation.goto", slide: i, step: 0 });
                  setJumping(false);
                }}
              >
                {i + 1}. {s.name}
                {s.hidden ? " (hidden)" : ""}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
