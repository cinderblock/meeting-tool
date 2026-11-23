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
  | { t: "cmd"; id: number; command: unknown }
  /** Layout problems the client found on its own screen. See `LayoutIssue`. */
  | { t: "layout"; page: string; viewport: string; issues: LayoutIssue[] };

/** Text that doesn't fit: clipped, spilling out, or scrolling the page. */
export interface LayoutIssue {
  kind: "clipped" | "spills" | "page-scroll" | "truncated";
  /** A short CSS-ish path to the element, for finding it. */
  where: string;
  /** The start of the text that doesn't fit. */
  text: string;
  /** How far over, in CSS pixels. */
  overBy: number;
}

export type ServerMessage =
  | { t: "welcome"; viewer: Viewer; tokenRejected: boolean; now: Millis }
  | { t: "view"; view: MeetingView; now: Millis }
  /** Sent after `welcome` and whenever the public address changes. */
  | { t: "public"; info: PublicInfo }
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

/**
 * Public, unauthenticated facts every client needs: where members join.
 * `joinUrl` is always HTTPS, or `null` when there's no HTTPS address yet:
 * phones are never sent to a plain-HTTP address.
 */
export interface PublicInfo {
  meetingTitle: string;
  joinUrl: string | null;
}

export type TunnelMode = "quick" | "named";

export interface TunnelStatus {
  /** The cloudflared that will run: a managed download, or one on the PATH. */
  binary: { path: string; version: string | null; managed: boolean } | null;
  /** The newest release, once checked. */
  latest: string | null;
  installing: boolean;
  mode: TunnelMode | "off";
  state: "stopped" | "starting" | "connected" | "error";
  url: string | null;
  /** The named tunnel's hostname. */
  hostname: string | null;
  hasToken: boolean;
  error: string | null;
  /** Recent cloudflared output. */
  log: string[];
}

export interface SlackStatus {
  configured: boolean;
  last: { at: Millis; ok: boolean; error: string | null; what: string } | null;
}

export interface LayoutReport {
  page: string;
  viewport: string;
  issues: LayoutIssue[];
  at: Millis;
  /** How many clients reported the same thing. */
  clients: number;
}

/** Where the desktop app shows the display. */
export type DisplayTarget =
  /** Fullscreen on the monitor with this id. */
  | { monitor: number }
  /** An ordinary window, for sharing on Zoom or a one-screen laptop. */
  | "window"
  | null;

/** The desktop app's monitors. `null` from the headless server or a browser. */
export interface ScreensInfo {
  monitors: {
    id: number;
    width: number;
    height: number;
    primary: boolean;
  }[];
  showing: DisplayTarget;
}

/** Only ever served to the host machine itself. */
export interface HostInfo {
  /** Opens on a phone: HTTPS only. Empty without an HTTPS address. */
  pairingUrl: string;
  /** The same code for this computer's own browser. */
  localPairingUrl: string;
  pairingExpiresAt: Millis;
  joinUrl: string | null;
  /** Where the HTTPS address comes from. */
  publicSource: "fixed" | "tunnel" | "none";
  lanUrls: string[];
  /** Plain-HTTP LAN access is on (`--insecure-lan`), for development only. */
  insecureLan: boolean;
  tunnel: TunnelStatus;
  slack: SlackStatus;
  layout: LayoutReport[];
  /** Shown until acknowledged, then gone for good. */
  recoveryCode: string | null;
  /** Monitor control, in the desktop app only. */
  screens: ScreensInfo | null;
  /** Where meetings are kept on this computer. */
  dataDir: string;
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

/**
 * The Cloudflare host only (`apps/cloud`): accounts and many meetings. Each
 * meeting's pages live under `/m/<id>/`, with the same API and socket as the
 * server's beneath that prefix.
 */
export interface CloudAccount {
  id: Id;
  email: string;
  name: string;
}

export interface CloudMeeting {
  id: Id;
  title: string;
  createdAt: Millis;
  /** Your role in it. */
  role: OfficerRole;
}

export interface CloudOfficer {
  email: string;
  role: OfficerRole;
}

/** Token header used by every authenticated HTTP call. */
export const AUTH_HEADER = "authorization";
export const bearer = (token: string) => `Bearer ${token}`;
