import type {
  Actor,
  AgendaKind,
  DisplayState,
  EntryKind,
  Id,
  Location,
  BallotMode,
  MeetingConfig,
  Millis,
  Stance,
  Tally,
  Threshold,
  VoteChoice,
  VoteResult,
} from "./types.ts";

export interface NewAgendaItem {
  id: Id;
  title: string;
  kind: AgendaKind;
  notes: string;
  plannedMs: number | null;
  speakerLimitMs: number | null;
}

export type AgendaChanges = Partial<
  Omit<NewAgendaItem, "id"> & { debateMode: boolean }
>;

export interface NewParticipant {
  id: Id;
  name: string;
  pronouns: string;
  location: Location;
}

export type ParticipantChanges = Partial<Omit<NewParticipant, "id">>;

/**
 * Everything that can happen in a meeting, as recorded in its log. Events are
 * facts: `reduce` applies them without re-validating, so all checking happens
 * in `decide` before an event is written. Never change the meaning of an
 * existing event type; add a new one.
 */
export type EventBody =
  | { type: "meeting.created"; meetingId: Id; title: string }
  | { type: "meeting.renamed"; title: string }
  | { type: "meeting.configured"; config: Partial<MeetingConfig> }
  | { type: "meeting.started" }
  | { type: "meeting.recessed" }
  | { type: "meeting.resumed" }
  | { type: "meeting.ended" }
  | { type: "agenda.added"; item: NewAgendaItem; index: number }
  | { type: "agenda.updated"; id: Id; changes: AgendaChanges }
  | { type: "agenda.removed"; id: Id }
  | { type: "agenda.moved"; id: Id; index: number }
  | { type: "agenda.activated"; id: Id }
  | { type: "agenda.completed"; id: Id }
  | { type: "agenda.reopened"; id: Id }
  | { type: "stack.opened"; itemId: Id }
  | { type: "stack.closed"; itemId: Id }
  | { type: "participant.joined"; participant: NewParticipant }
  | { type: "participant.updated"; id: Id; changes: ParticipantChanges }
  | { type: "participant.removed"; id: Id }
  | { type: "participant.credentialed"; id: Id; voting: boolean }
  | {
      type: "stack.requested";
      entry: {
        id: Id;
        itemId: Id;
        participantId: Id;
        kind: EntryKind;
        stance: Stance | null;
      };
    }
  | { type: "stack.withdrawn"; entryId: Id }
  | { type: "stack.removed"; entryId: Id }
  | { type: "stack.moved"; entryId: Id; to: "next" | "back" | null }
  | { type: "stack.requeued"; entryId: Id }
  | { type: "floor.given"; entryId: Id }
  | { type: "floor.ended"; entryId: Id }
  | { type: "floor.paused"; entryId: Id }
  | { type: "floor.resumed"; entryId: Id }
  | { type: "elmo.raised"; itemId: Id; participantId: Id }
  | { type: "elmo.lowered"; itemId: Id; participantId: Id }
  | { type: "elmo.cleared"; itemId: Id }
  | {
      type: "timer.created";
      timer: {
        id: Id;
        label: string;
        durationMs: number | null;
        itemId: Id | null;
      };
    }
  | { type: "timer.started"; id: Id }
  | { type: "timer.paused"; id: Id }
  | { type: "timer.reset"; id: Id }
  | { type: "timer.deleted"; id: Id }
  | {
      type: "vote.opened";
      vote: {
        id: Id;
        itemId: Id | null;
        question: string;
        threshold: Threshold;
        mode: BallotMode;
      };
    }
  /** A ballot, new or changed. An officer's actor means they entered it for someone. */
  | { type: "vote.cast"; voteId: Id; participantId: Id; choice: VoteChoice }
  | { type: "vote.hand_counted"; voteId: Id; tally: Tally | null }
  /** Carries the result as announced, so it never changes on replay. */
  | { type: "vote.closed"; voteId: Id; result: VoteResult }
  | { type: "vote.cancelled"; voteId: Id }
  | { type: "display.changed"; changes: Partial<DisplayState> };

export type EventType = EventBody["type"];

export type MeetingEvent = EventBody & { at: Millis; actor: Actor };

/** A stored event, with its position in the log. */
export type LoggedEvent = MeetingEvent & { seq: number };
