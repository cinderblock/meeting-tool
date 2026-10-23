/**
 * The meeting's state. Everything here is derived by folding the event log
 * through `reduce`, so nothing in this file may hold data that isn't in an
 * event. (The one deliberate exception, self-declared stack priority, lives
 * outside the state entirely: see `Ephemeral` in `stack.ts`.)
 */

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
}

export type VoterEligibility = "credentialed" | "anyone";

export const DEFAULT_CONFIG: MeetingConfig = {
  speakerLimitMs: 2 * 60_000,
  progressiveTiers: ["first_on_item", "fewer_on_item", "fewer_in_meeting"],
  selfPriorityEnabled: false,
  elmoThreshold: null,
  voterEligibility: "credentialed",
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
 * display, once the vote closes. `counted`: officers only. A true secret
 * ballot needs ballots stored apart from voters, and isn't built yet.
 */
export type BallotMode = "roll_call" | "counted";

export const BALLOT_MODE_LABELS: Record<BallotMode, string> = {
  roll_call: "Roll call",
  counted: "Counted",
};

export interface Tally {
  yes: number;
  no: number;
  abstain: number;
}

export interface VoteResult {
  /** Ballots cast in the app. */
  app: Tally;
  /** A hand or placard count entered by an officer, if any. */
  hand: Tally | null;
  total: Tally;
  passed: boolean;
  /** Eligible voters present when the vote closed. */
  eligible: number;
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
  /** Participant id → their current ballot. Changeable until the vote closes. */
  ballots: Record<Id, Ballot>;
  hand: Tally | null;
  /** Frozen when the vote closes, so the announced result never changes. */
  result: VoteResult | null;
}

export type DisplayLayout = "standard" | "stack" | "agenda" | "message";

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
}

export type MeetingPhase = "not_started" | "in_session" | "recess" | "ended";

export interface MeetingState {
  id: Id;
  title: string;
  createdAt: Millis;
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
