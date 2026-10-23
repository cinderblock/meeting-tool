/**
 * The wire protocol between the server and its clients. Kept in core so both
 * sides are typed from the same definitions.
 */
import type { Command } from "./commands.ts";
import type { Id, Location, Millis, OfficerRole } from "./types.ts";
import type { MeetingView, Viewer } from "./view.ts";

export type ClientMessage =
  /** First message on every socket. Tokens never travel in URLs. */
  | { t: "hello"; token: string | null }
  | { t: "cmd"; id: number; command: unknown };

export type ServerMessage =
  | { t: "welcome"; viewer: Viewer; tokenRejected: boolean; now: Millis }
  | { t: "view"; view: MeetingView; now: Millis }
  | { t: "result"; id: number; ok: true }
  | { t: "result"; id: number; ok: false; error: string }
  /** The server is closing this session: device unpaired, member removed. */
  | { t: "revoked"; reason: string };

export interface JoinRequest {
  name: string;
  pronouns?: string;
  location: Location;
}
export interface JoinResponse {
  token: string;
  participantId: Id;
}

export interface PairRequest {
  code: string;
  deviceName: string;
}
export interface PairResponse {
  token: string;
  deviceId: Id;
  role: OfficerRole;
}

export interface RecoverRequest {
  recoveryCode: string;
}
export interface RecoverResponse {
  pairingCode: string;
}

/** Public, unauthenticated facts every client needs: where members join. */
export interface PublicInfo {
  meetingTitle: string;
  joinUrl: string;
}

/** Only ever served to the host machine itself. */
export interface HostInfo {
  pairingUrl: string;
  pairingExpiresAt: Millis;
  joinUrl: string;
  lanUrls: string[];
  /** Shown until acknowledged, then gone for good. */
  recoveryCode: string | null;
  devices: {
    id: Id;
    name: string;
    role: OfficerRole;
    pairedAt: Millis;
    lastSeenAt: Millis | null;
  }[];
  meetings: { id: Id; title: string; createdAt: Millis; active: boolean }[];
}

export type ApiError = { error: string };

/** Token header used by every authenticated HTTP call. */
export const AUTH_HEADER = "authorization";
export const bearer = (token: string) => `Bearer ${token}`;
