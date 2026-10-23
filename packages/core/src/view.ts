import {
  currentSpeaker,
  speakingOrder,
  type Ephemeral,
  type QueueReason,
} from "./stack.ts";
import type {
  AgendaItem,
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
  Timer,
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
  /** Members only: their own place in things. */
  me: {
    person: PersonRef;
    /** Their waiting or speaking entries on the current item. */
    entries: EntryView[];
    elmoRaised: boolean;
  } | null;
  /** Officers only. */
  officer: {
    participants: (PersonRef & { joinedAt: Millis })[];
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
    };
  }

  let officer: MeetingView["officer"] = null;
  if (viewer.kind === "officer") {
    officer = {
      participants: Object.values(state.participants)
        .filter((p) => p.removedAt === null)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({ ...person(p.id), joinedAt: p.joinedAt })),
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
    me,
    officer,
  };
}
