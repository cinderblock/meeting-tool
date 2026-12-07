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

describe("practice runs", () => {
  let seq = 0;
  const ctx = () => ({ now: 5_000 + seq, newId: () => `p${++seq}` });
  const FACILITATOR: Actor = {
    kind: "officer",
    deviceId: "d2",
    name: "Facilitator phone",
    role: "facilitator",
  };

  function practised() {
    const store = new MemoryStore();
    const engine = MeetingEngine.create(store, "m1", "General meeting", 0);
    const run = (actor: Actor, command: object) => {
      const r = engine.dispatch(actor, command, ctx());
      if (!r.ok) throw new Error(r.error);
      return r.events;
    };
    run(CHAIR, { type: "meeting.configure", config: { rooms: ["Hall"] } });
    const added = run(CHAIR, {
      type: "agenda.add",
      title: "Budget",
      plannedMs: 600_000,
    })[0]!;
    if (added.type !== "agenda.added") throw new Error();
    const itemId = added.item.id;
    run(CHAIR, {
      type: "agenda.update",
      id: itemId,
      changes: { notes: "Fixed in practice" },
    });
    run(CHAIR, {
      type: "timer.create",
      label: "Break",
      durationMs: 300_000,
      start: true,
    });
    const joined = run(CHAIR, {
      type: "participant.add",
      name: "Ana",
      location: "room",
    })[0]!;
    if (joined.type !== "participant.joined") throw new Error();
    const ana = joined.participant.id;
    run(CHAIR, { type: "participant.credential", id: ana, voting: true });
    run(CHAIR, { type: "meeting.start" });
    run(CHAIR, { type: "agenda.activate", id: itemId });
    const opened = run(CHAIR, {
      type: "vote.open",
      question: "Q",
      mode: "secret",
    })[0]!;
    if (opened.type !== "vote.opened") throw new Error();
    run(
      { kind: "member", participantId: ana },
      {
        type: "vote.cast",
        voteId: opened.vote.id,
        choice: "yes",
      },
    );
    run(CHAIR, { type: "vote.close", voteId: opened.vote.id });
    run(CHAIR, { type: "meeting.end" });
    return { store, engine, run, itemId };
  }

  test("a new meeting starts in practice run 1", () => {
    const engine = MeetingEngine.create(new MemoryStore(), "m1", "Test", 0);
    expect(engine.state.practiceRun).toBe(1);
  });

  test("resetting keeps the setup and clears the run, even after adjourning", () => {
    const { store, engine, run, itemId } = practised();
    run(CHAIR, { type: "meeting.restart", real: false });
    const s = engine.state;
    expect(s.practiceRun).toBe(2);
    expect(s.phase).toBe("not_started");
    expect(s.startedAt).toBeNull();
    expect(s.title).toBe("General meeting");
    expect(s.config.rooms).toEqual(["Hall"]);
    expect(s.agendaOrder).toEqual([itemId]);
    expect(s.agenda[itemId]).toMatchObject({
      notes: "Fixed in practice",
      status: "pending",
      plannedMs: 600_000,
    });
    expect(s.currentItemId).toBeNull();
    expect(
      Object.values(s.timers).map((t) => [t.label, t.clock.runningSince]),
    ).toEqual([["Break", null]]);
    expect(s.participants).toEqual({});
    expect(s.votes).toEqual({});
    expect(s.stack).toEqual({});
    expect(MeetingEngine.load(store).state).toEqual(s);
  });

  test("only the chair resets, and the real meeting can't be reset", () => {
    const { engine } = practised();
    const refused = engine.dispatch(
      FACILITATOR,
      { type: "meeting.restart", real: false },
      ctx(),
    );
    expect(refused).toEqual({
      ok: false,
      error: "Only the chair can do that.",
    });
    expect(
      engine.dispatch(CHAIR, { type: "meeting.restart", real: true }, ctx()).ok,
    ).toBe(true);
    expect(engine.state.practiceRun).toBeNull();
    const again = engine.dispatch(
      CHAIR,
      { type: "meeting.restart", real: false },
      ctx(),
    );
    expect(again.ok).toBe(false);
  });

  test("the record holds the current run alone, and replays on its own", () => {
    const { engine, run } = practised();
    expect(engine.export(9_000, "all").secretBallots).toHaveLength(1);
    run(CHAIR, { type: "meeting.restart", real: true });
    run(CHAIR, { type: "meeting.start" });
    const record = engine.export(9_000);
    expect(record.scope).toBe("run");
    expect(record.practiceRun).toBeNull();
    expect(record.events.map((e) => e.type)).toEqual([
      "meeting.created",
      "meeting.restarted",
      "meeting.started",
    ]);
    expect(record.secretBallots).toEqual([]);
    const replayed = new MemoryStore();
    replayed.events = record.events;
    expect(MeetingEngine.load(replayed).state).toEqual(engine.state);
    const all = engine.export(9_000, "all");
    expect(all.events.filter((e) => e.type === "vote.opened")).toHaveLength(1);
    expect(all.secretBallots).toHaveLength(1);
  });
});
