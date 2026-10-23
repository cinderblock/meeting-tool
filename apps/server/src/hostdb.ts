import { Database } from "bun:sqlite";
import type { Id, Millis, OfficerRole } from "@meeting/core";
import {
  hashSecret,
  newId,
  newRecoveryCode,
  newToken,
  normalizeRecoveryCode,
} from "./tokens.ts";

/**
 * The host's own records, separate from any meeting: paired officer devices,
 * pairing codes, the recovery code, member sessions, and the meeting list.
 *
 * Every secret is stored as a SHA-256 hash. Tokens are 256-bit random values,
 * so a plain hash (rather than a slow KDF) is the right tool: there's nothing
 * to brute-force.
 */

const MIGRATIONS: string[] = [
  `
  CREATE TABLE device (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('chair', 'facilitator')),
    token_hash TEXT NOT NULL UNIQUE,
    paired_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    revoked_at INTEGER
  );
  CREATE TABLE pairing_code (
    code_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('chair', 'facilitator')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE member_session (
    token_hash TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  );
  CREATE INDEX member_session_participant ON member_session (meeting_id, participant_id);
  CREATE TABLE meeting (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE setting (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
];

export const PAIRING_TTL_MS = 15 * 60_000;

export interface Device {
  id: Id;
  name: string;
  role: OfficerRole;
  pairedAt: Millis;
  lastSeenAt: Millis | null;
}

export interface MeetingRecord {
  id: Id;
  title: string;
  createdAt: Millis;
}

export class HostDb {
  readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true });
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA foreign_keys = ON");
    const { user_version } = this.db
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()!;
    for (let v = user_version; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        this.db.run(MIGRATIONS[v]!);
        this.db.run(`PRAGMA user_version = ${v + 1}`);
      })();
    }
  }

  close() {
    this.db.close();
  }

  // ---------------------------------------------------------------- settings

  getSetting(key: string): string | null {
    return (
      this.db
        .query<{ value: string }, [string]>(
          "SELECT value FROM setting WHERE key = ?",
        )
        .get(key)?.value ?? null
    );
  }

  setSetting(key: string, value: string | null) {
    if (value === null) {
      this.db.query("DELETE FROM setting WHERE key = ?").run(key);
      return;
    }
    this.db
      .query(
        "INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  // ---------------------------------------------------------------- recovery

  /**
   * Creates the recovery code if there isn't one. Returns the plaintext only
   * when it was just created: after that, only its hash exists.
   */
  ensureRecoveryCode(): string | null {
    if (this.getSetting("recovery_hash")) return null;
    const code = newRecoveryCode();
    this.setSetting("recovery_hash", hashSecret(normalizeRecoveryCode(code)));
    return code;
  }

  /** Replaces the recovery code, invalidating the old one. */
  rotateRecoveryCode(): string {
    const code = newRecoveryCode();
    this.setSetting("recovery_hash", hashSecret(normalizeRecoveryCode(code)));
    return code;
  }

  checkRecoveryCode(input: string): boolean {
    const stored = this.getSetting("recovery_hash");
    return (
      stored !== null && stored === hashSecret(normalizeRecoveryCode(input))
    );
  }

  // ----------------------------------------------------------------- pairing

  createPairingCode(
    role: OfficerRole,
    now: Millis,
  ): { code: string; expiresAt: Millis } {
    const code = newToken();
    const expiresAt = now + PAIRING_TTL_MS;
    this.db
      .query(
        "INSERT INTO pairing_code (code_hash, role, created_at, expires_at) VALUES (?, ?, ?, ?)",
      )
      .run(hashSecret(code), role, now, expiresAt);
    return { code, expiresAt };
  }

  /** Spends a pairing code on a new device. Single use; fails if expired. */
  redeemPairingCode(
    code: string,
    deviceName: string,
    now: Millis,
  ): { token: string; device: Device } | null {
    return this.db.transaction(() => {
      const row = this.db
        .query<{ role: OfficerRole }, [string, number]>(
          "SELECT role FROM pairing_code WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?",
        )
        .get(hashSecret(code), now);
      if (!row) return null;
      this.db
        .query("UPDATE pairing_code SET used_at = ? WHERE code_hash = ?")
        .run(now, hashSecret(code));
      const token = newToken();
      const device: Device = {
        id: newId(),
        name: deviceName,
        role: row.role,
        pairedAt: now,
        lastSeenAt: null,
      };
      this.db
        .query(
          "INSERT INTO device (id, name, role, token_hash, paired_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(device.id, device.name, device.role, hashSecret(token), now);
      return { token, device };
    })();
  }

  // ----------------------------------------------------------------- devices

  deviceByToken(token: string): Device | null {
    const row = this.db
      .query<
        {
          id: string;
          name: string;
          role: OfficerRole;
          paired_at: number;
          last_seen_at: number | null;
        },
        [string]
      >(
        "SELECT id, name, role, paired_at, last_seen_at FROM device WHERE token_hash = ? AND revoked_at IS NULL",
      )
      .get(hashSecret(token));
    return row
      ? {
          id: row.id,
          name: row.name,
          role: row.role,
          pairedAt: row.paired_at,
          lastSeenAt: row.last_seen_at,
        }
      : null;
  }

  touchDevice(id: Id, now: Millis) {
    this.db
      .query("UPDATE device SET last_seen_at = ? WHERE id = ?")
      .run(now, id);
  }

  listDevices(): Device[] {
    return this.db
      .query<
        {
          id: string;
          name: string;
          role: OfficerRole;
          paired_at: number;
          last_seen_at: number | null;
        },
        []
      >(
        "SELECT id, name, role, paired_at, last_seen_at FROM device WHERE revoked_at IS NULL ORDER BY paired_at",
      )
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        pairedAt: r.paired_at,
        lastSeenAt: r.last_seen_at,
      }));
  }

  revokeDevice(id: Id, now: Millis): boolean {
    return (
      this.db
        .query(
          "UPDATE device SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
        )
        .run(now, id).changes > 0
    );
  }

  // --------------------------------------------------------- member sessions

  createMemberSession(meetingId: Id, participantId: Id, now: Millis): string {
    const token = newToken();
    this.db
      .query(
        "INSERT INTO member_session (token_hash, meeting_id, participant_id, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(hashSecret(token), meetingId, participantId, now);
    return token;
  }

  memberByToken(token: string): { meetingId: Id; participantId: Id } | null {
    const row = this.db
      .query<{ meeting_id: string; participant_id: string }, [string]>(
        "SELECT meeting_id, participant_id FROM member_session WHERE token_hash = ? AND revoked_at IS NULL",
      )
      .get(hashSecret(token));
    return row
      ? { meetingId: row.meeting_id, participantId: row.participant_id }
      : null;
  }

  revokeMemberSessions(meetingId: Id, participantId: Id, now: Millis) {
    this.db
      .query(
        "UPDATE member_session SET revoked_at = ? WHERE meeting_id = ? AND participant_id = ? AND revoked_at IS NULL",
      )
      .run(now, meetingId, participantId);
  }

  // ---------------------------------------------------------------- meetings

  addMeeting(meeting: MeetingRecord) {
    this.db
      .query("INSERT INTO meeting (id, title, created_at) VALUES (?, ?, ?)")
      .run(meeting.id, meeting.title, meeting.createdAt);
  }

  renameMeeting(id: Id, title: string) {
    this.db.query("UPDATE meeting SET title = ? WHERE id = ?").run(title, id);
  }

  listMeetings(): MeetingRecord[] {
    return this.db
      .query<{ id: string; title: string; created_at: number }, []>(
        "SELECT id, title, created_at FROM meeting ORDER BY created_at DESC",
      )
      .all()
      .map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at }));
  }

  get activeMeetingId(): Id | null {
    return this.getSetting("active_meeting");
  }

  set activeMeetingId(id: Id) {
    this.setSetting("active_meeting", id);
  }
}
