import {
  INTERRUPT_KINDS,
  type EntryKind,
  type Id,
  type MeetingState,
  type ProgressiveTier,
  type StackEntry,
  type Stance,
} from "./types.ts";

/**
 * Data the server holds in memory only and never writes to the log. Today
 * that's the set of stack entries whose requester declared priority. It shapes
 * the order but is never sent to any client: an observer can only see that
 * someone moved up, not why.
 */
export interface Ephemeral {
  selfPriority: ReadonlySet<Id>;
}

export const NO_EPHEMERAL: Ephemeral = { selfPriority: new Set() };

/**
 * Why an entry sits where it does, so the display can explain the order. The
 * order has to be legible to the room or nobody will trust it.
 */
export type QueueReason =
  | { kind: "interrupt"; entryKind: EntryKind }
  | { kind: "chair_next" }
  | { kind: "chair_back" }
  | { kind: "progressive"; firstOnItem: boolean; alternated: boolean };

export interface QueuedEntry {
  entry: StackEntry;
  reason: QueueReason;
  /** This participant's completed or current speeches on this item. */
  speechesOnItem: number;
  /** ...and across the whole meeting. */
  speechesInMeeting: number;
}

const interruptRank = (kind: EntryKind): number => {
  const i = (INTERRUPT_KINDS as readonly string[]).indexOf(kind);
  return i === -1 ? INTERRUPT_KINDS.length : i;
};

/** Ordinary speeches already given (or in progress), per participant. */
function speechCounts(state: MeetingState, itemId: Id) {
  const onItem = new Map<Id, number>();
  const inMeeting = new Map<Id, number>();
  for (const e of Object.values(state.stack)) {
    if (e.kind !== "speak") continue;
    if (e.status !== "done" && e.status !== "speaking") continue;
    inMeeting.set(e.participantId, (inMeeting.get(e.participantId) ?? 0) + 1);
    if (e.itemId === itemId) {
      onItem.set(e.participantId, (onItem.get(e.participantId) ?? 0) + 1);
    }
  }
  return { onItem, inMeeting };
}

/** The stance of the most recent ordinary speaker on this item who took one. */
function lastStance(state: MeetingState, itemId: Id): Stance | null {
  let latest: StackEntry | null = null;
  for (const e of Object.values(state.stack)) {
    if (e.itemId !== itemId || e.kind !== "speak" || !e.stance) continue;
    if (e.status !== "done" && e.status !== "speaking") continue;
    if (!latest || (e.startedAt ?? 0) > (latest.startedAt ?? 0)) latest = e;
  }
  return latest?.stance ?? null;
}

/**
 * The speaking order for an agenda item, computed from scratch every time.
 * The order is never stored, which keeps it explainable: anyone can work out
 * why the queue looks the way it does from the rules below.
 *
 * 1. Interrupts (point of order, then privilege, information, clarifying
 *    question), in request order.
 * 2. Speakers the chair explicitly moved to "next", in the order moved.
 * 3. Everyone else, by the meeting's progressive tiers, then request time.
 *    In debate mode, each pick prefers the opposite stance to the previous
 *    speaker's when someone with that stance is waiting.
 * 4. Speakers the chair explicitly moved to "back", in the order moved.
 */
export function speakingOrder(
  state: MeetingState,
  itemId: Id,
  ephemeral: Ephemeral = NO_EPHEMERAL,
): QueuedEntry[] {
  const item = state.agenda[itemId];
  if (!item) return [];
  const { onItem, inMeeting } = speechCounts(state, itemId);
  const wrap = (entry: StackEntry, reason: QueueReason): QueuedEntry => ({
    entry,
    reason,
    speechesOnItem: onItem.get(entry.participantId) ?? 0,
    speechesInMeeting: inMeeting.get(entry.participantId) ?? 0,
  });

  const queued = Object.values(state.stack).filter(
    (e) => e.itemId === itemId && e.status === "queued",
  );
  const byRequest = (a: StackEntry, b: StackEntry) =>
    a.requestedAt - b.requestedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byMove = (a: StackEntry, b: StackEntry) =>
    (a.chairMove?.at ?? 0) - (b.chairMove?.at ?? 0) || byRequest(a, b);

  const interrupts = queued
    .filter((e) => e.kind !== "speak")
    .sort(
      (a, b) =>
        interruptRank(a.kind) - interruptRank(b.kind) || byRequest(a, b),
    );
  const speakers = queued.filter((e) => e.kind === "speak");
  const next = speakers.filter((e) => e.chairMove?.to === "next").sort(byMove);
  const back = speakers.filter((e) => e.chairMove?.to === "back").sort(byMove);
  const rest = speakers.filter((e) => !e.chairMove);

  const tiers = state.config.progressiveTiers.filter(
    (t) => t !== "self_priority" || state.config.selfPriorityEnabled,
  );
  const tierKey = (e: StackEntry, tier: ProgressiveTier): number => {
    const spokenOnItem = onItem.get(e.participantId) ?? 0;
    switch (tier) {
      case "first_on_item":
        return spokenOnItem === 0 ? 0 : 1;
      case "fewer_on_item":
        return spokenOnItem;
      case "fewer_in_meeting":
        return inMeeting.get(e.participantId) ?? 0;
      case "self_priority":
        return ephemeral.selfPriority.has(e.id) ? 0 : 1;
    }
  };
  rest.sort((a, b) => {
    for (const tier of tiers) {
      const d = tierKey(a, tier) - tierKey(b, tier);
      if (d !== 0) return d;
    }
    return byRequest(a, b);
  });

  const progressive: QueuedEntry[] = [];
  const firstOnItem = (e: StackEntry) =>
    (onItem.get(e.participantId) ?? 0) === 0;
  if (item.debateMode) {
    let stance = lastStance(state, itemId);
    const pool = [...rest];
    while (pool.length > 0) {
      const want: Stance | null =
        stance === "for" ? "against" : stance === "against" ? "for" : null;
      let index = want ? pool.findIndex((e) => e.stance === want) : -1;
      const alternated = index > 0;
      if (index === -1) index = 0;
      const [picked] = pool.splice(index, 1);
      if (!picked) break;
      progressive.push(
        wrap(picked, {
          kind: "progressive",
          firstOnItem: firstOnItem(picked),
          alternated,
        }),
      );
      stance = picked.stance ?? stance;
    }
  } else {
    for (const e of rest) {
      progressive.push(
        wrap(e, {
          kind: "progressive",
          firstOnItem: firstOnItem(e),
          alternated: false,
        }),
      );
    }
  }

  return [
    ...interrupts.map((e) => wrap(e, { kind: "interrupt", entryKind: e.kind })),
    ...next.map((e) => wrap(e, { kind: "chair_next" })),
    ...progressive,
    ...back.map((e) => wrap(e, { kind: "chair_back" })),
  ];
}

/** Whoever holds the floor on an item, if anyone. */
export function currentSpeaker(
  state: MeetingState,
  itemId: Id,
): StackEntry | null {
  for (const e of Object.values(state.stack)) {
    if (e.itemId === itemId && e.status === "speaking") return e;
  }
  return null;
}
