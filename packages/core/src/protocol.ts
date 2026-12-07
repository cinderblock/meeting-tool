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

/**
 * The check-in desk: an officer issues one participant their own join link. It works
 * once, on the device that opens it; issuing another for the same person cancels the
 * old link and signs out the devices it let in.
 */
export type CheckinLinkRequest =
  | { participantId: Id }
  /** Someone new at the desk: adds them, then issues their link. */
  | { name: string; pronouns?: string; location: Location };
/** How long a check-in link works if nobody opens it. */
export const CHECKIN_TTL_MS = 24 * 60 * 60_000;

export interface CheckinLinkResponse {
  participantId: Id;
  /** The join page with the code in its fragment, so it never reaches server logs. */
  url: string;
  expiresAt: Millis;
}
/** Opening a check-in link: the code from the fragment, for a member token. */
export interface CheckinRequest {
  code: string;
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
 * Passkey accounts, on either host (`/api/accounts/...`). The Cloudflare host
 * (`apps/cloud`) has many meetings, each under `/m/<id>/` with the same API and
 * socket as the server's beneath that prefix, and officers per meeting. The
 * server runs one meeting at a time at its root, and its officers run all of them.
 */
export interface AccountInfo {
  id: Id;
  name: string;
}

export interface AccountMeeting {
  id: Id;
  title: string;
  createdAt: Millis;
  /** Your role in it. */
  role: OfficerRole;
  /** Where its pages live: `/m/<id>` on the Cloudflare host, `` on the server. */
  base: string;
  /** Its officers and invites are at `${officersPath}/officers` and `/invites`. */
  officersPath: string;
}

/** Your meetings, and how new ones are made on this host. */
export interface AccountMeetings {
  meetings: AccountMeeting[];
  /**
   * `cloud`: any account makes a meeting and is its chair. `server`: a chair
   * starts the next meeting, which replaces the current one; officers stay.
   */
  host: "cloud" | "server";
}

export interface OfficerInfo {
  userId: Id;
  name: string;
  role: OfficerRole;
}

/** An officer invite not yet used: a registration link that grants a role. */
export interface OfficerInvite {
  id: Id;
  name: string | null;
  role: OfficerRole;
  expiresAt: Millis;
}

/** The officers page: who runs the meeting, and invites still open. */
export interface OfficerList {
  officers: OfficerInfo[];
  invites: OfficerInvite[];
}

/** A new registration link, shown once: only its hash is stored. */
export interface IssuedLink {
  url: string;
  expiresAt: Millis;
}

/**
 * What a registration link is for, shown before the person makes a passkey.
 * `invite` creates an account (or is accepted by the signed-in one) and may make it
 * an officer; `device` adds a passkey to an existing account.
 */
export interface RegistrationLinkInfo {
  kind: "invite" | "device";
  /** The name the issuer gave, or the account's name for `device`. */
  name: string | null;
  /** The role an invite grants: in one meeting, or (`meeting: null`) on the whole server. */
  grant: { role: OfficerRole; meeting: string | null } | null;
  expiresAt: Millis;
}

/** Token header used by every authenticated HTTP call. */
export const AUTH_HEADER = "authorization";
export const bearer = (token: string) => `Bearer ${token}`;
