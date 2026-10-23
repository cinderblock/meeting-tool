import { PERMISSIONS, type Command } from "./commands.ts";
import type { EventBody, MeetingEvent } from "./events.ts";
import { currentSpeaker, speakingOrder, type Ephemeral } from "./stack.ts";
import type { Actor, Id, MeetingState, Millis } from "./types.ts";
import { canVote, computeResult, openVote } from "./vote.ts";

export interface DecideContext {
  actor: Actor;
  now: Millis;
  newId: () => Id;
  ephemeral: Ephemeral;
}

export type Decision =
  | { ok: true; events: MeetingEvent[] }
  | { ok: false; error: string };

class Refusal extends Error {}
const refuse = (message: string): never => {
  throw new Refusal(message);
};

/**
 * Validates a command against the current state and the actor's authority,
 * and returns the events it produces. Pure: same inputs, same answer. All of
 * the meeting's rules live here; `reduce` only applies the results.
 */
export function decide(
  state: MeetingState,
  command: Command,
  ctx: DecideContext,
): Decision {
  try {
    authorize(command, ctx.actor);
    const bodies = decideBodies(state, command, ctx);
    return {
      ok: true,
      events: bodies.map((b) => ({ ...b, at: ctx.now, actor: ctx.actor })),
    };
  } catch (err) {
    if (err instanceof Refusal) return { ok: false, error: err.message };
    throw err;
  }
}

function authorize(command: Command, actor: Actor) {
  const needed = PERMISSIONS[command.type];
  if (actor.kind === "system") return;
  if (actor.kind === "officer") {
    if (needed === "chair" && actor.role !== "chair") {
      refuse("Only the chair can do that.");
    }
    return;
  }
  if (needed !== "member") refuse("Only officers can do that.");
}

function decideBodies(
  s: MeetingState,
  c: Command,
  ctx: DecideContext,
): EventBody[] {
  const { actor } = ctx;
  const isOfficer = actor.kind === "officer" || actor.kind === "system";
  if (s.phase === "ended" && !c.type.startsWith("display.")) {
    refuse("This meeting has ended.");
  }

  const item = (id: Id | undefined) => {
    const itemId = id ?? s.currentItemId;
    if (!itemId) return refuse("No agenda item is active.");
    return s.agenda[itemId] ?? refuse("That agenda item doesn't exist.");
  };
  const entry = (id: Id) =>
    s.stack[id] ?? refuse("That stack entry doesn't exist.");
  const timer = (id: Id) => s.timers[id] ?? refuse("That timer doesn't exist.");
  const vote = (id: Id) => s.votes[id] ?? refuse("That vote doesn't exist.");
  const openVoteById = (id: Id) => {
    const v = vote(id);
    if (v.status !== "open") refuse("That vote isn't open.");
    return v;
  };
  const participant = (id: Id) => {
    const p = s.participants[id];
    if (!p || p.removedAt !== null) refuse("That participant isn't here.");
    return p!;
  };
  /** The participant a member command acts for. */
  const subject = (requested: Id | undefined): Id => {
    if (actor.kind === "member") {
      if (requested && requested !== actor.participantId) {
        refuse("You can only do that for yourself.");
      }
      return participant(actor.participantId).id;
    }
    if (!requested) return refuse("Choose a participant.");
    return participant(requested).id;
  };

  switch (c.type) {
    case "meeting.rename":
      return [{ type: "meeting.renamed", title: c.title }];
    case "meeting.configure":
      return [{ type: "meeting.configured", config: c.config }];
    case "meeting.start":
      if (s.phase !== "not_started") refuse("The meeting has already started.");
      return [{ type: "meeting.started" }];
    case "meeting.recess":
      if (s.phase !== "in_session") refuse("The meeting isn't in session.");
      return [{ type: "meeting.recessed" }];
    case "meeting.resume":
      if (s.phase !== "recess") refuse("The meeting isn't in recess.");
      return [{ type: "meeting.resumed" }];
    case "meeting.end":
      return [{ type: "meeting.ended" }];

    case "agenda.add":
      return [
        {
          type: "agenda.added",
          index: c.index ?? s.agendaOrder.length,
          item: {
            id: ctx.newId(),
            title: c.title,
            kind: c.kind ?? "discussion",
            notes: c.notes ?? "",
            plannedMs: c.plannedMs ?? null,
            speakerLimitMs: c.speakerLimitMs ?? null,
          },
        },
      ];
    case "agenda.update":
      item(c.id);
      return [{ type: "agenda.updated", id: c.id, changes: c.changes }];
    case "agenda.remove": {
      const it = item(c.id);
      if (it.status !== "pending") {
        refuse("Only items that haven't been taken up can be removed.");
      }
      if (Object.values(s.stack).some((e) => e.itemId === c.id)) {
        refuse("This item has a speaking history; mark it done instead.");
      }
      if (Object.values(s.votes).some((v) => v.itemId === c.id)) {
        refuse("This item has votes on record; mark it done instead.");
      }
      return [{ type: "agenda.removed", id: c.id }];
    }
    case "agenda.move":
      item(c.id);
      return [{ type: "agenda.moved", id: c.id, index: c.index }];
    case "agenda.activate":
      if (item(c.id).status === "active")
        refuse("That item is already active.");
      return [{ type: "agenda.activated", id: c.id }];
    case "agenda.complete":
      if (item(c.id).status === "done") refuse("That item is already done.");
      return [{ type: "agenda.completed", id: c.id }];
    case "agenda.reopen":
      if (item(c.id).status !== "done")
        refuse("Only finished items can be reopened.");
      return [{ type: "agenda.reopened", id: c.id }];
    case "stack.open":
      item(c.itemId);
      return [{ type: "stack.opened", itemId: c.itemId }];
    case "stack.close":
      item(c.itemId);
      return [{ type: "stack.closed", itemId: c.itemId }];

    case "participant.add":
      return [
        {
          type: "participant.joined",
          participant: {
            id: ctx.newId(),
            name: c.name,
            pronouns: c.pronouns ?? "",
            location: c.location,
          },
        },
      ];
    case "participant.update":
      subject(c.id);
      return [{ type: "participant.updated", id: c.id, changes: c.changes }];
    case "participant.remove":
      participant(c.id);
      return [{ type: "participant.removed", id: c.id }];
    case "participant.credential":
      if (participant(c.id).voting === c.voting) {
        refuse(c.voting ? "Already a voting member." : "Already non-voting.");
      }
      return [{ type: "participant.credentialed", id: c.id, voting: c.voting }];

    case "stack.request": {
      const it = item(c.itemId);
      const added: EventBody[] = [];
      let who: Id;
      if (c.newParticipant) {
        if (actor.kind === "member") refuse("Only officers can add people.");
        if (c.participantId)
          refuse("Choose an existing participant or a new one, not both.");
        who = ctx.newId();
        added.push({
          type: "participant.joined",
          participant: {
            id: who,
            name: c.newParticipant.name,
            pronouns: c.newParticipant.pronouns ?? "",
            location: c.newParticipant.location,
          },
        });
      } else {
        who = subject(c.participantId);
      }
      if (!it.stackOpen && !isOfficer)
        refuse("The stack is closed for this item.");
      const existing = Object.values(s.stack).find(
        (e) =>
          e.itemId === it.id &&
          e.participantId === who &&
          e.kind === c.kind &&
          (e.status === "queued" ||
            (c.kind === "speak" && e.status === "speaking")),
      );
      if (existing) {
        refuse(
          existing.status === "speaking"
            ? "You have the floor right now."
            : "You're already on the stack for that.",
        );
      }
      return [
        ...added,
        {
          type: "stack.requested",
          entry: {
            id: ctx.newId(),
            itemId: it.id,
            participantId: who,
            kind: c.kind,
            stance: c.stance ?? null,
          },
        },
      ];
    }
    case "stack.withdraw": {
      const e = entry(c.entryId);
      if (actor.kind === "member" && e.participantId !== actor.participantId) {
        refuse("You can only withdraw your own request.");
      }
      if (e.status !== "queued") refuse("That request isn't waiting.");
      return [{ type: "stack.withdrawn", entryId: e.id }];
    }
    case "stack.remove": {
      const e = entry(c.entryId);
      if (e.status !== "queued" && e.status !== "speaking") {
        refuse("That request isn't on the stack.");
      }
      return [{ type: "stack.removed", entryId: e.id }];
    }
    case "stack.move": {
      const e = entry(c.entryId);
      if (e.status !== "queued") refuse("That request isn't waiting.");
      if (e.kind !== "speak") refuse("Points and questions already go first.");
      return [{ type: "stack.moved", entryId: e.id, to: c.to }];
    }
    case "stack.requeue": {
      const e = entry(c.entryId);
      if (e.status === "queued" || e.status === "speaking") {
        refuse("That request is already on the stack.");
      }
      return [{ type: "stack.requeued", entryId: e.id }];
    }

    case "floor.give": {
      const it = item(c.itemId);
      let target: Id;
      if (c.entryId) {
        const e = entry(c.entryId);
        if (e.itemId !== it.id || e.status !== "queued") {
          refuse("That person isn't waiting on this item's stack.");
        }
        target = e.id;
      } else {
        const head = speakingOrder(s, it.id, ctx.ephemeral)[0];
        if (!head) return refuse("Nobody is waiting to speak.");
        target = head.entry.id;
      }
      return [{ type: "floor.given", entryId: target }];
    }
    case "floor.end":
    case "floor.pause":
    case "floor.resume": {
      const speaker = currentSpeaker(s, item(c.itemId).id);
      if (!speaker) return refuse("Nobody has the floor.");
      if (c.type === "floor.pause" && speaker.paused) refuse("Already paused.");
      if (c.type === "floor.resume" && !speaker.paused) refuse("Not paused.");
      const type =
        c.type === "floor.end"
          ? "floor.ended"
          : c.type === "floor.pause"
            ? "floor.paused"
            : "floor.resumed";
      return [{ type, entryId: speaker.id }];
    }

    case "elmo.raise":
    case "elmo.lower": {
      if (actor.kind !== "member")
        refuse("ELMO is raised from a member's device.");
      const it = item(c.itemId);
      const who = subject(undefined);
      const raised = Boolean(s.elmo[it.id]?.[who]);
      if (c.type === "elmo.raise") {
        if (raised) refuse("You've already raised ELMO on this item.");
        return [{ type: "elmo.raised", itemId: it.id, participantId: who }];
      }
      if (!raised) refuse("You haven't raised ELMO on this item.");
      return [{ type: "elmo.lowered", itemId: it.id, participantId: who }];
    }
    case "elmo.clear":
      return [{ type: "elmo.cleared", itemId: item(c.itemId).id }];

    case "timer.create": {
      if (c.itemId) item(c.itemId);
      const timerId = ctx.newId();
      const events: EventBody[] = [
        {
          type: "timer.created",
          timer: {
            id: timerId,
            label: c.label,
            durationMs: c.durationMs,
            itemId: c.itemId ?? null,
          },
        },
      ];
      if (c.start) events.push({ type: "timer.started", id: timerId });
      return events;
    }
    case "timer.start":
      if (timer(c.id).clock.runningSince !== null) refuse("Already running.");
      return [{ type: "timer.started", id: c.id }];
    case "timer.pause":
      if (timer(c.id).clock.runningSince === null) refuse("Not running.");
      return [{ type: "timer.paused", id: c.id }];
    case "timer.reset":
      timer(c.id);
      return [{ type: "timer.reset", id: c.id }];
    case "timer.delete":
      timer(c.id);
      return [{ type: "timer.deleted", id: c.id }];

    case "vote.open": {
      if (s.phase !== "in_session") refuse("Votes happen while in session.");
      const already = openVote(s);
      if (already) refuse("Close or cancel the open vote first.");
      const itemId =
        c.itemId === undefined
          ? s.currentItemId
          : c.itemId && item(c.itemId).id;
      return [
        {
          type: "vote.opened",
          vote: {
            id: ctx.newId(),
            itemId: itemId ?? null,
            question: c.question,
            threshold: c.threshold ?? "majority",
            mode: c.mode ?? "counted",
          },
        },
      ];
    }
    case "vote.cast": {
      const v = openVoteById(c.voteId);
      const who = subject(c.participantId);
      if (!canVote(s, s.participants[who])) {
        refuse(
          actor.kind === "member"
            ? "You aren't credentialed to vote. Check in with the credentials desk."
            : "That person isn't credentialed to vote.",
        );
      }
      if (v.ballots[who]?.choice === c.choice)
        refuse("That's already the vote.");
      return [
        {
          type: "vote.cast",
          voteId: v.id,
          participantId: who,
          choice: c.choice,
        },
      ];
    }
    case "vote.hand_count":
      openVoteById(c.voteId);
      return [{ type: "vote.hand_counted", voteId: c.voteId, tally: c.tally }];
    case "vote.close": {
      const v = openVoteById(c.voteId);
      return [
        { type: "vote.closed", voteId: v.id, result: computeResult(s, v) },
      ];
    }
    case "vote.cancel":
      openVoteById(c.voteId);
      return [{ type: "vote.cancelled", voteId: c.voteId }];

    case "display.set":
      if (c.changes.voteId) vote(c.changes.voteId);
      return [{ type: "display.changed", changes: c.changes }];
  }
}
