import { startClock, stopClock, stoppedClock } from "./clock.ts";
import type { MeetingEvent, MeetingSetup, SecretBallot } from "./events.ts";
import { emptyMotionBook, reduceMotions } from "./motions.ts";
import {
  DEFAULT_CONFIG,
  type AgendaItem,
  type HandCount,
  type Id,
  type MeetingState,
  type Millis,
  type StackEntry,
  type Vote,
} from "./types.ts";
import { actorName, emptyTally } from "./vote.ts";

export function emptyMeeting(
  id: Id,
  title: string,
  at: Millis,
  practiceRun: number | null = null,
): MeetingState {
  return {
    id,
    title,
    createdAt: at,
    practiceRun,
    phase: "not_started",
    startedAt: null,
    endedAt: null,
    clock: stoppedClock(),
    config: { ...DEFAULT_CONFIG },
    agendaOrder: [],
    agenda: {},
    currentItemId: null,
    participants: {},
    stack: {},
    timers: {},
    elmo: {},
    voteOrder: [],
    votes: {},
    decks: {},
    deckOrder: [],
    motions: emptyMotionBook(),
    display: {
      layout: "standard",
      message: "",
      showJoinCode: true,
      voteId: null,
      presentation: null,
    },
  };
}

/**
 * A fresh run of the meeting from its setup: what officers prepared stays,
 * everything that happened in the run (participants, stack, votes, motions,
 * clocks) is gone, and every agenda item is pending again.
 */
function fromSetup(
  s: MeetingState,
  setup: MeetingSetup,
  practiceRun: number | null,
): MeetingState {
  const fresh = emptyMeeting(s.id, setup.title, s.createdAt, practiceRun);
  return {
    ...fresh,
    config: setup.config,
    agendaOrder: setup.agenda.map((i) => i.id),
    agenda: Object.fromEntries(
      setup.agenda.map((i) => [
        i.id,
        {
          ...i,
          status: "pending",
          clock: stoppedClock(),
          stackOpen: true,
        } satisfies AgendaItem,
      ]),
    ),
    timers: Object.fromEntries(
      setup.timers.map((t) => [t.id, { ...t, clock: stoppedClock() }]),
    ),
    decks: Object.fromEntries(setup.decks.map((d) => [d.id, d])),
    deckOrder: setup.decks.map((d) => d.id),
    display: { ...fresh.display, ...setup.display },
  };
}

/** What officers prepared, from the current state: see `MeetingSetup`. */
export function setupOf(s: MeetingState): MeetingSetup {
  return {
    title: s.title,
    config: s.config,
    agenda: s.agendaOrder.flatMap((id) => {
      const i = s.agenda[id];
      if (!i) return [];
      const {
        id: _,
        title,
        kind,
        notes,
        plannedMs,
        speakerLimitMs,
        debateMode,
      } = i;
      return [
        { id, title, kind, notes, plannedMs, speakerLimitMs, debateMode },
      ];
    }),
    decks: s.deckOrder.flatMap((id) => {
      const d = s.decks[id];
      return d ? [{ ...d, presenterId: null }] : [];
    }),
    timers: Object.values(s.timers).map(
      ({ id, label, durationMs, itemId }) => ({
        id,
        label,
        durationMs,
        itemId,
      }),
    ),
    display: {
      message: s.display.message,
      showJoinCode: s.display.showJoinCode,
    },
  };
}

/**
 * Folds a whole log, then the secret ballots kept beside it. The first event
 * must be `meeting.created`.
 */
export function replay(
  events: Iterable<MeetingEvent>,
  secretBallots: Iterable<SecretBallot> = [],
): MeetingState | null {
  let state: MeetingState | null = null;
  for (const event of events) {
    if (event.type === "meeting.created") {
      state = emptyMeeting(
        event.meetingId,
        event.title,
        event.at,
        event.practice ? 1 : null,
      );
    } else if (state) {
      state = reduce(state, event);
    }
  }
  if (!state) return null;
  for (const ballot of secretBallots) state = applySecretBallot(state, ballot);
  return state;
}

/**
 * Applies one event. Pure: returns a new state and never mutates `prev`, so
 * views can compare by reference. Events were validated by `decide` when they
 * were recorded, so this trusts them, but it still ignores references to
 * things that don't exist rather than throwing, so one bad record can't make
 * a whole log unreadable.
 */
export function reduce(prev: MeetingState, event: MeetingEvent): MeetingState {
  const state = applyEvent(prev, event);
  return state === prev ? prev : syncClocks(state, event.at);
}

function applyEvent(s: MeetingState, e: MeetingEvent): MeetingState {
  switch (e.type) {
    case "meeting.created":
      return s;
    case "motion.made":
    case "motion.seconded":
    case "motion.dropped":
    case "motion.put":
    case "motion.decided":
    case "motion.edited":
    case "motion.undone": {
      const motions = reduceMotions(s.motions, e);
      return motions === s.motions ? s : { ...s, motions };
    }
    case "meeting.restarted":
      return fromSetup(s, e.setup, e.practiceRun);
    case "meeting.renamed":
      return { ...s, title: e.title };
    case "meeting.configured":
      return { ...s, config: { ...s.config, ...e.config } };
    case "meeting.started":
      return s.phase === "not_started"
        ? { ...s, phase: "in_session", startedAt: e.at }
        : s;
    case "meeting.recessed":
      return s.phase === "in_session" ? { ...s, phase: "recess" } : s;
    case "meeting.resumed":
      return s.phase === "recess" ? { ...s, phase: "in_session" } : s;
    case "meeting.ended":
      return { ...s, phase: "ended", endedAt: e.at };

    case "agenda.added": {
      const order = [...s.agendaOrder];
      order.splice(clampIndex(e.index, order.length), 0, e.item.id);
      return {
        ...s,
        agendaOrder: order,
        agenda: {
          ...s.agenda,
          [e.item.id]: {
            ...e.item,
            status: "pending",
            clock: stoppedClock(),
            stackOpen: true,
            debateMode: false,
          },
        },
      };
    }
    case "agenda.updated":
      return patchItem(s, e.id, e.changes);
    case "agenda.removed": {
      if (!s.agenda[e.id]) return s;
      const { [e.id]: _removed, ...agenda } = s.agenda;
      return {
        ...s,
        agenda,
        agendaOrder: s.agendaOrder.filter((id) => id !== e.id),
        currentItemId: s.currentItemId === e.id ? null : s.currentItemId,
        decks: Object.fromEntries(
          Object.entries(s.decks).map(([id, d]) => [
            id,
            d.itemId === e.id ? { ...d, itemId: null } : d,
          ]),
        ),
      };
    }
    case "agenda.moved": {
      if (!s.agenda[e.id]) return s;
      const order = s.agendaOrder.filter((id) => id !== e.id);
      order.splice(clampIndex(e.index, order.length), 0, e.id);
      return { ...s, agendaOrder: order };
    }
    case "agenda.activated": {
      if (!s.agenda[e.id]) return s;
      let next = s;
      if (s.currentItemId && s.currentItemId !== e.id) {
        next = endFloor(next, s.currentItemId, e.at);
        next = patchItem(next, s.currentItemId, { status: "done" });
      }
      next = patchItem(next, e.id, { status: "active" });
      return { ...next, currentItemId: e.id };
    }
    case "agenda.completed": {
      if (!s.agenda[e.id]) return s;
      let next = endFloor(s, e.id, e.at);
      next = patchItem(next, e.id, { status: "done" });
      return s.currentItemId === e.id ? { ...next, currentItemId: null } : next;
    }
    case "agenda.reopened":
      return s.agenda[e.id]?.status === "done"
        ? patchItem(s, e.id, { status: "pending" })
        : s;
    case "stack.opened":
      return patchItem(s, e.itemId, { stackOpen: true });
    case "stack.closed":
      return patchItem(s, e.itemId, { stackOpen: false });

    case "participant.joined":
      return {
        ...s,
        participants: {
          ...s.participants,
          [e.participant.id]: {
            ...e.participant,
            joinedAt: e.at,
            removedAt: null,
            voting: false,
            method: "device",
            room:
              e.participant.location === "room"
                ? (s.config.rooms[0] ?? null)
                : null,
          },
        },
      };
    case "participant.updated": {
      const p = s.participants[e.id];
      if (!p) return s;
      const next = { ...p, ...e.changes };
      // Remote participants aren't in a room; someone arriving lands in the first.
      if (next.location === "remote") next.room = null;
      else if (next.room === null) next.room = s.config.rooms[0] ?? null;
      return { ...s, participants: { ...s.participants, [e.id]: next } };
    }
    case "participant.removed": {
      const p = s.participants[e.id];
      if (!p) return s;
      let next: MeetingState = {
        ...s,
        participants: { ...s.participants, [e.id]: { ...p, removedAt: e.at } },
      };
      for (const entry of Object.values(s.stack)) {
        if (entry.participantId === e.id && entry.status === "queued") {
          next = patchEntry(next, entry.id, {
            status: "removed",
            endedAt: e.at,
          });
        }
      }
      return next;
    }

    case "participant.credentialed": {
      const p = s.participants[e.id];
      if (!p) return s;
      return {
        ...s,
        participants: { ...s.participants, [e.id]: { ...p, voting: e.voting } },
      };
    }
    case "participant.voting_set": {
      const p = s.participants[e.id];
      if (!p) return s;
      return {
        ...s,
        participants: {
          ...s.participants,
          [e.id]: { ...p, method: e.method, room: e.room },
        },
      };
    }

    case "stack.requested":
      return {
        ...s,
        stack: {
          ...s.stack,
          [e.entry.id]: {
            ...e.entry,
            requestedAt: e.at,
            status: "queued",
            chairMove: null,
            clock: stoppedClock(),
            paused: false,
            startedAt: null,
            endedAt: null,
          },
        },
      };
    case "stack.withdrawn":
      return ifStatus(s, e.entryId, ["queued"], {
        status: "withdrawn",
        endedAt: e.at,
      });
    case "stack.removed":
      return ifStatus(s, e.entryId, ["queued", "speaking"], {
        status: "removed",
        endedAt: e.at,
      });
    case "stack.moved":
      return ifStatus(s, e.entryId, ["queued"], {
        chairMove: e.to ? { to: e.to, at: e.at } : null,
      });
    case "stack.requeued":
      return ifStatus(s, e.entryId, ["done", "withdrawn", "removed"], {
        status: "queued",
        chairMove: null,
        endedAt: null,
      });
    case "floor.given": {
      const entry = s.stack[e.entryId];
      if (!entry || entry.status !== "queued") return s;
      const next = endFloor(s, entry.itemId, e.at);
      return patchEntry(next, e.entryId, {
        status: "speaking",
        startedAt: e.at,
        paused: false,
      });
    }
    case "floor.ended":
      return ifStatus(s, e.entryId, ["speaking"], {
        status: "done",
        endedAt: e.at,
      });
    case "floor.paused":
      return ifStatus(s, e.entryId, ["speaking"], { paused: true });
    case "floor.resumed":
      return ifStatus(s, e.entryId, ["speaking"], { paused: false });

    case "elmo.raised":
      return {
        ...s,
        elmo: {
          ...s.elmo,
          [e.itemId]: { ...s.elmo[e.itemId], [e.participantId]: e.at },
        },
      };
    case "elmo.lowered": {
      const raised = s.elmo[e.itemId];
      if (!raised?.[e.participantId]) return s;
      const { [e.participantId]: _lowered, ...rest } = raised;
      return { ...s, elmo: { ...s.elmo, [e.itemId]: rest } };
    }
    case "elmo.cleared":
      return { ...s, elmo: { ...s.elmo, [e.itemId]: {} } };

    case "timer.created":
      return {
        ...s,
        timers: {
          ...s.timers,
          [e.timer.id]: { ...e.timer, clock: stoppedClock() },
        },
      };
    case "timer.started":
      return patchTimer(s, e.id, (t) => ({
        ...t,
        clock: startClock(t.clock, e.at),
      }));
    case "timer.paused":
      return patchTimer(s, e.id, (t) => ({
        ...t,
        clock: stopClock(t.clock, e.at),
      }));
    case "timer.reset":
      return patchTimer(s, e.id, (t) => ({ ...t, clock: stoppedClock() }));
    case "timer.deleted": {
      if (!s.timers[e.id]) return s;
      const { [e.id]: _deleted, ...timers } = s.timers;
      return { ...s, timers };
    }

    case "vote.opened":
      return {
        ...s,
        voteOrder: [...s.voteOrder, e.vote.id],
        votes: {
          ...s.votes,
          [e.vote.id]: {
            ...e.vote,
            status: "open",
            openedAt: e.at,
            closedAt: null,
            ballots: {},
            secretCast: {},
            secretTally: emptyTally(),
            handCounts: [],
            result: null,
            announced: null,
            revisions: [],
          },
        },
        display: { ...s.display, voteId: e.vote.id },
      };
    case "vote.cast":
      return patchOpenVote(s, e.voteId, (v) => ({
        ...v,
        ballots: {
          ...v.ballots,
          [e.participantId]: {
            choice: e.choice,
            at: e.at,
            enteredBy: e.actor.kind === "officer" ? e.actor.name : null,
          },
        },
      }));
    case "vote.secret_cast":
      return patchOpenVote(s, e.voteId, (v) => ({
        ...v,
        secretCast: { ...v.secretCast, [e.participantId]: e.at },
      }));
    case "vote.hand_entered": {
      const v = s.votes[e.voteId];
      if (!v || v.status === "cancelled") return s;
      const entry: HandCount = {
        ...e.entry,
        enteredBy: actorName(e.actor),
        at: e.at,
        afterClose: v.status === "closed",
      };
      return patchVote(s, v.id, { handCounts: [...v.handCounts, entry] });
    }
    case "vote.closed":
      return patchOpenVote(s, e.voteId, (v) => ({
        ...v,
        status: "closed",
        closedAt: e.at,
        result: e.result,
        announced: e.result,
      }));
    case "vote.result_revised": {
      const v = s.votes[e.voteId];
      if (!v || v.status !== "closed") return s;
      return patchVote(s, v.id, {
        result: e.result,
        revisions: [
          ...v.revisions,
          {
            result: e.result,
            at: e.at,
            by: actorName(e.actor),
            entryId: e.entryId,
          },
        ],
      });
    }
    case "vote.cancelled": {
      const next = patchOpenVote(s, e.voteId, (v) => ({
        ...v,
        status: "cancelled",
        closedAt: e.at,
      }));
      return next.display.voteId === e.voteId
        ? { ...next, display: { ...next.display, voteId: null } }
        : next;
    }

    case "display.changed":
      return { ...s, display: { ...s.display, ...e.changes } };

    case "deck.added":
      return {
        ...s,
        decks: { ...s.decks, [e.deck.id]: e.deck },
        deckOrder: [...s.deckOrder, e.deck.id],
      };
    case "deck.updated": {
      const deck = s.decks[e.deckId];
      if (!deck) return s;
      return {
        ...s,
        decks: { ...s.decks, [e.deckId]: { ...deck, ...e.changes } },
      };
    }
    case "deck.removed": {
      const { [e.deckId]: _removed, ...decks } = s.decks;
      return {
        ...s,
        decks,
        deckOrder: s.deckOrder.filter((id) => id !== e.deckId),
      };
    }
    case "presentation.started":
      return {
        ...s,
        display: {
          ...s.display,
          layout: "slides",
          presentation: {
            deckId: e.deckId,
            slide: e.slide,
            step: e.step,
            startedAt: e.at,
            trigger: null,
          },
        },
      };
    case "presentation.moved": {
      const p = s.display.presentation;
      if (!p) return s;
      return {
        ...s,
        display: {
          ...s.display,
          presentation: { ...p, slide: e.slide, step: e.step, trigger: null },
        },
      };
    }
    case "presentation.triggered": {
      const p = s.display.presentation;
      if (!p) return s;
      return {
        ...s,
        display: {
          ...s.display,
          presentation: {
            ...p,
            trigger: { shape: e.shape, seq: (p.trigger?.seq ?? 0) + 1 },
          },
        },
      };
    }
    case "presentation.stopped": {
      // However it ends, the speaker's control of the deck ends with it; an
      // officer chooses a presenter again to hand it back.
      const deckId = s.display.presentation?.deckId;
      const deck = deckId ? s.decks[deckId] : undefined;
      return {
        ...s,
        decks: deck
          ? { ...s.decks, [deck.id]: { ...deck, presenterId: null } }
          : s.decks,
        display: {
          ...s.display,
          presentation: null,
          layout: s.display.layout === "slides" ? "standard" : s.display.layout,
        },
      };
    }
  }
}

function patchOpenVote(
  s: MeetingState,
  id: Id,
  f: (v: Vote) => Vote,
): MeetingState {
  const vote = s.votes[id];
  if (!vote || vote.status !== "open") return s;
  return { ...s, votes: { ...s.votes, [id]: f(vote) } };
}

function patchVote(
  s: MeetingState,
  id: Id,
  changes: Partial<Vote>,
): MeetingState {
  const vote = s.votes[id];
  if (!vote) return s;
  return { ...s, votes: { ...s.votes, [id]: { ...vote, ...changes } } };
}

/**
 * Adds a secret ballot's choice to its vote's tally. Secret ballots are kept
 * apart from the log (see `SecretBallot`); they're applied as they're cast,
 * and after the whole log on load.
 */
export function applySecretBallot(
  s: MeetingState,
  ballot: SecretBallot,
): MeetingState {
  const vote = s.votes[ballot.voteId];
  if (!vote) return s;
  const secretTally = {
    ...vote.secretTally,
    [ballot.choice]: vote.secretTally[ballot.choice] + 1,
  };
  return patchVote(s, vote.id, { secretTally });
}

/**
 * Starts and stops the meeting, item and speaker clocks so each runs exactly
 * when it should. Deriving this after every event, rather than hand-coding it
 * in each case above, is what keeps a recess from forgetting a speaker's clock.
 */
function syncClocks(s: MeetingState, now: Millis): MeetingState {
  const inSession = s.phase === "in_session";
  let next = s;

  const meetingClock = inSession
    ? startClock(s.clock, now)
    : stopClock(s.clock, now);
  if (meetingClock !== s.clock) next = { ...next, clock: meetingClock };

  for (const item of Object.values(s.agenda)) {
    const shouldRun = inSession && item.status === "active";
    const clock = shouldRun
      ? startClock(item.clock, now)
      : stopClock(item.clock, now);
    if (clock !== item.clock) {
      next = {
        ...next,
        agenda: { ...next.agenda, [item.id]: { ...item, clock } },
      };
    }
  }

  for (const entry of Object.values(s.stack)) {
    if (entry.status !== "speaking" && entry.clock.runningSince === null) {
      continue;
    }
    const shouldRun = inSession && entry.status === "speaking" && !entry.paused;
    const clock = shouldRun
      ? startClock(entry.clock, now)
      : stopClock(entry.clock, now);
    if (clock !== entry.clock) {
      next = {
        ...next,
        stack: { ...next.stack, [entry.id]: { ...entry, clock } },
      };
    }
  }
  return next;
}

/** Ends whoever holds the floor on an item. */
function endFloor(s: MeetingState, itemId: Id, at: Millis): MeetingState {
  let next = s;
  for (const entry of Object.values(s.stack)) {
    if (entry.itemId === itemId && entry.status === "speaking") {
      next = patchEntry(next, entry.id, { status: "done", endedAt: at });
    }
  }
  return next;
}

function patchItem(
  s: MeetingState,
  id: Id,
  changes: Partial<MeetingState["agenda"][Id]>,
): MeetingState {
  const item = s.agenda[id];
  if (!item) return s;
  return { ...s, agenda: { ...s.agenda, [id]: { ...item, ...changes } } };
}

function patchEntry(
  s: MeetingState,
  id: Id,
  changes: Partial<StackEntry>,
): MeetingState {
  const entry = s.stack[id];
  if (!entry) return s;
  return { ...s, stack: { ...s.stack, [id]: { ...entry, ...changes } } };
}

function ifStatus(
  s: MeetingState,
  id: Id,
  from: StackEntry["status"][],
  changes: Partial<StackEntry>,
): MeetingState {
  const entry = s.stack[id];
  return entry && from.includes(entry.status) ? patchEntry(s, id, changes) : s;
}

function patchTimer(
  s: MeetingState,
  id: Id,
  f: (t: MeetingState["timers"][Id]) => MeetingState["timers"][Id],
): MeetingState {
  const timer = s.timers[id];
  if (!timer) return s;
  return { ...s, timers: { ...s.timers, [id]: f(timer) } };
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length, Math.floor(index)));
}
