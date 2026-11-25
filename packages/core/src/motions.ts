// Robert's Rules motions: what's pending, in what order, and what each kind does when
// it's adopted. The rules for each kind are data (`MOTION_RULES`), and one function
// (`canMake`) says whether a motion is in order, used both by `decide` and by the steps
// offered to whoever records the meeting, so the buttons can't offer something the
// engine would refuse. The source is RONR (12th ed.), its order of precedence and its
// table of rules relating to motions; `../stack/docs/roberts-rules.md` charts the same
// rules for members.
//
// This records what happened in the meeting. It is the observed state the live meeting
// tracker shows (`plans/live-meeting-tracker.md`), recorded by hand or proposed by the
// tracker's interpreter; votes taken in the app stay the official record, and a motion
// can name the app vote that decided it.

import type { Command } from "./commands.ts";
import { refuse } from "./refusal.ts";
import {
  THRESHOLD_LABELS,
  type Id,
  type MeetingState,
  type Millis,
  type Threshold,
} from "./types.ts";

/** Lowest rank first: the order of precedence, then the bottom rung. */
export const MOTION_KINDS = [
  "main",
  "postpone_indefinitely",
  "amend",
  "commit",
  "postpone_definitely",
  "limit_debate",
  "previous_question",
  "lay_on_table",
  "orders_of_the_day",
  "question_of_privilege",
  "recess",
  "adjourn",
  "fix_time_to_adjourn",
] as const;
export type MotionKind = (typeof MOTION_KINDS)[number];

/** What happened to a motion in the end. */
export type MotionOutcome =
  | "adopted"
  | "lost"
  | "not_seconded"
  | "withdrawn"
  | "ruled_out"
  /** Carried off with the main motion, by the motion named in `disposedBy`. */
  | "postponed"
  | "referred"
  | "tabled"
  | "killed";

export const MOTION_OUTCOME_LABELS: Record<MotionOutcome, string> = {
  adopted: "Adopted",
  lost: "Lost",
  not_seconded: "No second",
  withdrawn: "Withdrawn",
  ruled_out: "Ruled out of order",
  postponed: "Postponed",
  referred: "Referred",
  tabled: "Laid on the table",
  killed: "Postponed indefinitely",
};

export interface MotionRule {
  label: string;
  class: "main" | "subsidiary" | "privileged";
  /** A motion is in order only above one of lower rank (amendments excepted). */
  rank: number;
  second: boolean;
  debatable: boolean;
  amendable: boolean;
  /** What it takes to adopt; `null` when the chair rules and there's no vote. */
  threshold: Threshold | null;
  /** Nothing, the immediately pending question, or the main motion. */
  appliesTo: "none" | "pending" | "main";
  /** It isn't anything without its own words (a main motion, an amendment). */
  needsText: boolean;
  /** Adopting it takes the main motion, and everything on it, off the floor. */
  carriesOff?: MotionOutcome;
}

/**
 * Robert's Rules defaults. A privileged motion made with nothing pending is
 * really a main motion (and so debatable); that's rare enough to leave out.
 */
export const MOTION_RULES: Record<MotionKind, MotionRule> = {
  main: {
    label: "Main motion",
    class: "main",
    rank: 1,
    second: true,
    debatable: true,
    amendable: true,
    threshold: "majority",
    appliesTo: "none",
    needsText: true,
  },
  postpone_indefinitely: {
    label: "Postpone indefinitely",
    class: "subsidiary",
    rank: 2,
    second: true,
    debatable: true,
    amendable: false,
    threshold: "majority",
    appliesTo: "main",
    needsText: false,
    carriesOff: "killed",
  },
  amend: {
    label: "Amend",
    class: "subsidiary",
    rank: 3,
    second: true,
    // Debatable when what it amends is: see `canMake`.
    debatable: true,
    amendable: true,
    threshold: "majority",
    appliesTo: "pending",
    needsText: true,
  },
  commit: {
    label: "Refer to a committee",
    class: "subsidiary",
    rank: 4,
    second: true,
    debatable: true,
    amendable: true,
    threshold: "majority",
    appliesTo: "main",
    needsText: false,
    carriesOff: "referred",
  },
  postpone_definitely: {
    label: "Postpone to a certain time",
    class: "subsidiary",
    rank: 5,
    second: true,
    debatable: true,
    amendable: true,
    threshold: "majority",
    appliesTo: "main",
    needsText: false,
    carriesOff: "postponed",
  },
  limit_debate: {
    label: "Limit or extend debate",
    class: "subsidiary",
    rank: 6,
    second: true,
    debatable: false,
    amendable: true,
    threshold: "two_thirds",
    appliesTo: "pending",
    needsText: false,
  },
  previous_question: {
    label: "Previous question (end debate)",
    class: "subsidiary",
    rank: 7,
    second: true,
    debatable: false,
    amendable: false,
    threshold: "two_thirds",
    appliesTo: "pending",
    needsText: false,
  },
  lay_on_table: {
    label: "Lay on the table",
    class: "subsidiary",
    rank: 8,
    second: true,
    debatable: false,
    amendable: false,
    threshold: "majority",
    appliesTo: "main",
    needsText: false,
    carriesOff: "tabled",
  },
  orders_of_the_day: {
    label: "Call for the orders of the day",
    class: "privileged",
    rank: 9,
    second: false,
    debatable: false,
    amendable: false,
    threshold: null,
    appliesTo: "none",
    needsText: false,
  },
  question_of_privilege: {
    label: "Question of privilege",
    class: "privileged",
    rank: 10,
    second: false,
    debatable: false,
    amendable: false,
    threshold: null,
    appliesTo: "none",
    needsText: false,
  },
  recess: {
    label: "Recess",
    class: "privileged",
    rank: 11,
    second: true,
    debatable: false,
    amendable: true,
    threshold: "majority",
    appliesTo: "none",
    needsText: false,
  },
  adjourn: {
    label: "Adjourn",
    class: "privileged",
    rank: 12,
    second: true,
    debatable: false,
    amendable: false,
    threshold: "majority",
    appliesTo: "none",
    needsText: false,
  },
  fix_time_to_adjourn: {
    label: "Fix the time to adjourn to",
    class: "privileged",
    rank: 13,
    second: true,
    debatable: false,
    amendable: true,
    threshold: "majority",
    appliesTo: "none",
    needsText: false,
  },
};

/** How a decision was reached. `app`: a vote taken in this app, named by id. */
export const DECISION_METHODS = [
  "voice",
  "rising",
  "hands",
  "ballot",
  "roll_call",
  "unanimous_consent",
  "app",
  "chair",
] as const;
export type DecisionMethod = (typeof DECISION_METHODS)[number];

export const DECISION_METHOD_LABELS: Record<DecisionMethod, string> = {
  voice: "Voice vote",
  rising: "Rising vote",
  hands: "Show of hands",
  ballot: "Paper ballot",
  roll_call: "Roll call",
  unanimous_consent: "Unanimous consent",
  app: "Vote in the app",
  chair: "Chair's ruling",
};

/**
 * `awaiting_second`: made, not yet seconded. `pending`: on the floor, under
 * debate if it's debatable. `voting`: the chair has put the question.
 */
export type MotionStatus = "awaiting_second" | "pending" | "voting" | "done";

export interface Motion {
  id: Id;
  kind: MotionKind;
  /** The words as moved (or as amended since). Empty for most procedural motions. */
  text: string;
  /** An amendment's resulting wording for what it amends, if known. */
  newText: string | null;
  /** Who moved it, as said in the meeting. */
  mover: string | null;
  itemId: Id | null;
  /** The motion it applies to (an amendment's target, the main motion). */
  appliesTo: Id | null;
  /** Frozen when made, like a vote's. */
  threshold: Threshold | null;
  debatable: boolean;
  status: MotionStatus;
  /** Set by an adopted previous question: straight to the vote. */
  debateClosed: boolean;
  outcome: MotionOutcome | null;
  method: DecisionMethod | null;
  voteId: Id | null;
  /** The motion that carried this one off with it, or the one dropped beneath it. */
  disposedBy: Id | null;
  /** Why it was ruled out of order, and the like. */
  note: string;
  madeAt: Millis;
  endedAt: Millis | null;
}

interface MotionSnapshot {
  byId: Record<Id, Motion>;
  /** Every motion, in the order made. */
  order: Id[];
  /** On the floor, the main motion first and the immediately pending question last. */
  pending: Id[];
}

/** One recorded step, with the motions as they were before it, for take-back. */
export interface MotionStep {
  type: Exclude<MotionEventBody["type"], "motion.undone">;
  motionId: Id;
  at: Millis;
  before: MotionSnapshot;
}

export interface MotionBook extends MotionSnapshot {
  /** Steps that can still be taken back, oldest first. */
  steps: MotionStep[];
}

export const emptyMotionBook = (): MotionBook => ({
  byId: {},
  order: [],
  pending: [],
  steps: [],
});

export type MotionEffect =
  /** An adopted amendment's wording, applied to what it amended. */
  | { type: "reworded"; motionId: Id; text: string; newText: string | null }
  /** An adopted previous question: no more debate, vote now. */
  | { type: "debate_closed"; motionId: Id }
  | { type: "carried_off"; motionIds: Id[]; outcome: MotionOutcome };

export type MotionEventBody =
  | {
      type: "motion.made";
      motion: Pick<
        Motion,
        | "id"
        | "kind"
        | "text"
        | "newText"
        | "mover"
        | "itemId"
        | "appliesTo"
        | "threshold"
        | "debatable"
      > & { status: "awaiting_second" | "pending" };
    }
  | { type: "motion.seconded"; motionId: Id }
  | {
      type: "motion.dropped";
      motionId: Id;
      outcome: "not_seconded" | "withdrawn" | "ruled_out";
      note: string;
    }
  | { type: "motion.put"; motionId: Id }
  /** Carries its effects, so replay never depends on how the rules read later. */
  | {
      type: "motion.decided";
      motionId: Id;
      outcome: "adopted" | "lost";
      method: DecisionMethod;
      voteId: Id | null;
      effects: MotionEffect[];
    }
  | {
      type: "motion.edited";
      motionId: Id;
      text?: string;
      newText?: string | null;
    }
  /** Takes back step number `step` (1-based), the latest. */
  | { type: "motion.undone"; step: number };

type MotionCommand = Extract<Command, { type: `motion.${string}` }>;

export const motionLabel = (m: Pick<Motion, "kind">) =>
  MOTION_RULES[m.kind].label;

/** The immediately pending question, if any. */
export function topMotion(s: MeetingState): Motion | null {
  const id = s.motions.pending.at(-1);
  return (id && s.motions.byId[id]) || null;
}

const isSecondaryAmendment = (book: MotionBook, m: Motion) =>
  m.kind === "amend" &&
  m.appliesTo !== null &&
  book.byId[m.appliesTo]?.kind === "amend";

export type MakeCheck =
  | { ok: true; appliesTo: Id | null; debatable: boolean }
  | { ok: false; error: string };

/** Whether a motion of this kind is in order right now, and what it would apply to. */
export function canMake(s: MeetingState, kind: MotionKind): MakeCheck {
  const no = (error: string): MakeCheck => ({ ok: false, error });
  const yes = (appliesTo: Id | null, debatable: boolean): MakeCheck => ({
    ok: true,
    appliesTo,
    debatable,
  });
  const rule = MOTION_RULES[kind];
  const book = s.motions;
  if (s.phase !== "in_session") {
    return no("Motions are made while the meeting is in session.");
  }
  const top = topMotion(s);
  if (!top) {
    if (rule.appliesTo !== "none") {
      return no(`There's no motion pending for "${rule.label}" to apply to.`);
    }
    return yes(null, rule.debatable);
  }
  if (top.status === "awaiting_second") {
    return no(`Second or drop "${motionLabel(top)}" first.`);
  }
  if (top.status === "voting") return no("A vote is under way.");
  if (kind === "main") {
    return no("Only one main motion at a time: finish the pending one first.");
  }
  if (kind === "amend") {
    if (isSecondaryAmendment(book, top)) {
      return no("An amendment to an amendment can't be amended.");
    }
    if (!MOTION_RULES[top.kind].amendable) {
      return no(`"${motionLabel(top)}" can't be amended.`);
    }
    return yes(top.id, top.debatable);
  }
  if (rule.rank <= MOTION_RULES[top.kind].rank) {
    return no(
      `"${rule.label}" doesn't outrank "${motionLabel(top)}", which is pending.`,
    );
  }
  if (rule.appliesTo === "main") {
    const main = book.byId[book.pending[0]!];
    if (main?.kind !== "main") {
      return no(`There's no main motion for "${rule.label}" to apply to.`);
    }
    return yes(main.id, rule.debatable);
  }
  if (rule.appliesTo === "pending") {
    if (!top.debatable) return no(`"${motionLabel(top)}" isn't debatable.`);
    return yes(top.id, rule.debatable);
  }
  return yes(null, rule.debatable);
}

/** The motion commands' events. Throws a `Refusal` when one isn't in order. */
export function decideMotion(
  s: MeetingState,
  c: MotionCommand,
  newId: () => Id,
) {
  const book = s.motions;
  const find = (id: Id) =>
    book.byId[id] ?? refuse("That motion doesn't exist.");
  const active = (id: Id) => {
    const m = find(id);
    if (m.status === "done") refuse("That motion has already been dealt with.");
    return m;
  };
  /** Only the immediately pending question can be seconded, put or decided. */
  const onTop = (id: Id) => {
    const m = active(id);
    if (topMotion(s)?.id !== m.id) {
      refuse(`"${motionLabel(m)}" isn't the immediately pending question.`);
    }
    return m;
  };
  const wording = (kind: MotionKind) =>
    kind === "amend" ? "the amendment's wording" : "the motion's wording";

  switch (c.type) {
    case "motion.make": {
      const rule = MOTION_RULES[c.kind];
      const text = c.text ?? "";
      if (rule.needsText && !text) refuse(`Give ${wording(c.kind)}.`);
      if (c.newText && c.kind !== "amend") {
        refuse("Only an amendment has resulting wording.");
      }
      const check = canMake(s, c.kind);
      if (!check.ok) return refuse(check.error);
      return [
        {
          type: "motion.made",
          motion: {
            id: newId(),
            kind: c.kind,
            text,
            newText: c.newText || null,
            mover: c.mover || null,
            itemId: s.currentItemId,
            appliesTo: check.appliesTo,
            threshold: rule.threshold,
            debatable: check.debatable,
            status: rule.second ? "awaiting_second" : "pending",
          },
        },
      ] satisfies MotionEventBody[];
    }
    case "motion.second": {
      const m = onTop(c.motionId);
      if (m.status !== "awaiting_second")
        refuse("That motion is already on the floor.");
      return [
        { type: "motion.seconded", motionId: m.id },
      ] satisfies MotionEventBody[];
    }
    case "motion.drop": {
      const m = active(c.motionId);
      if (topMotion(s)?.status === "voting") {
        refuse("The vote has started; record its result instead.");
      }
      if (c.outcome === "not_seconded" && m.status !== "awaiting_second") {
        refuse("That motion was seconded.");
      }
      if (c.outcome === "ruled_out" && topMotion(s)?.id !== m.id) {
        refuse(
          "Only the immediately pending question can be ruled out of order.",
        );
      }
      return [
        {
          type: "motion.dropped",
          motionId: m.id,
          outcome: c.outcome,
          note: c.note ?? "",
        },
      ] satisfies MotionEventBody[];
    }
    case "motion.put": {
      const m = onTop(c.motionId);
      if (m.status === "awaiting_second")
        refuse("That motion needs a second first.");
      if (m.status === "voting") refuse("It's already being voted on.");
      if (m.threshold === null)
        refuse("The chair rules on this; there's no vote.");
      return [
        { type: "motion.put", motionId: m.id },
      ] satisfies MotionEventBody[];
    }
    case "motion.decide": {
      const m = onTop(c.motionId);
      if (m.status === "awaiting_second")
        refuse("That motion needs a second first.");
      const method: DecisionMethod =
        c.method ??
        (c.voteId ? "app" : m.threshold === null ? "chair" : "voice");
      if (m.threshold === null && method !== "chair") {
        refuse("The chair rules on this; there's no vote.");
      }
      if (m.threshold !== null && method === "chair") {
        refuse(
          `This needs a vote (${THRESHOLD_LABELS[m.threshold].toLowerCase()}).`,
        );
      }
      if (method === "unanimous_consent" && c.outcome !== "adopted") {
        refuse("Unanimous consent only adopts; an objection means a vote.");
      }
      if (c.voteId) {
        if (method !== "app")
          refuse("A vote taken in the app is recorded as one.");
        const v = s.votes[c.voteId] ?? refuse("That vote doesn't exist.");
        if (v.status === "open") refuse("That vote is still open.");
        if (v.status === "cancelled" || !v.result)
          refuse("That vote was cancelled.");
        if (v.threshold !== m.threshold) {
          refuse(
            `That vote was counted at ${THRESHOLD_LABELS[v.threshold].toLowerCase()}; this needs ${THRESHOLD_LABELS[m.threshold!].toLowerCase()}.`,
          );
        }
        if (v.result!.passed !== (c.outcome === "adopted")) {
          refuse(v.result!.passed ? "That vote passed." : "That vote failed.");
        }
      } else if (method === "app") {
        refuse("Choose the app vote that decided it.");
      }
      return [
        {
          type: "motion.decided",
          motionId: m.id,
          outcome: c.outcome,
          method,
          voteId: c.voteId ?? null,
          effects: c.outcome === "adopted" ? effectsOf(book, m) : [],
        },
      ] satisfies MotionEventBody[];
    }
    case "motion.edit": {
      const m = active(c.motionId);
      if (c.text === undefined && c.newText === undefined)
        refuse("Nothing to change.");
      if (c.text !== undefined && !c.text && MOTION_RULES[m.kind].needsText) {
        refuse(`Give ${wording(m.kind)}.`);
      }
      if (c.newText !== undefined && m.kind !== "amend") {
        refuse("Only an amendment has resulting wording.");
      }
      return [
        {
          type: "motion.edited",
          motionId: m.id,
          ...(c.text !== undefined && { text: c.text }),
          ...(c.newText !== undefined && { newText: c.newText || null }),
        },
      ] satisfies MotionEventBody[];
    }
    case "motion.undo": {
      const steps = book.steps.length;
      if (steps === 0) refuse("There's nothing to take back.");
      if (c.step !== steps) {
        refuse("The motions changed since you looked; check again.");
      }
      return [
        { type: "motion.undone", step: steps },
      ] satisfies MotionEventBody[];
    }
  }
}

/** What adopting a motion does beyond taking it off the floor. */
function effectsOf(book: MotionBook, m: Motion): MotionEffect[] {
  const target = m.appliesTo ? book.byId[m.appliesTo] : undefined;
  if (m.kind === "amend") {
    if (!target || m.newText === null) return [];
    return [
      {
        type: "reworded",
        motionId: target.id,
        text: m.newText,
        // Rewording an amendment leaves its own resulting wording unknown.
        newText: target.kind === "amend" ? null : target.newText,
      },
    ];
  }
  if (m.kind === "previous_question" && target) {
    return [{ type: "debate_closed", motionId: target.id }];
  }
  const carriesOff = MOTION_RULES[m.kind].carriesOff;
  if (carriesOff) {
    return [
      {
        type: "carried_off",
        motionIds: book.pending.filter((id) => id !== m.id),
        outcome: carriesOff,
      },
    ];
  }
  return [];
}

/** Applies a motion event, recording the step so it can be taken back. */
export function reduceMotions(
  book: MotionBook,
  e: MotionEventBody & { at: Millis },
): MotionBook {
  if (e.type === "motion.undone") {
    const last = book.steps.at(-1);
    if (!last || e.step !== book.steps.length) return book;
    return { ...last.before, steps: book.steps.slice(0, -1) };
  }
  const next = applyMotionEvent(book, e);
  if (next === book) return book;
  const { byId, order, pending } = book;
  return {
    ...next,
    steps: [
      ...book.steps,
      {
        type: e.type,
        motionId: e.type === "motion.made" ? e.motion.id : e.motionId,
        at: e.at,
        before: { byId, order, pending },
      },
    ],
  };
}

function applyMotionEvent(
  book: MotionBook,
  e: Exclude<MotionEventBody, { type: "motion.undone" }> & { at: Millis },
): MotionBook {
  const patch = (
    b: MotionBook,
    id: Id,
    changes: Partial<Motion>,
  ): MotionBook => {
    const m = b.byId[id];
    return m ? { ...b, byId: { ...b.byId, [id]: { ...m, ...changes } } } : b;
  };
  const end = (
    b: MotionBook,
    ids: Id[],
    changes: Partial<Motion>,
  ): MotionBook => {
    let next = b;
    for (const id of ids) {
      next = patch(next, id, { status: "done", endedAt: e.at, ...changes });
    }
    const gone = new Set(ids);
    return { ...next, pending: next.pending.filter((id) => !gone.has(id)) };
  };

  switch (e.type) {
    case "motion.made":
      if (book.byId[e.motion.id]) return book;
      return {
        ...book,
        byId: {
          ...book.byId,
          [e.motion.id]: {
            ...e.motion,
            debateClosed: false,
            outcome: null,
            method: null,
            voteId: null,
            disposedBy: null,
            note: "",
            madeAt: e.at,
            endedAt: null,
          },
        },
        order: [...book.order, e.motion.id],
        pending: [...book.pending, e.motion.id],
      };
    case "motion.seconded":
      return book.byId[e.motionId]?.status === "awaiting_second"
        ? patch(book, e.motionId, { status: "pending" })
        : book;
    case "motion.dropped": {
      const at = book.pending.indexOf(e.motionId);
      if (at < 0) return book;
      const above = book.pending.slice(at + 1);
      const next = end(book, above, {
        outcome: e.outcome,
        disposedBy: e.motionId,
      });
      return end(next, [e.motionId], { outcome: e.outcome, note: e.note });
    }
    case "motion.put":
      return book.byId[e.motionId]?.status === "pending"
        ? patch(book, e.motionId, { status: "voting" })
        : book;
    case "motion.decided": {
      if (!book.pending.includes(e.motionId)) return book;
      let next = end(book, [e.motionId], {
        outcome: e.outcome,
        method: e.method,
        voteId: e.voteId,
      });
      for (const effect of e.effects) {
        switch (effect.type) {
          case "reworded":
            next = patch(next, effect.motionId, {
              text: effect.text,
              newText: effect.newText,
            });
            break;
          case "debate_closed":
            next = patch(next, effect.motionId, {
              debateClosed: true,
              status: "voting",
            });
            break;
          case "carried_off":
            next = end(next, effect.motionIds, {
              outcome: effect.outcome,
              disposedBy: e.motionId,
            });
            break;
        }
      }
      return next;
    }
    case "motion.edited":
      return patch(book, e.motionId, {
        ...(e.text !== undefined && { text: e.text }),
        ...(e.newText !== undefined && { newText: e.newText }),
      });
  }
}

/** A step someone recording the meeting can take now. */
export type MotionOption =
  /** Make a motion of this kind; `needsText` asks for its words. */
  | { kind: "make"; motion: MotionKind; label: string; needsText: boolean }
  /** A ready command: one tap. */
  | { kind: "step"; label: string; command: Command };

/**
 * Every step that's in order right now, for the recording screen. Each one is
 * accepted by `decide`, and every motion `canMake` allows is here (tested).
 */
export function motionOptions(s: MeetingState): MotionOption[] {
  if (s.phase === "ended") return [];
  const out: MotionOption[] = [];
  const step = (label: string, command: Command) =>
    out.push({ kind: "step", label, command });
  const top = topMotion(s);
  if (top) {
    const motionId = top.id;
    const decideAs = (outcome: "adopted" | "lost") =>
      ({ type: "motion.decide", motionId, outcome }) as const;
    if (top.status === "awaiting_second") {
      step("Seconded", { type: "motion.second", motionId });
      step("No second", {
        type: "motion.drop",
        motionId,
        outcome: "not_seconded",
      });
    } else if (top.threshold === null) {
      step("Chair grants", decideAs("adopted"));
      step("Chair denies", decideAs("lost"));
    } else {
      if (top.status === "pending") {
        step("Put to a vote", { type: "motion.put", motionId });
      }
      step("Adopted", decideAs("adopted"));
      step("Lost", decideAs("lost"));
    }
    if (top.status !== "voting") {
      step("Withdrawn", {
        type: "motion.drop",
        motionId,
        outcome: "withdrawn",
      });
      step("Ruled out of order", {
        type: "motion.drop",
        motionId,
        outcome: "ruled_out",
      });
    }
  }
  for (const kind of MOTION_KINDS) {
    if (!canMake(s, kind).ok) continue;
    const rule = MOTION_RULES[kind];
    out.push({
      kind: "make",
      motion: kind,
      label: rule.label,
      needsText: rule.needsText,
    });
  }
  const steps = s.motions.steps.length;
  if (steps > 0) step("Take back", { type: "motion.undo", step: steps });
  return out;
}

const STEP_VERBS: Record<MotionStep["type"], string> = {
  "motion.made": "Moved",
  "motion.seconded": "Seconded",
  "motion.dropped": "Dropped",
  "motion.put": "Put to a vote",
  "motion.decided": "Decided",
  "motion.edited": "Reworded",
};

/** "Seconded: Amend", for the take-back button and the log. */
export function stepLabel(book: MotionBook, step: MotionStep): string {
  const m = book.byId[step.motionId];
  const what = m ? motionLabel(m) : "a motion";
  if (
    m?.outcome &&
    (step.type === "motion.decided" || step.type === "motion.dropped")
  ) {
    return `${MOTION_OUTCOME_LABELS[m.outcome]}: ${what}`;
  }
  return `${STEP_VERBS[step.type]}: ${what}`;
}
