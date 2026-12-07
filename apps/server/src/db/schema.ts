import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "@meeting/accounts/schema";

/**
 * The server's account tables, in `host.sqlite` beside HostDb's own. better-auth's
 * come from `@meeting/accounts`. After changing this file, `bun run db:generate`
 * writes the SQL to `drizzle/`, and HostDb's migration list imports it.
 */
export * from "@meeting/accounts/schema";

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull();

const role = () => text("role", { enum: ["chair", "facilitator"] });

/**
 * Who may open the officer console, and as what. On the server that's every
 * meeting it runs: one organization, one meeting at a time.
 */
export const officer = sqliteTable("officer", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id),
  role: role().notNull(),
  addedBy: text("added_by")
    .notNull()
    .references(() => user.id),
  createdAt: createdAt(),
});

/**
 * Registration links: the only way to get an account. Only the token's SHA-256
 * is stored; the link is shown once to whoever issued it.
 *
 * - `invite`: makes a new account (`userId` is the id it will have) on a
 *   passkey, or is accepted by an account already signed in. With `role`, it
 *   makes that account an officer.
 * - `device`: adds a passkey to the existing account `userId`, for a new
 *   device or someone locked out.
 *
 * A link works once: `usedAt` is set in the same statement that checks it.
 */
export const registrationLink = sqliteTable(
  "registration_link",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    kind: text("kind", { enum: ["invite", "device"] }).notNull(),
    // Not a reference: an invite's account doesn't exist until it's used.
    userId: text("user_id").notNull(),
    name: text("name"),
    role: role(),
    // Null when the operator's command (`meeting-server invite`) made it.
    createdBy: text("created_by").references(() => user.id),
    createdAt: createdAt(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp_ms" }),
    // Not a reference: an invite is used up just before its account is made.
    usedBy: text("used_by"),
  },
  (table) => [index("registration_link_open_idx").on(table.usedAt)],
);
