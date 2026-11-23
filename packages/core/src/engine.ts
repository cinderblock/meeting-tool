import { parseCommand } from "./commands.ts";
import { decide, type Decision } from "./decide.ts";
import type { LoggedEvent, MeetingEvent, SecretBallot } from "./events.ts";
import { applySecretBallot, reduce, replay } from "./reduce.ts";
import type { Ephemeral } from "./stack.ts";
import type { Actor, Id, MeetingState, Millis } from "./types.ts";
import { viewFor, type MeetingView, type Viewer } from "./view.ts";

/**
 * Where a meeting's record lives. Each host has one backend: the server's
 * SQLite file per meeting, and the Durable Object's own SQLite on Cloudflare.
 * Both are synchronous, so a command is decided and recorded without any other
 * command slipping in between.
 */
export interface EventStore {
  /** The whole record, in log order; secret ballots in no particular order. */
  load(): { events: LoggedEvent[]; secretBallots: SecretBallot[] };
  /**
   * Durably records one command's events and secret ballots together, or none
   * of them. Secret ballots must be stored with no voter, no time and nothing
   * that reveals the order they arrived in.
   */
  append(events: MeetingEvent[], secretBallots: SecretBallot[]): void;
}

/** The full record of a meeting, for download and audit. */
export interface MeetingExport {
  format: "meeting-tool/record@1";
  meetingId: Id;
  exportedAt: Millis;
  events: LoggedEvent[];
  /** Secret ballots' choices, sorted so the order reveals nothing. */
  secretBallots: SecretBallot[];
}

export interface DispatchContext {
  now: Millis;
  newId: () => Id;
}

/**
 * One meeting, as every host runs it: parse a command, `decide`, record the
 * events, then fold them into the state. Events are applied only once they're
 * stored, so the state never gets ahead of the record. Also holds the one
 * thing kept only in memory, self-declared stack priority (see `Ephemeral`).
 */
export class MeetingEngine {
  private current: MeetingState;
  private selfPriority = new Set<Id>();

  private constructor(
    private readonly store: EventStore,
    state: MeetingState,
  ) {
    this.current = state;
  }

  /** Opens a meeting from its record. */
  static load(store: EventStore): MeetingEngine {
    const { events, secretBallots } = store.load();
    const state = replay(events, secretBallots);
    if (!state) throw new Error("The record has no meeting.created event.");
    return new MeetingEngine(store, state);
  }

  /** Starts a meeting in an empty store. */
  static create(
    store: EventStore,
    meetingId: Id,
    title: string,
    at: Millis,
  ): MeetingEngine {
    if (store.load().events.length > 0) {
      throw new Error("That store already holds a meeting.");
    }
    store.append(
      [
        {
          type: "meeting.created",
          meetingId,
          title,
          at,
          actor: { kind: "system" },
        },
      ],
      [],
    );
    return MeetingEngine.load(store);
  }

  get state(): MeetingState {
    return this.current;
  }

  get ephemeral(): Ephemeral {
    return { selfPriority: this.selfPriority };
  }

  /** Applies a command for an actor: refused, or recorded and applied. */
  dispatch(actor: Actor, input: unknown, ctx: DispatchContext): Decision {
    const parsed = parseCommand(input);
    if (!parsed.ok) return parsed;
    const command = parsed.command;
    const decision = decide(this.current, command, {
      actor,
      now: ctx.now,
      newId: ctx.newId,
      ephemeral: this.ephemeral,
    });
    if (!decision.ok) return decision;
    if (decision.events.length > 0 || decision.secretBallots.length > 0) {
      this.store.append(decision.events, decision.secretBallots);
    }
    let state = this.current;
    for (const e of decision.events) state = reduce(state, e);
    for (const b of decision.secretBallots) state = applySecretBallot(state, b);
    this.current = state;

    if (
      command.type === "stack.request" &&
      command.selfPriority &&
      state.config.selfPriorityEnabled
    ) {
      const requested = decision.events.find(
        (e) => e.type === "stack.requested",
      );
      if (requested?.type === "stack.requested")
        this.selfPriority.add(requested.entry.id);
    }
    return decision;
  }

  view(viewer: Viewer): MeetingView {
    return viewFor(this.current, viewer, this.ephemeral);
  }

  export(now: Millis): MeetingExport {
    const { events, secretBallots } = this.store.load();
    return {
      format: "meeting-tool/record@1",
      meetingId: this.current.id,
      exportedAt: now,
      events,
      secretBallots: [...secretBallots].sort(
        (a, b) =>
          a.voteId.localeCompare(b.voteId) || a.choice.localeCompare(b.choice),
      ),
    };
  }
}
