import * as v from "valibot";
import { DECISION_METHODS, MOTION_KINDS } from "./motions.ts";
import { INTERRUPT_KINDS } from "./types.ts";

/**
 * What clients ask for. A command is a request, not a fact: `decide` checks it
 * against the state and the actor's role, then turns it into events.
 *
 * Commands arrive from untrusted clients, so each is defined as a runtime
 * schema and the TypeScript type is derived from it. They can't drift apart.
 */

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));
const name = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80));
/** A duration up to 24 hours, or `null` for untimed. */
const duration = v.nullable(
  v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(86_400_000)),
);
const index = v.pipe(v.number(), v.integer(), v.minValue(0));

const agendaKind = v.picklist([
  "business",
  "discussion",
  "presentation",
  "report",
  "breakout",
  "break",
  "other",
]);
const entryKind = v.picklist(["speak", ...INTERRUPT_KINDS]);
const stance = v.nullable(v.picklist(["for", "against"]));
const location = v.picklist(["room", "remote"]);
const count = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(100_000),
);
const tally = v.strictObject({ yes: count, no: count, abstain: count });
const room = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40));
const tier = v.picklist([
  "first_on_item",
  "fewer_on_item",
  "fewer_in_meeting",
  "self_priority",
]);

const deckSlide = v.strictObject({
  name: text(200),
  steps: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(1000)),
  hidden: v.boolean(),
  triggers: v.pipe(
    v.array(v.strictObject({ shape: id, name: text(200) })),
    v.maxLength(100),
  ),
});

const cmd = <T extends string, E extends v.ObjectEntries>(
  type: T,
  entries: E,
) => v.strictObject({ type: v.literal(type), ...entries });

export const CommandSchema = v.variant("type", [
  cmd("meeting.rename", { title: name }),
  cmd("meeting.configure", {
    config: v.strictObject({
      speakerLimitMs: v.optional(duration),
      progressiveTiers: v.optional(
        v.pipe(
          v.array(tier),
          v.maxLength(4),
          v.check(
            (ts) => new Set(ts).size === ts.length,
            "Tiers must be unique",
          ),
        ),
      ),
      selfPriorityEnabled: v.optional(v.boolean()),
      elmoThreshold: v.optional(
        v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
      ),
      voterEligibility: v.optional(v.picklist(["credentialed", "anyone"])),
      joining: v.optional(v.picklist(["open", "links"])),
      rooms: v.optional(
        v.pipe(
          v.array(room),
          v.minLength(1),
          v.maxLength(10),
          v.check(
            (rs) => new Set(rs).size === rs.length,
            "Room names must be unique",
          ),
        ),
      ),
    }),
  }),
  cmd("meeting.start", {}),
  cmd("meeting.recess", {}),
  cmd("meeting.resume", {}),
  cmd("meeting.end", {}),
  /** Ends a practice run: the next one (`real: false`), or the real meeting. */
  cmd("meeting.restart", { real: v.boolean() }),

  cmd("agenda.add", {
    title: name,
    kind: v.optional(agendaKind),
    notes: v.optional(text(4000)),
    plannedMs: v.optional(duration),
    speakerLimitMs: v.optional(duration),
    /** Insert position; defaults to the end. */
    index: v.optional(index),
  }),
  cmd("agenda.update", {
    id,
    changes: v.strictObject({
      title: v.optional(name),
      kind: v.optional(agendaKind),
      notes: v.optional(text(4000)),
      plannedMs: v.optional(duration),
      speakerLimitMs: v.optional(duration),
      debateMode: v.optional(v.boolean()),
    }),
  }),
  cmd("agenda.remove", { id }),
  cmd("agenda.move", { id, index }),
  cmd("agenda.activate", { id }),
  cmd("agenda.complete", { id }),
  cmd("agenda.reopen", { id }),
  cmd("stack.open", { itemId: id }),
  cmd("stack.close", { itemId: id }),

  /** An officer adding someone who isn't on a device: a raised hand, a phone caller. */
  cmd("participant.add", {
    name,
    pronouns: v.optional(text(40)),
    location,
  }),
  cmd("participant.update", {
    id,
    changes: v.strictObject({
      name: v.optional(name),
      pronouns: v.optional(text(40)),
      location: v.optional(location),
    }),
  }),
  cmd("participant.remove", { id }),
  /** The credentials desk: may this person vote? */
  cmd("participant.credential", { id, voting: v.boolean() }),
  /** The credentials desk: votes in the app or by hand, and in which room. */
  cmd("participant.set_voting", {
    id,
    method: v.picklist(["device", "hand"]),
    room: v.nullable(room),
  }),

  cmd("stack.request", {
    /** Defaults to the current agenda item. */
    itemId: v.optional(id),
    kind: entryKind,
    stance: v.optional(stance),
    /** Members may only request for themselves; officers for anyone. */
    participantId: v.optional(id),
    /**
     * Officers only: someone not yet in the meeting (a raised hand, a phone
     * caller). Adds them and queues them in one step.
     */
    newParticipant: v.optional(
      v.strictObject({ name, pronouns: v.optional(text(40)), location }),
    ),
    /** Honoured only when enabled, and never recorded. See `Ephemeral`. */
    selfPriority: v.optional(v.boolean()),
  }),
  cmd("stack.withdraw", { entryId: id }),
  cmd("stack.remove", { entryId: id }),
  cmd("stack.move", {
    entryId: id,
    to: v.nullable(v.picklist(["next", "back"])),
  }),
  cmd("stack.requeue", { entryId: id }),

  /** Give the floor to `entryId`, or to the head of the order if omitted. */
  cmd("floor.give", { itemId: v.optional(id), entryId: v.optional(id) }),
  cmd("floor.end", { itemId: v.optional(id) }),
  cmd("floor.pause", { itemId: v.optional(id) }),
  cmd("floor.resume", { itemId: v.optional(id) }),

  cmd("elmo.raise", { itemId: v.optional(id) }),
  cmd("elmo.lower", { itemId: v.optional(id) }),
  cmd("elmo.clear", { itemId: v.optional(id) }),

  cmd("timer.create", {
    label: name,
    durationMs: duration,
    itemId: v.optional(v.nullable(id)),
    start: v.optional(v.boolean()),
  }),
  cmd("timer.start", { id }),
  cmd("timer.pause", { id }),
  cmd("timer.reset", { id }),
  cmd("timer.delete", { id }),

  cmd("vote.open", {
    /** Exactly what's being voted on: the motion as moved, verbatim. */
    question: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)),
    threshold: v.optional(v.picklist(["majority", "two_thirds", "unanimous"])),
    mode: v.optional(v.picklist(["roll_call", "counted", "secret"])),
    /** Defaults to the current agenda item, if there is one. */
    itemId: v.optional(v.nullable(id)),
  }),
  /** Members vote for themselves; officers may enter a ballot for anyone. */
  cmd("vote.cast", {
    voteId: id,
    choice: v.picklist(["yes", "no", "abstain"]),
    participantId: v.optional(id),
  }),
  /**
   * A teller's count from one room. A recount names the entry it supersedes
   * (the room's current one) and says why in `note`.
   */
  cmd("vote.hand_enter", {
    voteId: id,
    room,
    kind: v.picklist(["tally", "check"]),
    tally,
    supersedes: v.nullable(id),
    note: text(500),
  }),
  cmd("vote.close", { voteId: id }),
  cmd("vote.cancel", { voteId: id }),

  /** Recorded by the host once a deck's files are stored (see the upload route). */
  cmd("deck.add", {
    deckId: id,
    title: name,
    fileName: text(255),
    itemId: v.nullable(id),
    slides: v.pipe(v.array(deckSlide), v.minLength(1), v.maxLength(1000)),
  }),
  cmd("deck.update", {
    deckId: id,
    title: v.optional(name),
    itemId: v.optional(v.nullable(id)),
    presenterId: v.optional(v.nullable(id)),
  }),
  cmd("deck.remove", { deckId: id }),
  cmd("presentation.start", { deckId: id, slide: v.optional(index) }),
  /** One click: the next or previous build step or slide. */
  cmd("presentation.step", { direction: v.picklist(["next", "prev"]) }),
  cmd("presentation.goto", { slide: index, step: index }),
  /** Click a trigger shape on the current slide. */
  cmd("presentation.trigger", { shape: id }),
  cmd("presentation.stop", {}),

  /**
   * Robert's Rules motions, as recorded by whoever keeps the meeting's record
   * (by hand, or confirming what the tracker heard). See `motions.ts`.
   */
  cmd("motion.make", {
    kind: v.picklist(MOTION_KINDS),
    /** The words as moved; required for a main motion or an amendment. */
    text: v.optional(text(4000)),
    /** An amendment only: what it amends would then read. */
    newText: v.optional(text(4000)),
    /** Who moved it, as said in the meeting. */
    mover: v.optional(text(80)),
  }),
  cmd("motion.second", { motionId: id }),
  cmd("motion.drop", {
    motionId: id,
    outcome: v.picklist(["not_seconded", "withdrawn", "ruled_out"]),
    note: v.optional(text(500)),
  }),
  cmd("motion.put", { motionId: id }),
  cmd("motion.decide", {
    motionId: id,
    outcome: v.picklist(["adopted", "lost"]),
    /** Defaults to a voice vote, or the chair's ruling where there's no vote. */
    method: v.optional(v.picklist(DECISION_METHODS)),
    /** A closed vote in this app that decided it. */
    voteId: v.optional(id),
  }),
  cmd("motion.edit", {
    motionId: id,
    text: v.optional(text(4000)),
    newText: v.optional(text(4000)),
  }),
  /** Takes back the latest motion step; `step` is its number, to catch races. */
  cmd("motion.undo", { step: index }),

  cmd("display.set", {
    changes: v.strictObject({
      layout: v.optional(
        v.picklist(["standard", "stack", "agenda", "message"]),
      ),
      message: v.optional(text(500)),
      showJoinCode: v.optional(v.boolean()),
      /** Show a vote (or its result) on the display, or `null` to clear it. */
      voteId: v.optional(v.nullable(id)),
    }),
  }),
]);

export type Command = v.InferOutput<typeof CommandSchema>;
export type CommandType = Command["type"];

export function parseCommand(
  input: unknown,
): { ok: true; command: Command } | { ok: false; error: string } {
  const result = v.safeParse(CommandSchema, input);
  if (result.success) return { ok: true, command: result.output };
  const issue = result.issues[0];
  const path = issue?.path?.map((p) => String(p.key)).join(".");
  return {
    ok: false,
    error: `Invalid command${path ? ` at ${path}` : ""}: ${issue?.message ?? "unknown"}`,
  };
}

/**
 * Who may issue each command. `member` commands may also be issued by
 * officers on someone's behalf; members are restricted to themselves.
 */
export const PERMISSIONS: Record<CommandType, "chair" | "officer" | "member"> =
  {
    "meeting.rename": "chair",
    "meeting.configure": "chair",
    "meeting.start": "chair",
    "meeting.end": "chair",
    "meeting.restart": "chair",
    "meeting.recess": "officer",
    "meeting.resume": "officer",
    "agenda.add": "chair",
    "agenda.update": "chair",
    "agenda.remove": "chair",
    "agenda.move": "chair",
    "agenda.activate": "officer",
    "agenda.complete": "officer",
    "agenda.reopen": "officer",
    "stack.open": "officer",
    "stack.close": "officer",
    "participant.add": "officer",
    "participant.update": "member",
    "participant.remove": "officer",
    "participant.credential": "officer",
    "participant.set_voting": "officer",
    "stack.request": "member",
    "stack.withdraw": "member",
    "stack.remove": "officer",
    "stack.move": "officer",
    "stack.requeue": "officer",
    "floor.give": "officer",
    "floor.end": "officer",
    "floor.pause": "officer",
    "floor.resume": "officer",
    "elmo.raise": "member",
    "elmo.lower": "member",
    "elmo.clear": "officer",
    "timer.create": "officer",
    "timer.start": "officer",
    "timer.pause": "officer",
    "timer.reset": "officer",
    "timer.delete": "officer",
    "vote.open": "officer",
    "vote.cast": "member",
    "vote.hand_enter": "officer",
    "vote.close": "officer",
    "vote.cancel": "officer",
    "display.set": "officer",
    "deck.add": "officer",
    "deck.update": "officer",
    "deck.remove": "officer",
    "presentation.start": "officer",
    // A deck's presenter may drive it from their phone; decide checks it.
    "presentation.step": "member",
    "presentation.goto": "member",
    "presentation.trigger": "member",
    "presentation.stop": "officer",
    "motion.make": "officer",
    "motion.second": "officer",
    "motion.drop": "officer",
    "motion.put": "officer",
    "motion.decide": "officer",
    "motion.edit": "officer",
    "motion.undo": "officer",
  };
