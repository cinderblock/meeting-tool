/**
 * The meeting's state. Everything here is derived by folding the event log
 * through `reduce`, so nothing in this file may hold data that isn't in an
 * event. (The one deliberate exception, self-declared stack priority, lives
 * outside the state entirely: see `Ephemeral` in `stack.ts`.)
 */

import type { MotionBook } from "./motions.ts";
import type { DeckInfo, Presentation } from "./slides.ts";

export type Id = string;
/** Epoch milliseconds. */
export type Millis = number;

/**
 * Elapsed time that can be paused. Running while `runningSince` is set; total
 * elapsed is `accumulatedMs` plus the time since `runningSince`.
 */
export interface Stopwatch {
  runningSince: Millis | null;
  accumulatedMs: number;
}

export type AgendaKind =
  | "business"
  | "discussion"
  | "presentation"
  | "report"
  | "breakout"
  | "break"
  | "other";

export type AgendaStatus = "pending" | "active" | "done";

export interface AgendaItem {
  id: Id;
  title: string;
  kind: AgendaKind;
  /** Free text shown to everyone: the motion text, the presenter, links. */
  notes: string;
  /** Planned duration. `null` means untimed. */
  plannedMs: number | null;
  /** Per-speaker limit for this item; `null` falls back to the meeting's. */
  speakerLimitMs: number | null;
  status: AgendaStatus;
  /** Time spent on this item while it was active and the meeting in session. */
  clock: Stopwatch;
  /** Whether members may add themselves to this item's stack. */
  stackOpen: boolean;
  /** Alternate for/against speakers when both are waiting. */
  debateMode: boolean;
}

export type Location = "room" | "remote";

/**
 * How a participant votes: in the app, or by hand (a raised hand or placard)
 * counted by tellers in their room. One method each, so nobody is counted
 * twice. Remote participants always vote on a device.
 */
export type VotingMethod = "device" | "hand";

export interface Participant {
  id: Id;
  name: string;
  pronouns: string;
  location: Location;
  joinedAt: Millis;
  /** Set when an officer removes them; they stay in the log for attribution. */
  removedAt: Millis | null;
  /**
   * Credentialed to vote. Set by an officer (the credentials desk), never by
   * the member: joining from the room QR proves nothing about membership.
   */
  voting: boolean;
  method: VotingMethod;
  /** Which of `MeetingConfig.rooms` they're in; `null` when remote. */
  room: string | null;
}

/**
 * Interrupt kinds jump the speaking stack, in this order. `speak` is the
 * ordinary request and is ordered by the progressive rules.
 */
export const INTERRUPT_KINDS = [
  "point_of_order",
  "point_of_privilege",
  "point_of_information",
  "clarifying_question",
] as const;
export type InterruptKind = (typeof INTERRUPT_KINDS)[number];
export type EntryKind = "speak" | InterruptKind;

export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
  speak: "Speak",
  point_of_order: "Point of order",
  point_of_privilege: "Point of personal privilege",
  point_of_information: "Point of information",
  clarifying_question: "Clarifying question",
};

export type Stance = "for" | "against";

export type EntryStatus =
  | "queued"
  | "speaking"
  | "done"
  | "withdrawn"
  | "removed";

/** An explicit, visible chair override of the computed order. */
export interface ChairMove {
  to: "next" | "back";
  at: Millis;
}

export interface StackEntry {
  id: Id;
  itemId: Id;
  participantId: Id;
  kind: EntryKind;
  stance: Stance | null;
  requestedAt: Millis;
  status: EntryStatus;
  chairMove: ChairMove | null;
  /** Speaking time, for whoever holds the floor. */
  clock: Stopwatch;
  /** The facilitator paused this speaker's clock (for a point of order, say). */
  paused: boolean;
  startedAt: Millis | null;
  endedAt: Millis | null;
}

/**
 * The tie-breakers that order ordinary speakers, applied in sequence. Request
 * time is always the final tie-breaker.
 */
export type ProgressiveTier =
  /** Hasn't spoken on this agenda item yet. */
  | "first_on_item"
  /** Fewer speeches on this agenda item. */
  | "fewer_on_item"
  /** Fewer speeches in the whole meeting. */
  | "fewer_in_meeting"
  /** Self-declared priority (only if `selfPriorityEnabled`). */
  | "self_priority";

export const PROGRESSIVE_TIER_LABELS: Record<ProgressiveTier, string> = {
  first_on_item: "Hasn't spoken on this item",
  fewer_on_item: "Fewer speeches on this item",
  fewer_in_meeting: "Fewer speeches this meeting",
  self_priority: "Self-declared priority",
};

export interface MeetingConfig {
  /** Default per-speaker limit. `null` means untimed. */
  speakerLimitMs: number | null;
  progressiveTiers: ProgressiveTier[];
  /**
   * Lets members mark a stack request as priority (for example, for members of
   * marginalized groups, per the chapter's practice). Never shown, never
   * logged. See `Ephemeral`.
   */
  selfPriorityEnabled: boolean;
  /** ELMO signals at which the display highlights the count. `null`: never. */
  elmoThreshold: number | null;
  /**
   * Who may cast a ballot: only participants an officer has credentialed, or
   * anyone who joined. `anyone` is for informal meetings and testing.
   */
  voterEligibility: VoterEligibility;
  /** Rooms counted separately by hand. The first is where people land by default. */
  rooms: string[];
  /**
   * How members get in: `open`, anyone with the join page, giving a name; `links`,
   * only with a check-in link an officer issued them, one per person.
   */
  joining: Joining;
}

export type VoterEligibility = "credentialed" | "anyone";
export type Joining = "open" | "links";

export const DEFAULT_CONFIG: MeetingConfig = {
  speakerLimitMs: 2 * 60_000,
  progressiveTiers: ["first_on_item", "fewer_on_item", "fewer_in_meeting"],
  selfPriorityEnabled: false,
  elmoThreshold: null,
  voterEligibility: "credentialed",
  rooms: ["Main room"],
  joining: "open",
};

export interface Timer {
  id: Id;
  label: string;
  /** Countdown length; `null` makes it a stopwatch. */
  durationMs: number | null;
  clock: Stopwatch;
  /** Optional agenda item it belongs to (a presentation, a breakout). */
  itemId: Id | null;
}

export type VoteChoice = "yes" | "no" | "abstain";
export const VOTE_CHOICES: readonly VoteChoice[] = ["yes", "no", "abstain"];

/**
 * What it takes to pass, always counted against votes cast: abstentions are
 * recorded but count neither way, as in Robert's Rules.
 */
export type Threshold = "majority" | "two_thirds" | "unanimous";

export const THRESHOLD_LABELS: Record<Threshold, string> = {
  majority: "Majority",
  two_thirds: "Two-thirds",
  unanimous: "Unanimous",
};

/**
 * Who can see how each person voted. `roll_call`: everyone, including the
 * display, once the vote closes. `counted`: officers only. `secret`: nobody;
 * the log records only that someone voted, and each choice is stored apart,
 * with no voter or time (see `SecretBallot`). Named ballots can be changed
 * until the vote closes; secret ones can't, since nothing links them back.
 */
export type BallotMode = "roll_call" | "counted" | "secret";

export const BALLOT_MODE_LABELS: Record<BallotMode, string> = {
  roll_call: "Roll call",
  counted: "Counted",
  secret: "Secret",
};

export interface Tally {
  yes: number;
  no: number;
  abstain: number;
}

/** One room's part of a result. */
export interface RoomResult {
  room: string;
  /** Eligible voters in the room when the vote opened, by any method. */
  voters: number;
  handVoters: number;
  /** The room's current hand count, added to the total. */
  hand: Tally | null;
  /** The room's current check count, shown for comparison only. */
  check: Tally | null;
}

export interface VoteResult {
  /** Ballots cast in the app, named and secret. */
  app: Tally;
  /** Every room's current hand count, summed; `null` if none was entered. */
  hand: Tally | null;
  rooms: RoomResult[];
  total: Tally;
  passed: boolean;
  /** Eligible voters when the vote opened. */
  eligible: number;
}

/**
 * `tally`: a count of the room's hand voters, added to the result. `check`: a
 * count of everyone in the room (a show of hands to compare with the app),
 * shown beside the result but never added to it.
 */
export type HandCountKind = "tally" | "check";

/**
 * A count entered by a teller. Never edited: a recount is a new entry that
 * supersedes the room's current one, and says why.
 */
export interface HandCount {
  id: Id;
  room: string;
  kind: HandCountKind;
  tally: Tally;
  supersedes: Id | null;
  note: string;
  enteredBy: string;
  at: Millis;
  /** Entered after the vote closed: a correction, which revised the result. */
  afterClose: boolean;
}

/** A correction to a closed vote's result, kept beside the one announced. */
export interface ResultRevision {
  result: VoteResult;
  at: Millis;
  by: string;
  /** The hand count that caused it. */
  entryId: Id;
}

/** Who could vote when a vote opened, and how. */
export interface VoterSnapshot {
  method: VotingMethod;
  room: string | null;
}

export type VoteStatus = "open" | "closed" | "cancelled";

export interface Ballot {
  choice: VoteChoice;
  at: Millis;
  /** Set when an officer entered it for someone without a device. */
  enteredBy: string | null;
}

export interface Vote {
  id: Id;
  itemId: Id | null;
  /** Exactly what is being voted on, shown verbatim everywhere. */
  question: string;
  threshold: Threshold;
  mode: BallotMode;
  status: VoteStatus;
  openedAt: Millis;
  closedAt: Millis | null;
  /** Frozen when the vote opens: participant id → how they vote on this one. */
  voters: Record<Id, VoterSnapshot>;
  /** The meeting's rooms when the vote opened. */
  rooms: string[];
  /** Named votes: participant id → their current ballot, changeable until close. */
  ballots: Record<Id, Ballot>;
  /** Secret votes: who has voted, and when. Their choices are in `secretTally`. */
  secretCast: Record<Id, Millis>;
  /** Secret ballots, counted, with nothing linking them to voters. */
  secretTally: Tally;
  /** Every hand count entered, in order, superseded ones included. */
  handCounts: HandCount[];
  /**
   * The current result: the one announced at close, frozen into `vote.closed`
   * so replay never changes it, or the latest correction since.
   */
  result: VoteResult | null;
  /** The result as announced when the vote closed. */
  announced: VoteResult | null;
  /** Corrections after close, oldest first. */
  revisions: ResultRevision[];
}

/** `slides` shows the running presentation full-screen (set by presentation.start). */
export type DisplayLayout =
  | "standard"
  | "stack"
  | "agenda"
  | "message"
  | "slides";

export interface DisplayState {
  layout: DisplayLayout;
  /** Shown full-screen by the `message` layout, and as a banner otherwise. */
  message: string;
  showJoinCode: boolean;
  /**
   * The vote the display is showing. Set when a vote opens, and kept after it
   * closes so the room sees the result until an officer clears it.
   */
  voteId: Id | null;
  /** The deck being presented and where it is, or `null`. */
  presentation: Presentation | null;
}

export type MeetingPhase = "not_started" | "in_session" | "recess" | "ended";

export interface MeetingState {
  id: Id;
  title: string;
  createdAt: Millis;
  /**
   * Which practice run this is, from 1, or `null` for the real meeting. A chair
   * resets practice to run again from the setup, then makes it real for good.
   */
  practiceRun: number | null;
  phase: MeetingPhase;
  startedAt: Millis | null;
  endedAt: Millis | null;
  /** Time in session, excluding recesses. */
  clock: Stopwatch;
  config: MeetingConfig;
  /** Agenda item ids in order. */
  agendaOrder: Id[];
  agenda: Record<Id, AgendaItem>;
  currentItemId: Id | null;
  participants: Record<Id, Participant>;
  /** Every stack entry ever made, in creation order. */
  stack: Record<Id, StackEntry>;
  timers: Record<Id, Timer>;
  /** Per agenda item: participant id → when they raised ELMO. */
  elmo: Record<Id, Record<Id, Millis>>;
  /** Every vote ever opened, in order. */
  voteOrder: Id[];
  votes: Record<Id, Vote>;
  /** Slide decks, by id, and their upload order. */
  decks: Record<Id, DeckInfo>;
  deckOrder: Id[];
  /** Robert's Rules motions: what's pending and what was decided. */
  motions: MotionBook;
  display: DisplayState;
}

/** Who caused an event. Officers are identified by their paired device. */
export type Actor =
  | { kind: "officer"; deviceId: Id; name: string; role: OfficerRole }
  | { kind: "member"; participantId: Id }
  | { kind: "system" };

/**
 * `chair` can do everything, including configuration. `facilitator` runs the
 * floor: agenda progression, stack, timers, ELMO and the display.
 */
export type OfficerRole = "chair" | "facilitator";
