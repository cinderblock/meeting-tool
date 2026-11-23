import { and, eq, gt, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { OfficerRole } from "@meeting/core";
import * as schema from "./db/schema.ts";
import { hashSecret, newId, newToken } from "./tokens.ts";

/**
 * Registration links (see `registrationLink` in the schema): issuing, checking and
 * using them. The token travels in the link's fragment (`/register#<token>`), so it
 * never reaches a server log.
 */

export type Db = DrizzleD1Database<typeof schema>;
export type LinkRow = typeof schema.registrationLink.$inferSelect;

export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
export const DEVICE_TTL_MS = 15 * 60_000;

/** better-auth needs an email per user; accounts here have none, so it's a reserved, unroutable one. */
export const placeholderEmail = (userId: string) => `${userId}@users.invalid`;

export interface NewLink {
  kind: "invite" | "device";
  /** For `device`, the account; for `invite`, omitted (a new id is made). */
  userId?: string;
  name?: string | null;
  meetingId?: string | null;
  role?: OfficerRole | null;
  createdBy: string | null;
  ttlMs: number;
}

export async function issueLink(
  db: Db,
  link: NewLink,
  origin: string,
): Promise<{ id: string; url: string; expiresAt: number }> {
  const token = newToken();
  const id = newId();
  const expiresAt = Date.now() + link.ttlMs;
  await db.insert(schema.registrationLink).values({
    id,
    tokenHash: await hashSecret(token),
    kind: link.kind,
    userId: link.userId ?? newId(),
    name: link.name ?? null,
    meetingId: link.meetingId ?? null,
    role: link.role ?? null,
    createdBy: link.createdBy,
    expiresAt: new Date(expiresAt),
  });
  return { id, url: registrationUrl(origin, token), expiresAt };
}

export const registrationUrl = (origin: string, token: string) =>
  `${origin}/register#${token}`;

/** The link if it's unused and unexpired; otherwise null. Doesn't use it up. */
export async function openLink(db: Db, token: string): Promise<LinkRow | null> {
  const rows = await db
    .select()
    .from(schema.registrationLink)
    .where(
      and(
        eq(schema.registrationLink.tokenHash, await hashSecret(token)),
        isNull(schema.registrationLink.usedAt),
        gt(schema.registrationLink.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Uses the link up, in one statement that also checks it's still open, so two
 * devices racing on one link can't both succeed. Null if it wasn't open.
 */
export async function useLink(
  db: Db,
  token: string,
  usedBy: string,
): Promise<LinkRow | null> {
  const rows = await db
    .update(schema.registrationLink)
    .set({ usedAt: new Date(), usedBy })
    .where(
      and(
        eq(schema.registrationLink.tokenHash, await hashSecret(token)),
        isNull(schema.registrationLink.usedAt),
        gt(schema.registrationLink.expiresAt, new Date()),
      ),
    )
    .returning();
  return rows[0] ?? null;
}

/** An invite's grant: makes the account an officer of the meeting, in that role. */
export async function applyGrant(db: Db, link: LinkRow, userId: string) {
  if (!link.meetingId || !link.role) return;
  await db
    .insert(schema.meetingOfficer)
    .values({
      meetingId: link.meetingId,
      userId,
      role: link.role,
      // An operator's invite has no issuer; the account vouches for itself.
      addedBy: link.createdBy ?? userId,
    })
    .onConflictDoUpdate({
      target: [schema.meetingOfficer.meetingId, schema.meetingOfficer.userId],
      set: { role: link.role },
    });
}
