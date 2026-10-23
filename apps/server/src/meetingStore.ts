import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import {
  reduce,
  replay,
  type LoggedEvent,
  type MeetingEvent,
  type MeetingState,
} from "@meeting/core";

/**
 * One meeting's append-only event log, in its own SQLite file. The file is
 * the whole meeting: copy it to another machine and the meeting moves with it.
 * State is never stored, only derived, so there's nothing to get out of sync.
 */
export class MeetingStore {
  private readonly db: Database;
  private current: MeetingState;

  private constructor(db: Database, state: MeetingState) {
    this.db = db;
    this.current = state;
  }

  static open(path: string): MeetingStore {
    const db = new Database(path, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    // FULL: an acknowledged vote or stack request must survive a power cut.
    db.run("PRAGMA synchronous = FULL");
    db.run(`
      CREATE TABLE IF NOT EXISTS event (
        seq INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        body TEXT NOT NULL
      )
    `);
    const events = db
      .query<{ body: string }, []>("SELECT body FROM event ORDER BY seq")
      .all();
    const state = replay(events.map((r) => JSON.parse(r.body) as MeetingEvent));
    if (!state) {
      db.close();
      throw new Error(`${path} has no meeting.created event`);
    }
    return new MeetingStore(db, state);
  }

  /** Creates a new meeting file. Fails if it already exists. */
  static create(path: string, created: MeetingEvent): MeetingStore {
    if (created.type !== "meeting.created")
      throw new Error("First event must be meeting.created");
    if (existsSync(path)) throw new Error(`${path} already exists`);
    const db = new Database(path, { create: true, strict: true });
    db.run(`
      CREATE TABLE event (
        seq INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        body TEXT NOT NULL
      )
    `);
    db.query("INSERT INTO event (at, type, body) VALUES (?, ?, ?)").run(
      created.at,
      created.type,
      JSON.stringify(created),
    );
    db.close();
    return MeetingStore.open(path);
  }

  get state(): MeetingState {
    return this.current;
  }

  /**
   * Durably records events, then applies them. Written in one transaction, so
   * a command's events land together or not at all.
   */
  append(events: MeetingEvent[]): MeetingState {
    if (events.length === 0) return this.current;
    const insert = this.db.query(
      "INSERT INTO event (at, type, body) VALUES (?, ?, ?)",
    );
    this.db.transaction(() => {
      for (const e of events) insert.run(e.at, e.type, JSON.stringify(e));
    })();
    for (const e of events) this.current = reduce(this.current, e);
    return this.current;
  }

  /** The whole log, for export. */
  log(): LoggedEvent[] {
    return this.db
      .query<{ seq: number; body: string }, []>(
        "SELECT seq, body FROM event ORDER BY seq",
      )
      .all()
      .map((r) => ({ ...(JSON.parse(r.body) as MeetingEvent), seq: r.seq }));
  }

  close() {
    this.db.close();
  }
}
