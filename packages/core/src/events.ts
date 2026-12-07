import type { MotionEventBody } from "./motions.ts";
import type { DeckInfo } from "./slides.ts";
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
  HandCountKind,
  Tally,
  Threshold,
  VoteChoice,
  VoteResult,
  VoterSnapshot,
  VotingMethod,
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
 * What officers prepared before the meeting, as it stood when a practice run
 * ended: carried whole in `meeting.restarted`, so the next run starts from it.
 */
export interface MeetingSetup {
  title: string;
  config: MeetingConfig;
  agenda: (NewAgendaItem & { debateMode: boolean })[];
  /** Presenters are participants, so they're cleared with everyone else. */
  decks: DeckInfo[];
  timers: {
    id: Id;
    label: string;
    durationMs: number | null;
    itemId: Id | null;
  }[];
  display: Pick<DisplayState, "message" | "showJoinCode">;
}

/**
 * Everything that can happen in a meeting, as recorded in its log. Events are
 * facts: `reduce` applies them without re-validating, so all checking happens
 * in `decide` before an event is written. Never change the meaning of an
 * existing event type; add a new one.
 */
export type EventBody =
  /** `practice`: the meeting starts in practice run 1. Absent in older records: real. */
  | { type: "meeting.created"; meetingId: Id; title: string; practice?: true }
  /**
   * A practice run ended and the meeting starts over from `setup`: the next
   * practice run, or, when `practiceRun` is null, the real meeting.
   */
  | {
      type: "meeting.restarted";
      practiceRun: number | null;
      setup: MeetingSetup;
    }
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
      type: "participant.voting_set";
      id: Id;
      method: VotingMethod;
      room: string | null;
    }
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
        /** Who may vote, and how, frozen for this vote. */
        voters: Record<Id, VoterSnapshot>;
        rooms: string[];
      };
    }
  /** A named ballot, new or changed. An officer's actor means they entered it for someone. */
  | { type: "vote.cast"; voteId: Id; participantId: Id; choice: VoteChoice }
  /** That someone cast a secret ballot. The choice is stored apart: see `SecretBallot`. */
  | { type: "vote.secret_cast"; voteId: Id; participantId: Id }
  | {
      type: "vote.hand_entered";
      voteId: Id;
      entry: {
        id: Id;
        room: string;
        kind: HandCountKind;
        tally: Tally;
        supersedes: Id | null;
        note: string;
      };
    }
  /** Carries the result as announced, so it never changes on replay. */
  | { type: "vote.closed"; voteId: Id; result: VoteResult }
  /** A hand count entered after close changed the result. */
  | { type: "vote.result_revised"; voteId: Id; result: VoteResult; entryId: Id }
  | { type: "vote.cancelled"; voteId: Id }
  | { type: "display.changed"; changes: Partial<DisplayState> }
  | { type: "deck.added"; deck: DeckInfo }
  | {
      type: "deck.updated";
      deckId: Id;
      changes: Partial<Pick<DeckInfo, "title" | "itemId" | "presenterId">>;
    }
  | { type: "deck.removed"; deckId: Id }
  | { type: "presentation.started"; deckId: Id; slide: number; step: number }
  | { type: "presentation.moved"; slide: number; step: number }
  | { type: "presentation.triggered"; shape: string }
  | { type: "presentation.stopped" }
  | MotionEventBody;

export type EventType = EventBody["type"];

export type MeetingEvent = EventBody & { at: Millis; actor: Actor };

/** A stored event, with its position in the log. */
export type LoggedEvent = MeetingEvent & { seq: number };

/**
 * A secret ballot's choice. Stored apart from the event log, with no voter, no
 * time and no order, and applied to the tally after the log on load. The log's
 * `vote.secret_cast` says only that someone voted.
 *
 * This keeps choices from other members and from anyone reading an export. It
 * doesn't keep them from whoever runs the server: they could log choices as
 * they arrive. Contested elections belong on a dedicated tool.
 */
export interface SecretBallot {
  voteId: Id;
  choice: VoteChoice;
}
