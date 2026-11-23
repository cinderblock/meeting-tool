import { describe, expect, test } from "bun:test";
import {
  MeetingEngine,
  type Actor,
  type EventStore,
  type LoggedEvent,
  type MeetingEvent,
  type SecretBallot,
} from "../src/index.ts";

/** An in-memory `EventStore`, for tests only. */
class MemoryStore implements EventStore {
  events: LoggedEvent[] = [];
  secretBallots: SecretBallot[] = [];
  failNext = false;

  load() {
    return { events: [...this.events], secretBallots: [...this.secretBallots] };
  }

  append(events: MeetingEvent[], secretBallots: SecretBallot[]) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("disk full");
    }
    for (const e of events)
      this.events.push({ ...e, seq: this.events.length + 1 });
    this.secretBallots.push(...secretBallots);
  }
}

const CHAIR: Actor = {
  kind: "officer",
  deviceId: "d1",
  name: "Chair laptop",
  role: "chair",
};

describe("the meeting engine", () => {
  let seq = 0;
  const ctx = () => ({ now: 1_000, newId: () => `id${++seq}` });

  test("applies events only once they're stored", () => {
    const store = new MemoryStore();
    const engine = MeetingEngine.create(store, "m1", "Test", 0);
    store.failNext = true;
    expect(() =>
      engine.dispatch(CHAIR, { type: "meeting.rename", title: "New" }, ctx()),
    ).toThrow("disk full");
    expect(engine.state.title).toBe("Test");
    engine.dispatch(CHAIR, { type: "meeting.rename", title: "New" }, ctx());
    expect(engine.state.title).toBe("New");
    expect(MeetingEngine.load(store).state).toEqual(engine.state);
  });

  test("a secret vote reloads to the same state, and the export sorts its ballots", () => {
    const store = new MemoryStore();
    const engine = MeetingEngine.create(store, "m1", "Test", 0);
    const run = (actor: Actor, command: object) => {
      const r = engine.dispatch(actor, command, ctx());
      if (!r.ok) throw new Error(r.error);
      return r;
    };
    const ids = ["Ana", "Ben", "Cai"].map((name) => {
      const r = run(CHAIR, { type: "participant.add", name, location: "room" });
      const joined = r.events[0]!;
      if (joined.type !== "participant.joined") throw new Error();
      run(CHAIR, {
        type: "participant.credential",
        id: joined.participant.id,
        voting: true,
      });
      return joined.participant.id;
    });
    run(CHAIR, { type: "meeting.start" });
    const opened = run(CHAIR, {
      type: "vote.open",
      question: "Q",
      mode: "secret",
    }).events[0]!;
    if (opened.type !== "vote.opened") throw new Error();
    const voteId = opened.vote.id;
    const member = (participantId: string): Actor => ({
      kind: "member",
      participantId,
    });
    run(member(ids[0]!), { type: "vote.cast", voteId, choice: "yes" });
    run(member(ids[1]!), { type: "vote.cast", voteId, choice: "no" });
    run(member(ids[2]!), { type: "vote.cast", voteId, choice: "abstain" });
    run(CHAIR, { type: "vote.close", voteId });

    expect(MeetingEngine.load(store).state).toEqual(engine.state);
    const record = engine.export(2_000);
    expect(record.secretBallots.map((b) => b.choice)).toEqual([
      "abstain",
      "no",
      "yes",
    ]);
    const casts = record.events.filter((e) => e.type === "vote.secret_cast");
    expect(casts).toHaveLength(3);
    for (const e of casts) expect(e).not.toHaveProperty("choice");
  });
});
