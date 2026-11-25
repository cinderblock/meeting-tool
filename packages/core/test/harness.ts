import {
  applySecretBallot,
  decide,
  emptyMeeting,
  parseCommand,
  reduce,
  speakingOrder,
  type Actor,
  type Ephemeral,
  type MeetingEvent,
  type MeetingState,
  type SecretBallot,
} from "../src/index.ts";

export const CHAIR: Actor = {
  kind: "officer",
  deviceId: "dev-chair",
  name: "Chair laptop",
  role: "chair",
};
export const FACILITATOR: Actor = {
  kind: "officer",
  deviceId: "dev-fac",
  name: "Facilitator phone",
  role: "facilitator",
};
export const member = (participantId: string): Actor => ({
  kind: "member",
  participantId,
});

/**
 * A meeting driven the way the server drives it: commands are parsed, decided
 * and reduced, with a controllable clock and predictable ids.
 */
export class Harness {
  state: MeetingState;
  now = 1_000_000;
  private seq = 0;
  ephemeral: { selfPriority: Set<string> } = { selfPriority: new Set() };

  /** Everything recorded, starting with `meeting.created`, as the server would. */
  log: MeetingEvent[];
  /** Secret ballots, as the server would store them beside the log. */
  secretBallots: SecretBallot[] = [];

  constructor() {
    this.state = emptyMeeting("m1", "Test meeting", this.now);
    this.log = [
      {
        type: "meeting.created",
        meetingId: "m1",
        title: "Test meeting",
        at: this.now,
        actor: { kind: "system" },
      },
    ];
  }

  /** An independent copy, to try commands without touching this one. */
  fork(): Harness {
    const copy = Object.assign(Object.create(Harness.prototype), this);
    copy.log = [...this.log];
    copy.secretBallots = [...this.secretBallots];
    copy.ephemeral = { selfPriority: new Set(this.ephemeral.selfPriority) };
    return copy;
  }

  tick(ms: number) {
    this.now += ms;
    return this;
  }

  /** Runs a command and returns the ids it created. Throws on refusal. */
  run(actor: Actor, input: unknown): string[] {
    const result = this.try(actor, input);
    if (!result.ok) throw new Error(result.error);
    return result.ids;
  }

  try(
    actor: Actor,
    input: unknown,
  ): { ok: true; ids: string[] } | { ok: false; error: string } {
    const parsed = parseCommand(input);
    if (!parsed.ok) return parsed;
    const ids: string[] = [];
    const decision = decide(this.state, parsed.command, {
      actor,
      now: this.now,
      newId: () => {
        const id = `id${++this.seq}`;
        ids.push(id);
        return id;
      },
      ephemeral: this.ephemeral as Ephemeral,
    });
    if (!decision.ok) return decision;
    for (const event of decision.events) {
      this.log.push(event);
      this.state = reduce(this.state, event);
    }
    for (const ballot of decision.secretBallots) {
      this.secretBallots.push(ballot);
      this.state = applySecretBallot(this.state, ballot);
    }
    return { ok: true, ids };
  }

  /** Adds a participant and returns their id. */
  person(name: string): string {
    return this.run(CHAIR, {
      type: "participant.add",
      name,
      location: "room",
    })[0]!;
  }

  /** Adds an agenda item, activates it, and returns its id. */
  item(title = "Item"): string {
    const id = this.run(CHAIR, { type: "agenda.add", title })[0]!;
    this.run(CHAIR, { type: "agenda.activate", id });
    return id;
  }

  /** Puts someone on the stack for the current item and returns the entry id. */
  request(participantId: string, kind = "speak", extra: object = {}): string {
    return this.run(member(participantId), {
      type: "stack.request",
      kind,
      ...extra,
    })[0]!;
  }

  /** Names in speaking order for the current item. */
  order(): string[] {
    return speakingOrder(
      this.state,
      this.state.currentItemId!,
      this.ephemeral,
    ).map((q) => this.state.participants[q.entry.participantId]!.name);
  }
}
