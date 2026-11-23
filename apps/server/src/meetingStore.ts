import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type {
  EventStore,
  LoggedEvent,
  MeetingEvent,
  SecretBallot,
} from "@meeting/core";

/**
 * One meeting's record, in its own SQLite file: the append-only event log, and
 * secret ballots beside it. The file is the whole meeting: copy it to another
 * machine and the meeting moves with it. State is never stored, only derived
 * (see `MeetingEngine`), so there's nothing to get out of sync.
 *
 * `secret_ballot` is keyed by a random id in a WITHOUT ROWID table, so rows sit
 * in key order, not arrival order, and carry no voter and no time. WAL frames
 * do hold recent writes in arrival order until a checkpoint; anyone who can
 * read the file while the meeting runs is the server's operator anyway.
 */
export class SqliteEventStore implements EventStore {
  private constructor(private readonly db: Database) {}

  static open(path: string): SqliteEventStore {
    if (!existsSync(path)) throw new Error(`${path} doesn't exist`);
    return SqliteEventStore.connect(path);
  }

  /** A new, empty meeting file. Fails if it already exists. */
  static create(path: string): SqliteEventStore {
    if (existsSync(path)) throw new Error(`${path} already exists`);
    return SqliteEventStore.connect(path);
  }

  private static connect(path: string): SqliteEventStore {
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
    db.run(`
      CREATE TABLE IF NOT EXISTS secret_ballot (
        id TEXT PRIMARY KEY,
        vote_id TEXT NOT NULL,
        choice TEXT NOT NULL
      ) WITHOUT ROWID
    `);
    return new SqliteEventStore(db);
  }

  load() {
    const events = this.db
      .query<{ seq: number; body: string }, []>(
        "SELECT seq, body FROM event ORDER BY seq",
      )
      .all()
      .map((r): LoggedEvent => ({
        ...(JSON.parse(r.body) as MeetingEvent),
        seq: r.seq,
      }));
    const secretBallots = this.db
      .query<{ vote_id: string; choice: SecretBallot["choice"] }, []>(
        "SELECT vote_id, choice FROM secret_ballot",
      )
      .all()
      .map((r): SecretBallot => ({ voteId: r.vote_id, choice: r.choice }));
    return { events, secretBallots };
  }

  append(events: MeetingEvent[], secretBallots: SecretBallot[]) {
    const insertEvent = this.db.query(
      "INSERT INTO event (at, type, body) VALUES (?, ?, ?)",
    );
    const insertBallot = this.db.query(
      "INSERT INTO secret_ballot (id, vote_id, choice) VALUES (?, ?, ?)",
    );
    this.db.transaction(() => {
      for (const e of events) insertEvent.run(e.at, e.type, JSON.stringify(e));
      for (const b of secretBallots)
        insertBallot.run(randomUUID(), b.voteId, b.choice);
    })();
  }

  close() {
    this.db.close();
  }
}
