import {
  currentSpeaker,
  speakingOrder,
  type Ephemeral,
  type QueueReason,
} from "./stack.ts";
import { canVote, eligibleCount, openVote, tallyBallots } from "./vote.ts";
import type {
  AgendaItem,
  BallotMode,
  DisplayState,
  EntryKind,
  EntryStatus,
  Id,
  Location,
  MeetingConfig,
  MeetingPhase,
  MeetingState,
  Millis,
  OfficerRole,
  Stance,
  Stopwatch,
  Tally,
  Threshold,
  Timer,
  Vote,
  VoteChoice,
  VoteResult,
  VoteStatus,
} from "./types.ts";

/**
 * Who a view is for. The server builds one view per connected client, so
 * anything a role shouldn't see is simply never sent.
 */
export type Viewer =
  | { kind: "officer"; deviceId: Id; name: string; role: OfficerRole }
  | { kind: "member"; participantId: Id }
  | { kind: "display" };

export interface PersonRef {
  id: Id;
  name: string;
  pronouns: string;
  location: Location;
}

export interface EntryView {
  id: Id;
  person: PersonRef;
  kind: EntryKind;
  stance: Stance | null;
  requestedAt: Millis;
  status: EntryStatus;
  speechesOnItem: number;
  speechesInMeeting: number;
}

export interface QueuedView extends EntryView {
  reason: QueueReason;
}

export interface SpeakerView extends EntryView {
  clock: Stopwatch;
  paused: boolean;
  limitMs: number | null;
}

export interface FloorView {
  itemId: Id;
  speaker: SpeakerView | null;
  queue: QueuedView[];
  elmoCount: number;
}

export interface VoteSummary {
  id: Id;
  itemId: Id | null;
  question: string;
  threshold: Threshold;
  mode: BallotMode;
  status: VoteStatus;
  openedAt: Millis;
  closedAt: Millis | null;
  /** Everyone, once closed. */
  result: VoteResult | null;
}

export interface VoteView extends VoteSummary {
  /** Ballots cast in the app so far. Everyone sees this. */
  cast: number;
  /** Eligible voters present right now (frozen in `result` at close). */
  eligible: number;
  /** The running app tally. Officers only while open. */
  tally: Tally | null;
  /** The entered hand count. Officers only while open. */
  hand: Tally | null;
  /**
   * Who voted how. Officers always; everyone for a closed roll-call vote;
   * otherwise `null`.
   */
  roster:
    | { person: PersonRef; choice: VoteChoice; enteredBy: string | null }[]
    | null;
}

export interface MeetingView {
  viewer: Viewer;
  meeting: {
    id: Id;
    title: string;
    phase: MeetingPhase;
    startedAt: Millis | null;
    endedAt: Millis | null;
    clock: Stopwatch;
    config: MeetingConfig;
  };
  agenda: AgendaItem[];
  currentItemId: Id | null;
  floor: FloorView | null;
  timers: Timer[];
  display: DisplayState;
  /** The open vote, or else the one the display is showing. */
  vote: VoteView | null;
  /** Every closed or cancelled vote, newest first. */
  voteHistory: VoteSummary[];
  /** Members only: their own place in things. */
  me: {
    person: PersonRef;
    /** Their waiting or speaking entries on the current item. */
    entries: EntryView[];
    elmoRaised: boolean;
    /** May vote under the meeting's rules. */
    canVote: boolean;
    /** Their ballot on `vote`, if they've cast one. */
    ballot: VoteChoice | null;
  } | null;
  /** Officers only. */
  officer: {
    participants: (PersonRef & { joinedAt: Millis; voting: boolean })[];
    /** Eligible voters who haven't voted on the open vote. */
    notVoted: PersonRef[];
    /** Finished entries on the current item, newest first, for requeueing. */
    history: EntryView[];
    elmoNames: string[];
  } | null;
}

const UNKNOWN: Omit<PersonRef, "id"> = {
  name: "(unknown)",
  pronouns: "",
  location: "room",
};

export function viewFor(
  state: MeetingState,
  viewer: Viewer,
  ephemeral: Ephemeral,
): MeetingView {
  const person = (id: Id): PersonRef => {
    const p = state.participants[id];
    return p
      ? { id, name: p.name, pronouns: p.pronouns, location: p.location }
      : { id, ...UNKNOWN };
  };
  const counts = (participantId: Id, itemId: Id) => {
    let onItem = 0;
    let inMeeting = 0;
    for (const e of Object.values(state.stack)) {
      if (e.participantId !== participantId || e.kind !== "speak") continue;
      if (e.status !== "done" && e.status !== "speaking") continue;
      inMeeting++;
      if (e.itemId === itemId) onItem++;
    }
    return { speechesOnItem: onItem, speechesInMeeting: inMeeting };
  };
  const entryView = (e: MeetingState["stack"][Id]): EntryView => ({
    id: e.id,
    person: person(e.participantId),
    kind: e.kind,
    stance: e.stance,
    requestedAt: e.requestedAt,
    status: e.status,
    ...counts(e.participantId, e.itemId),
  });

  const itemId = state.currentItemId;
  const item = itemId ? state.agenda[itemId] : undefined;
  let floor: FloorView | null = null;
  if (item) {
    const speaker = currentSpeaker(state, item.id);
    floor = {
      itemId: item.id,
      speaker: speaker
        ? {
            ...entryView(speaker),
            clock: speaker.clock,
            paused: speaker.paused,
            limitMs:
              speaker.kind === "speak"
                ? (item.speakerLimitMs ?? state.config.speakerLimitMs)
                : null,
          }
        : null,
      queue: speakingOrder(state, item.id, ephemeral).map((q) => ({
        ...entryView(q.entry),
        speechesOnItem: q.speechesOnItem,
        speechesInMeeting: q.speechesInMeeting,
        reason: q.reason,
      })),
      elmoCount: Object.keys(state.elmo[item.id] ?? {}).length,
    };
  }

  const summary = (v: Vote): VoteSummary => ({
    id: v.id,
    itemId: v.itemId,
    question: v.question,
    threshold: v.threshold,
    mode: v.mode,
    status: v.status,
    openedAt: v.openedAt,
    closedAt: v.closedAt,
    result: v.status === "closed" ? v.result : null,
  });
  const current =
    openVote(state) ??
    (state.display.voteId ? state.votes[state.display.voteId] : undefined) ??
    null;
  let vote: VoteView | null = null;
  if (current) {
    const isOpen = current.status === "open";
    const officerSees = viewer.kind === "officer";
    const showNames =
      officerSees ||
      (current.mode === "roll_call" && current.status === "closed");
    vote = {
      ...summary(current),
      cast: Object.keys(current.ballots).length,
      eligible: isOpen ? eligibleCount(state) : (current.result?.eligible ?? 0),
      tally: officerSees || !isOpen ? tallyBallots(current) : null,
      hand: officerSees || !isOpen ? current.hand : null,
      roster: showNames
        ? Object.entries(current.ballots)
            .map(([pid, b]) => ({
              person: person(pid),
              choice: b.choice,
              enteredBy: b.enteredBy,
            }))
            .sort((a, b) => a.person.name.localeCompare(b.person.name))
        : null,
    };
  }
  const voteHistory = state.voteOrder
    .flatMap((id) => state.votes[id] ?? [])
    .filter((v) => v.status !== "open")
    .reverse()
    .map(summary);

  let me: MeetingView["me"] = null;
  if (viewer.kind === "member" && state.participants[viewer.participantId]) {
    const pid = viewer.participantId;
    me = {
      person: person(pid),
      entries: item
        ? Object.values(state.stack)
            .filter(
              (e) =>
                e.itemId === item.id &&
                e.participantId === pid &&
                (e.status === "queued" || e.status === "speaking"),
            )
            .map(entryView)
        : [],
      elmoRaised: Boolean(item && state.elmo[item.id]?.[pid]),
      canVote: canVote(state, state.participants[pid]),
      ballot: current?.ballots[pid]?.choice ?? null,
    };
  }

  let officer: MeetingView["officer"] = null;
  if (viewer.kind === "officer") {
    officer = {
      participants: Object.values(state.participants)
        .filter((p) => p.removedAt === null)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({
          ...person(p.id),
          joinedAt: p.joinedAt,
          voting: p.voting,
        })),
      notVoted:
        current?.status === "open"
          ? Object.values(state.participants)
              .filter((p) => canVote(state, p) && !current.ballots[p.id])
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => person(p.id))
          : [],
      history: item
        ? Object.values(state.stack)
            .filter(
              (e) =>
                e.itemId === item.id &&
                (e.status === "done" ||
                  e.status === "withdrawn" ||
                  e.status === "removed"),
            )
            .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
            .map(entryView)
        : [],
      elmoNames: item
        ? Object.keys(state.elmo[item.id] ?? {}).map((id) => person(id).name)
        : [],
    };
  }

  return {
    viewer,
    meeting: {
      id: state.id,
      title: state.title,
      phase: state.phase,
      startedAt: state.startedAt,
      endedAt: state.endedAt,
      clock: state.clock,
      config: state.config,
    },
    agenda: state.agendaOrder.flatMap((id) => state.agenda[id] ?? []),
    currentItemId: state.currentItemId,
    floor,
    timers: Object.values(state.timers),
    display: state.display,
    vote,
    voteHistory,
    me,
    officer,
  };
}
