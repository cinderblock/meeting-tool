import type {
  IssuedLink,
  OfficerInfo,
  OfficerInvite,
  OfficerList,
  OfficerRole,
} from "@meeting/core";
import {
  createPasskeyAuth,
  registrationUrl,
  type LinkStore,
} from "@meeting/accounts";
import { and, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./db/schema.ts";
import type { HostDb } from "./hostdb.ts";
import { hashSecret, newId, newToken } from "./tokens.ts";

/**
 * Passkey accounts on the server (`@meeting/accounts`), in `host.sqlite`.
 * Officers are server-wide: an invite grants a role in every meeting here.
 *
 * On only with a fixed public address: a passkey is bound to the hostname, and
 * a quick tunnel's changes on every start. Without one, officers pair devices
 * from the host console instead.
 */

export type LinkRow = typeof schema.registrationLink.$inferSelect;
type Db = ReturnType<typeof accountsDb>;

export const accountsDb = (host: HostDb) => drizzle(host.db, { schema });

export interface NewLink {
  kind: "invite" | "device";
  /** For `device`, the account; for `invite`, omitted (a new id is made). */
  userId?: string;
  name?: string | null;
  role?: OfficerRole | null;
  /** Null for the operator's command. */
  createdBy: string | null;
  ttlMs: number;
}

/** Registration links, issued and checked. Also what the `invite` command uses. */
export class Links implements LinkStore<LinkRow> {
  constructor(
    private readonly db: Db,
    private readonly origin: string,
  ) {}

  issue(link: NewLink): IssuedLink & { id: string } {
    const token = newToken();
    const id = newId();
    const expiresAt = Date.now() + link.ttlMs;
    this.db
      .insert(schema.registrationLink)
      .values({
        id,
        tokenHash: hashSecret(token),
        kind: link.kind,
        userId: link.userId ?? newId(),
        name: link.name ?? null,
        role: link.role ?? null,
        createdBy: link.createdBy,
        expiresAt: new Date(expiresAt),
      })
      .run();
    return { id, url: registrationUrl(this.origin, token), expiresAt };
  }

  private isOpen(token: string) {
    return and(
      eq(schema.registrationLink.tokenHash, hashSecret(token)),
      isNull(schema.registrationLink.usedAt),
      gt(schema.registrationLink.expiresAt, new Date()),
    );
  }

  async open(token: string): Promise<LinkRow | null> {
    return (
      this.db
        .select()
        .from(schema.registrationLink)
        .where(this.isOpen(token))
        .get() ?? null
    );
  }

  async use(token: string, usedBy: string): Promise<LinkRow | null> {
    return (
      this.db
        .update(schema.registrationLink)
        .set({ usedAt: new Date(), usedBy })
        .where(this.isOpen(token))
        .returning()
        .get() ?? null
    );
  }

  /** An invite's grant: makes the account an officer, in that role. */
  async applyGrant(link: LinkRow, userId: string) {
    if (!link.role) return;
    this.db
      .insert(schema.officer)
      .values({
        userId,
        role: link.role,
        // An operator's invite has no issuer; the account vouches for itself.
        addedBy: link.createdBy ?? userId,
      })
      .onConflictDoUpdate({
        target: schema.officer.userId,
        set: { role: link.role },
      })
      .run();
  }

  async accountName(userId: string): Promise<string | null> {
    return (
      this.db
        .select({ name: schema.user.name })
        .from(schema.user)
        .where(eq(schema.user.id, userId))
        .get()?.name ?? null
    );
  }

  /** Cancels an officer invite nobody has used. */
  cancel(id: string) {
    this.db
      .delete(schema.registrationLink)
      .where(
        and(
          eq(schema.registrationLink.id, id),
          isNull(schema.registrationLink.usedAt),
        ),
      )
      .run();
  }
}

/** The officer list: who may open the console, and as what. */
export class Officers {
  constructor(private readonly db: Db) {}

  role(userId: string): OfficerRole | null {
    return (
      this.db
        .select({ role: schema.officer.role })
        .from(schema.officer)
        .where(eq(schema.officer.userId, userId))
        .get()?.role ?? null
    );
  }

  /** True if they were an officer. */
  setRole(userId: string, role: OfficerRole): boolean {
    return (
      this.db
        .update(schema.officer)
        .set({ role })
        .where(eq(schema.officer.userId, userId))
        .returning()
        .all().length > 0
    );
  }

  remove(userId: string) {
    this.db
      .delete(schema.officer)
      .where(eq(schema.officer.userId, userId))
      .run();
  }

  list(): OfficerList {
    const officers: OfficerInfo[] = this.db
      .select({
        userId: schema.officer.userId,
        name: schema.user.name,
        role: schema.officer.role,
      })
      .from(schema.officer)
      .innerJoin(schema.user, eq(schema.user.id, schema.officer.userId))
      .orderBy(schema.user.name)
      .all();
    const invites = this.db
      .select({
        id: schema.registrationLink.id,
        name: schema.registrationLink.name,
        role: schema.registrationLink.role,
        expiresAt: schema.registrationLink.expiresAt,
      })
      .from(schema.registrationLink)
      .where(
        and(
          eq(schema.registrationLink.kind, "invite"),
          isNotNull(schema.registrationLink.role),
          isNull(schema.registrationLink.usedAt),
          gt(schema.registrationLink.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(schema.registrationLink.createdAt))
      .all();
    return {
      officers,
      invites: invites.map((i): OfficerInvite => ({
        id: i.id,
        name: i.name,
        role: i.role ?? "facilitator",
        expiresAt: i.expiresAt.getTime(),
      })),
    };
  }

  /** Everyone, officer or not, for the operator's command. */
  accounts(): { id: string; name: string; role: OfficerRole | null }[] {
    return this.db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        role: schema.officer.role,
      })
      .from(schema.user)
      .leftJoin(schema.officer, eq(schema.officer.userId, schema.user.id))
      .orderBy(schema.user.name)
      .all();
  }
}

/** Signs session cookies. Made on first use and kept with the data. */
function authSecret(host: HostDb): string {
  let secret = host.getSetting("auth_secret");
  if (!secret) {
    secret = newToken();
    host.setSetting("auth_secret", secret);
  }
  return secret;
}

/** Everything the server's account routes need. */
export function serverAccounts(host: HostDb, publicUrl: string) {
  const db = accountsDb(host);
  const origin = new URL(publicUrl).origin;
  const links = new Links(db, origin);
  const auth = createPasskeyAuth({
    db,
    schema,
    // What the device shows when it saves the passkey: the site it's for.
    appName: new URL(publicUrl).hostname,
    baseURL: origin,
    secret: authSecret(host),
    links,
  });
  return { auth, links, officers: new Officers(db), origin };
}

export type ServerAccounts = ReturnType<typeof serverAccounts>;
