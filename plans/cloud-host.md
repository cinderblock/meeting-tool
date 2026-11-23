# Hosting the meeting tool on Cloudflare Workers

Goal: officers can try the Cloudflare host (`apps/cloud`) on the SVDSA Test Account's
workers.dev hostname, signing in with passkeys, and members join with links the check-in
desk hands out.

## Decisions already made

- **Workers, not noook** (user, 2026-11-22: "i thought we designed this to run on workers,
  not my server"). The noook tunnel entry is dropped; it was never applied.
- **SVDSA Test Account, its workers.dev hostname, not isozilla** (user, 2026-11-22).
  Account `4ce5029d216dd48d4516b29665d12e5a` in `wrangler whoami`.
- **Registration links and passkeys, no passwords, no email** (user, 2026-11-22, in
  `plans/meeting-tool.md`).
- **Check-in desk gives each in-person member their own link** (user, 2026-11-22: "instead
  of open signup link, we could have a checkin that gives in person members one link
  each"). Single use, binds to the device that opens it; a new link signs out the old
  device.
- Every Cloudflare resource, secret and deploy needs the user's yes for that change.

## Design

### Accounts (Cloudflare host only)

- better-auth with the `@better-auth/passkey` plugin in passkey-first mode
  (`registration.requireSession: false`). The registration `context` is the link's
  token and the name typed on the page; `resolveUser` checks the link,
  `afterVerification` uses it up (a conditional UPDATE, so two devices can't both
  redeem one link), creates the account if it's new, and applies the link's grant.
  `createSession: true` signs the device in.
- better-auth needs an email per user: accounts get `<id>@users.invalid` (RFC 2606),
  never shown. Officers are keyed by account id, not email.
- **Registration link kinds**: an _invite_ creates an account (or, opened while
  signed in, is accepted by that account) and may grant a meeting role; an _add-device_
  link adds a passkey to an existing account. Chairs issue officer invites; an account
  issues add-device links only for itself; the operator's command (`bun run invite`)
  issues either, which is how the first chair gets in and how a locked-out officer is
  recovered.
- Expiry: invites 7 days, add-device links 15 minutes.

### Members

- `MeetingConfig.joining`: `open` (anyone with the meeting's join page, as today) or
  `links` (only check-in links). Both hosts. Voting already needs credentialing by
  default, so an open joiner can't vote until the desk credentials them.
- **Check-in links**: an officer picks or adds a participant and gets a single-use link
  and QR for them (the participant is credentialed with it). Opening it gives that
  device the participant's member token. Issuing another link for the same participant
  revokes the old one and signs out the devices it gave tokens to.
- Cloud members no longer need an account to join.

## Steps

1. [x] Accounts: passkey plugin, registration-link table, officers by account id,
       register page, sign-in page, invite UI, add-device link, operator command
       (`bun run invite`).
2. [x] Check-in links and `joining` setting, both hosts; desk UI in the officer console
       (Participants: "Check someone in", and "Link" on each person).
3. [x] Tests: the smoke test registers passkeys with a virtual authenticator in headless
       Chrome (55 checks); `apps/server/test/checkin.test.ts`. Full `bun test`, layout
       and slides e2e pass.
4. [~] Deploy to the SVDSA Test Account (current). The `svdsa-test` env is in
   `wrangler.jsonc` (Worker `meeting`, https://meeting.cameron-test-svdsa.workers.dev);
   `wrangler deploy --dry-run --env svdsa-test` builds (531 KiB gzipped). Each step
   below waits for the user's yes:
   1. [ ] User: enable R2 on the SVDSA Test Account (dashboard).
   2. [ ] `wrangler d1 create meeting-cloud` there; its id into `wrangler.jsonc`.
   3. [ ] `wrangler r2 bucket create meeting-decks` there.
   4. [ ] `wrangler secret put BETTER_AUTH_SECRET --env svdsa-test` (random, never printed).
   5. [ ] `wrangler d1 migrations apply meeting-cloud --remote --env svdsa-test`, then
          `wrangler deploy --env svdsa-test`.
   6. [ ] `bun run invite -- --env svdsa-test --name "<the user's name>"`: the first
          chair's registration link, for the user.

## Findings

- `@better-auth/passkey` 1.7.27 supports passkey-first registration: `requireSession`,
  `resolveUser({ ctx, context })`, `afterVerification(...) => { userId }`, and
  `createSession` on verify. `internalAdapter.createUser` keeps a supplied `id`
  (`forceAllowId: true`) and needs a source (`{ method: "registration-link" }`).
- The plugin takes the registration `context` as a GET query parameter, which would put
  the link's token in request logs. The worker's `POST /api/cloud/links/passkey-options`
  forwards it to better-auth in-process instead.
- `registration_link.used_by` can't reference `user`: an invite is used up just before
  its account exists (`D1_ERROR: FOREIGN KEY constraint failed`).
- With a session cookie present, the plugin registers for the session's user and skips
  `resolveUser`, so a signed-in device accepts an invite (`/api/cloud/links/accept`)
  instead of making a passkey.
- Bun's `fs.rmSync` ignores `maxRetries`; workerd holds its state directory for a while
  after being killed (`EBUSY`), so the smoke test retries by hand.
- The SVDSA Test Account's workers.dev subdomain is `cameron-test-svdsa`; it has Workers
  `edit`, `mgmt`, `site`, `stack`, `svdsa-uptime`. R2 isn't enabled there:
  `Please enable R2 through the Cloudflare Dashboard. [code: 10042]`.
- A Worker's custom domain must be in the zone's account, which is why
  `test-meeting-tool.isozilla.com` couldn't serve a Worker in the SVDSA account.
- The free plan's Worker size limit is 3 MiB gzipped; this one is 531 KiB.

## Open questions

1. Deploy from CI (needs the public GitHub repo, meeting-tool question 11) or with
   `wrangler deploy` from here for the test? _Recommendation: `wrangler deploy` for the
   test, Workers Builds once the repo exists._
2. The Worker's name sets the hostname: `meeting` gives
   `meeting.cameron-test-svdsa.workers.dev`. _Recommendation: `meeting`._
