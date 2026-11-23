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
- **Officer accounts instead of pairing.** Accounts have passkeys and nothing else:
  no passwords, no email (better-auth with `@better-auth/passkey`). The only way to
  get one is a registration link (`/register#<token>`, single use): a chair's officer
  invite, a link you make yourself to add a passkey on another device, or the
  operator's `bun run invite`, which is how the first chair gets in and how someone
  locked out gets a new passkey. An officer's account opens the console
  (`/m/<id>/api/pair` hands the device a token, as pairing does on the server).
- **Members don't need accounts.** They join as on the server: by name on the join
  page while the meeting allows it, or with a check-in link an officer issues them
  (see the main README). The display needs no sign-in.
- **The record lives in the Durable Object's SQLite**, the same tables as the
  server's meeting file. D1 holds only accounts, registration links, the meeting
  index and officer lists.
- **No host console**, so no tunnel, Slack or layout reports here yet.

## Development

```sh
bun install                        # at the repo root
cp .dev.vars.example .dev.vars     # then fill in BETTER_AUTH_SECRET
bun run dev                        # builds the web app, migrates local D1, http://localhost:7793
```

Then make yourself an account: `bun run invite -- --name "Your Name"` prints a
registration link; open it and make a passkey (on `localhost`, browsers allow
passkeys over plain HTTP).

| Command               | What                                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| `bun run smoke`       | Own dev server and state; passkeys in headless Chrome; a whole meeting  |
| `bun run invite`      | A registration link: `--name` (new account) or `--device <user id>`     |
| `bun run typecheck`   | Worker types, `tsc`                                                     |
| `bun run auth:schema` | Regenerates better-auth's Drizzle tables and a migration after a change |
| `bun run db:generate` | A migration after changing `src/db/schema.ts`                           |
