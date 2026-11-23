# Cloudflare host (`apps/cloud`)

The same meetings as the server, hosted on Cloudflare instead of an officer's
computer: a Worker, one Durable Object per meeting, and D1 for accounts. It runs the
same `MeetingEngine` from `@meeting/core` and serves the same web app, so the
display, officer console and member pages are identical.

**Not deployed, and not for binding votes yet.** Deploying, a hostname and the name
are the user's call (see the plan). It's developed and tested locally only.

## How it differs from the server

- **Many meetings.** Each meeting's pages, API and socket live under `/m/<id>/`
  (`/m/<id>/chair`, `/m/<id>/api/join`, `/m/<id>/ws`). `/meetings` lists yours.
- **Accounts instead of pairing.** People sign in by emailed magic link
  (better-auth). An officer's account opens the console (`/m/<id>/api/pair` hands the
  device a token, as pairing does on the server); a chair adds officers by email.
  Members need an account to join, so one person stays one participant on every
  device. The display needs no sign-in.
- **The record lives in the Durable Object's SQLite**, the same tables as the
  server's meeting file. D1 holds only accounts, the meeting index and officer lists.
- **No host console**, so no tunnel, Slack or layout reports here yet.

## Development

```sh
bun install                        # at the repo root
cp .dev.vars.example .dev.vars     # then fill in BETTER_AUTH_SECRET
bun run dev                        # builds the web app, migrates local D1, http://localhost:7793
```

Sign-in links are printed to the dev server's console (`DEV_PRINT_MAGIC_LINKS=true`
in `.dev.vars`); there's no email sender yet.

| Command               | What                                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| `bun run smoke`       | Starts its own dev server and runs a whole meeting over WebSockets      |
| `bun run typecheck`   | Worker types, `tsc`                                                     |
| `bun run auth:schema` | Regenerates better-auth's Drizzle tables and a migration after a change |
| `bun run db:generate` | A migration after changing `src/db/schema.ts`                           |
