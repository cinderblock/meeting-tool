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
4. [x] Deployed to the SVDSA Test Account, 2026-11-29 10:12 PM PST (2026-11-30 06:12Z),
       with the user's yes for each step: https://meeting.cameron-test-svdsa.workers.dev
       (Worker `meeting`, version `39d70bf7-be07-4bce-98d3-dbe097648d88`).
   1. [x] User enabled R2.
   2. [x] D1 `meeting-cloud` (`923233fa-486c-4389-9169-ea956788381a`, WNAM).
   3. [x] R2 bucket `meeting-decks`.
   4. [x] `BETTER_AUTH_SECRET` (random, never printed).
   5. [x] `0000_init.sql` applied remotely; `wrangler deploy --env svdsa-test`.
   6. [x] The user's registration link (Cameron Tacklind), valid until
          2026-12-06 10:12 PM PST.
   Redeployed master `1f1112d` (with motions), 2026-12-06 2:46 PM PST (22:46Z):
   version `b691865b-b5d8-40a7-845f-129dca5d6eb2`, with the user's yes.
   Redeployed master `fa5a146` (practice runs), 2026-12-06 9:20 PM PST (2026-12-07
   05:20Z): version `315d744d-e841-4060-b3f8-88de631cddaa`, with the user's yes.
   Redeployed master `445b95d` (account API renamed to `/api/accounts`, shared
   `@meeting/accounts`), 2026-12-06 11:36 PM PST (2026-12-07 07:36Z): version
   `d318f9c6-3308-4065-a959-6f2f94ccc2a6`, with the user's yes. No new migrations.
5. [~] The user registered a passkey (2026-12-04). Next: the user's dry run on the live
       site (meeting, display, check-in on an iPhone, stack, motion, vote), then officers.

To redeploy: `bun run build` at the root, then in `apps/cloud`
`bunx wrangler d1 migrations apply meeting-cloud --remote --env svdsa-test` and
`bunx wrangler deploy --env svdsa-test`.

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

1. ~~Deploy from CI or wrangler?~~ Answered: `wrangler deploy` from here for the test
   (user, 2026-11-29); Workers Builds once the public repo exists (meeting-tool Q11).
2. ~~Worker name~~ Answered: `meeting` (user, 2026-11-29: "meeting is fine").
3. Sign in with DSA's Auth0 (`https://dsausa.auth0.com/`) instead of passkeys? (user,
   2026-12-04). Its discovery document is standard OIDC (code + PKCE S256, standard
   claims only, no membership or chapter claim advertised) and has no dynamic client
   registration, so DSA national must create a client for us. better-auth's
   `genericOAuth` plugin takes the discovery URL. _Recommendation: yes once national
   issues a client; ask whether they can add a membership-status claim, which would
   also let members sign in instead of using check-in links. Keep passkeys until then._
