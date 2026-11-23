import type {
  EventStore,
  LoggedEvent,
  MeetingEvent,
  SecretBallot,
} from "@meeting/core";

/**
 * The Durable Object backend for `EventStore`: the meeting's own SQLite
 * database, the same two tables as the server's meeting file.
 *
 * `secret_ballot` is keyed by a random id in a WITHOUT ROWID table, so rows sit
 * in key order, not arrival order, and carry no voter and no time. That hides
 * who chose what from a copy of the database. It doesn't hide it from someone
 * who can step through Durable Object point-in-time recovery, which restores
 * the database as it was at any moment in the last 30 days (see the plan).
 */
export class DurableObjectEventStore implements EventStore {
  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS event (
        seq INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS secret_ballot (
        id TEXT PRIMARY KEY,
        vote_id TEXT NOT NULL,
        choice TEXT NOT NULL
      ) WITHOUT ROWID;
    `);
  }

  load() {
    const events = this.storage.sql
      .exec<{ seq: number; body: string }>(
        "SELECT seq, body FROM event ORDER BY seq",
      )
      .toArray()
      .map((r): LoggedEvent => ({
        ...(JSON.parse(r.body) as MeetingEvent),
        seq: r.seq,
      }));
    const secretBallots = this.storage.sql
      .exec<{ vote_id: string; choice: SecretBallot["choice"] }>(
        "SELECT vote_id, choice FROM secret_ballot",
      )
      .toArray()
      .map((r): SecretBallot => ({ voteId: r.vote_id, choice: r.choice }));
    return { events, secretBallots };
  }

  append(events: MeetingEvent[], secretBallots: SecretBallot[]) {
    this.storage.transactionSync(() => {
      for (const e of events) {
        this.storage.sql.exec(
          "INSERT INTO event (at, type, body) VALUES (?, ?, ?)",
          e.at,
          e.type,
          JSON.stringify(e),
        );
      }
      for (const b of secretBallots) {
        this.storage.sql.exec(
          "INSERT INTO secret_ballot (id, vote_id, choice) VALUES (?, ?, ?)",
          crypto.randomUUID(),
          b.voteId,
          b.choice,
        );
      }
    });
  }
}
