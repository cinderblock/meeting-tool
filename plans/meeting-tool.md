# Meeting tool — plan

Started 2026-10-23 3:00 AM PDT (10:00Z). Status (2026-11-22): **phases 1–2 done, the
desktop app built, and meeting-app combined in: hand counts per room with recounts and
corrections, secret ballots, and a Cloudflare host (`apps/cloud`) running locally.**
Next: the user's shadow run at the next general meeting; for the Cloudflare host, the
user's calls on deploying, a hostname and an email sender.

## Goal

A tool that helps the chair and officers _run_ a deliberative meeting (Robert's Rules or
something close), in a room and online at the same time:

- A **display** — the dashboard everyone in the room and on Zoom watches: agenda, current
  item, what exactly is being voted on, speaking queue, timers, live and final tallies.
  Several layouts.
- **Motions and votes** — what's on the floor _right now_, verbatim; collecting votes
  from in-room and online members; tallying against the right threshold; posting
  results to Slack (or elsewhere).
- **Authentication and authorization** of voters, especially online ones.
- The **progressive stack** — a speaking queue that's easy to join, clearly ordered, and
  that the facilitator can manage per topic.
- **ELMO** ("Enough, Let's Move On") signals.
- **Time tracking** — the meeting overall, agenda items, presentations, breakouts.
- **Breakout sessions**, possibly integrated with Zoom.

Generic enough for any meeting-runner eventually, but built for DSA's needs and
Silicon Valley DSA's specifically.

## Environment / context

- Project dir: `C:\Users\camer\git\svdsa\meeting-tool` (git repo, branch `master`, no
  remote yet).
- Sibling projects in `..\`: `stack` (chapter tech inventory — facts about what the chapter
  runs), `mgmt` (member roster reconciliation tool on Cloudflare Workers + D1 behind
  Access). Their conventions apply here too: **never commit member PII**, **never touch
  live chapter infrastructure**, roles not people in anything published.
- Chapter systems relevant here (from `../stack/app/data/systems.ts`): Slack
  (`siliconvalleydsa.slack.com`), Zoom (paid, two account shards), Fastmail for chapter
  email, Mailjet, `sv-dsa.org` shortlinks including `/vote`, and **OpenSlides listed as
  "considering"**.
- Toolchain: Bun + TypeScript for everything (user standard). Desktop GUI: Electrobun
  (Bun main process, system webview); no Rust anywhere.

## Prior art — read before building

The single most important finding so far: **DSA is already invested in OpenSlides**, and
it covers more of this brief than I first assumed. Full write-up:
[`research/openslides.md`](../research/openslides.md).

- The National Tech Committee (NTC) has offered hosted OpenSlides **free to any chapter or
  national committee since 2024-01-27**, after using it at the 2023 DSA and YDSA
  conventions. `../stack` lists it as "considering" for SV DSA, and California DSA already
  uses it, so our state delegates have seen it.
- It already does most of the speaking-queue and voting mechanics. It **doesn't** do
  automatic progressive ordering, ELMO, a room-appliance mode, QR or walk-in joining
  (walk-in account provisioning was the NTC's biggest pain point), Slack, Zoom
  breakouts, or STV/RCV.
- The NTC's GitHub "forks" are stale mirrors with unfinished STV branches. That's a
  warning about forking it ourselves, not something we can build on.
- Twin Cities DSA (2024) and the NTC's 2023 pilot both say the same thing: the software
  mostly worked, and **onboarding, logins, walk-ins and venue Wi-Fi** decided whether a
  meeting went well.
- Others: OpaVote (widely used by DSA for elections; around $110 per vote at convention
  scale), Loomio (NPC, async), a Philly DSA voting tool, and LibreOrganize.

**What that means for this project.** Forking OpenSlides is the wrong move (see the
research note). The real options, and choosing between them is open question 1:

1. **Standalone.** Our own motions, voting and credentialing. The most work, it
   duplicates where National is heading, and DSA's history of volunteer-built voting tools
   failing under load counts against it.
2. **Complement, standalone.** The stack, ELMO, timers, display and breakouts are ours.
   Formal votes stay in OpenSlides/OpaVote, and we mirror results onto the display by
   hand.
3. **Companion to OpenSlides (new, now my recommendation).** Our tool connects to the
   chapter's NTC-hosted OpenSlides as a client. It reads the agenda, speaker list and
   polls, writes progressive ordering back through OpenSlides' own `speaker.sort` action,
   and adds what OpenSlides lacks (ELMO, the room display, QR join, Slack). It still runs
   standalone when there's no OpenSlides instance. _Whether OpenSlides' client API is
   usable from outside the official client is unverified._ That's the first thing to
   prove.

## Decisions already made (don't re-ask)

- **Roll our own (confirmed by the user, 2026-10-23).** Target: **SV DSA, not National.**
  No coordination with the NTC is planned. OpenSlides compatibility stays file-level
  (phase 6); see `research/openslides.md` → "Compatibility surface". Reasons: yearly
  upstream releases, and the weight of hosting OpenSlides locally.
- **Voting v1 is approve/deny (yes / no / abstain); ranked choice comes later** (user,
  2026-10-23).
- **HTTPS only for phones** (user, 2026-10-23). Phones are never sent to a plain-HTTP
  address. The plan for in-room traffic: local DNS override of the meeting hostname to a
  Caddy proxy holding a real certificate via DNS-01, so in-room phones connect directly
  but still get green HTTPS; online members come through cloudflared on the same name.
- **The desktop app must download, install and manage cloudflared** (user, 2026-10-23).
  Built in the server (`apps/server/src/tunnel.ts`) so the headless box gets it too; the
  Electrobun app will show the host console that drives it.
- **Detect text overflow automatically**, in tests and at runtime (user, 2026-10-23).
- **Electrobun for the GUI, plain Bun when headless, no Tauri** (user, 2026-10-25): we
  write no Rust, so Tauri buys nothing. The desktop app runs the server inside
  Electrobun's Bun main process.
- **Keep Bun for the backend** (user, 2026-10-24: "keep Bun for now"), distributed as
  **one self-contained executable** built with `bun build --compile`, web app embedded.
- **Long lists: the room display fits and hides ("+N more"); personal devices scroll**
  (user, 2026-10-24). Phones and the chair console scroll the stack in place, and it
  scrolls back to the top on a new speaker or after 20 s untouched.
- **Rules of order are configurable**: SV DSA uses its own variants; "official" Robert's
  Rules must remain an option for other organizations eventually (user, 2026-10-24).
- **First real use is a shadow run**: the user will run it alone, alongside the next
  general meeting they attend, not as the meeting's tool of record (user, 2026-10-24).
- **Cloudflare for now: the user's test SV DSA account**; if the chapter adopts the tool
  it moves to a shared account (user, 2026-10-24). Any change in either account is
  still per-change approval.
- **Headless boxes keep the managed-tunnel option**, but are expected to bring their own
  tunnel/worker setup (user, 2026-10-24). That path is `--public-url` with an
  externally run cloudflared; nothing else needed yet.
- **Architecture as proposed** below (Bun/TS server, event log, one web app, a desktop
  shell later). The user said "let's get building" after reading it, with no objection.
- **License: AGPL-3.0-or-later** (user, 2026-11-22: "we're staying AGPL", "let's add
  AGPL to our license"). `LICENSE` is the FSF's text; every package says so. Porting
  code from LibreOffice (MPL-2.0 / LGPLv3+) is fine; keep each file's header.
- **Rules sets per organization** (user, 2026-11-22: "I want this app to not be limited
  to SVDSA... users need to have the ability to easily load their own meeting
  thresholds"). Robert's Rules defaults, edited in a form; a meeting copies its
  organization's set at start and records changes as events. Covers quorum, thresholds
  per motion kind and their basis (cast / present / members), abstentions, secret
  votes, late-arrival admit, two-teller confirmation and member verification (roster
  links, desk, or both: "meeting selects").
- **Cloudflare host sign-in: registration links and passkeys, no passwords** (user,
  2026-11-22). Replaces emailed magic links, so no email sender is needed.
- **Self-hosting is a first-class option** (user, 2026-12-06: "it should support
  passkeys... it would be deployed behind a nginx/caddy https proxy with a letsencrypt
  cert. we should publish some docker containers"). The self-hosted server gets the
  same passkey accounts as the Cloudflare host. Proposed for the image (not yet
  approved): GHCR, built natively for amd64 and arm64 in the public repo's Actions,
  the compiled binary on distroless, provenance and SBOM attestations, a `/data`
  volume, and a Caddy compose example. Needs in the server: a trusted-proxy setting
  (proxy headers are trusted only from loopback today, and a proxy container isn't
  loopback), a way to bootstrap the first officer without the loopback-only host
  console, and a real `/health` (today it returns the web page).
- **Combine with `../meeting-app`** (user, 2026-11-22: "combine it"). That repo, built
  the same day as a Cloudflare-hosted meeting app, becomes `apps/cloud` here, a second
  host for the same core. Its vote record replaces the single hand count. See
  "Combining with meeting-app" below.
- **Answers given to meeting-app, which now apply here** (user, 2026-11-22): speaker
  order is progressive and computed (as built); full Robert's Rules motions, not a
  simplified variant, for the first version; the chair picks secret or named per vote,
  named by default, named ballots changeable until close, secret ballots final.
- **Limits carried over from meeting-app** (user, 2026-11-22): no GitHub repo, push,
  Cloudflare deploy or DNS change without a per-change yes; the name is a working
  title and the user picks the final name and any hostname; don't contact anyone or
  draft messages to send. A Cloudflare-hosted app can't carry a binding vote until it
  has been rehearsed and run alongside a proven method.

From the user's opening brief:

- Runs **on an officer's computer as a desktop app** (the brief said Tauri; replaced by
  Electrobun, below), _or_ on a small dedicated machine
  wired to the big screen. The same software must do both.
- Remote access through **cloudflared**, so the meeting has a public web presence with
  Cloudflare protection in front of it.
- **Startup pairing by QR code**: the management QR is shown once at startup, then a
  _different_ QR is shown for members for the rest of the meeting. There's a secret way
  for an admin to reconnect, or to move the meeting to another computer.
- Generic in design, DSA- and SV DSA-specific in defaults.

## Architecture (as built for phases 1–2)

```
            ┌───────────────────── meeting host (laptop or mini-PC) ─────────────────────┐
            │  Electrobun app (optional; its Bun main process runs the server in-process) │
            │   ├─ display window (fullscreen on chosen monitor)                          │
            │   ├─ host console window (pairing QR, tunnel status, recovery)              │
            │   └─ child process: cloudflared                                             │
            │                                                                             │
            │  meeting-server (Bun + TS)                                                  │
            │   ├─ authoritative state = fold(event log)   ← SQLite (bun:sqlite)         │
            │   ├─ HTTP + WebSocket: pushes state to every client                         │
            │   └─ integrations: Slack, (later) Zoom                                     │
            └────────────────────────────┬────────────────────────────────────────────────┘
                                         │ cloudflared tunnel
                         public hostname, behind Cloudflare
            ┌────────────────┬───────────┴───────────┬──────────────────┐
         /display         /chair                  /m (member)      Zoom screen-share
       (any browser)   (paired devices)          (phones)          of /display
```

Why each piece:

- **One server, written in TypeScript and run on Bun**, compiled with
  `bun build --compile` to a single binary for Windows, Linux x64 and Linux arm64.
  The Electrobun app imports the same server code into its own Bun main process; the
  dedicated box runs the binary headless with the display in kiosk-mode Chromium. One
  language end to end: the clients share the domain logic too (below).
- **Event-sourced core.** Every action (`speaker.added`, `motion.moved`,
  `vote.cast`…) is an append-only event; state is a pure `reduce(state, event)` shared by
  server and clients. That makes these nearly free: undo for the chair ("oops, wrong
  person"), crash recovery (replay the log), **moving to another computer** (copy the log
  file, or replicate it live to a standby), an audit trail of who did what, and generated
  minutes. This mirrors `mgmt`'s "append-only, never overwrite history" rule.
- **The web UI is the only UI.** Display, chair console and member view are routes of
  one React + Vite app. The desktop app only adds native affordances: picking a monitor,
  windows, the pairing screen. No desktop-only features, so the headless box loses
  nothing.
- **Everyone uses the public URL by default, in-room phones included** (see the Wi-Fi
  isolation gotcha below). The LAN address is a fallback. If the internet drops, the
  meeting keeps going on whatever devices can still reach the host.

### Trust model (the hard part)

| Who                    | How they get in                                                                              | Notes                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Host** (the machine) | Physical access                                                                              | Shows the admin pairing QR on its _own_ screen, never on the display layout.                        |
| **Chair / officers**   | Scan the one-time pairing QR on the host screen → device gets a long-lived key               | Roles: chair, secretary, credentials, timekeeper, stack-keeper. Delegable. Every action attributed. |
| **Recovery**           | A recovery code generated at first setup, kept in the chapter password manager (VaultWarden) | Re-pairs from a new device, or adopts an exported event log on a new host.                          |
| **Members**            | The room QR or a shortlink only _opens_ the app. It is **not** a credential.                 | The credential comes from roster verification (open question 3).                                    |
| **Display viewers**    | Read-only, no login                                                                          | Must never show who voted which way on a secret ballot.                                             |

Ballot modes, chosen per vote: **roll call** (named, public), **counted** (names visible
to credentials/secretary only), **secret** (stores _that_ a member voted, separately from
_how_, with no link between them). Be honest in the docs: a "secret" ballot on a server the
chair operates protects against other members, not against whoever operates the server.
Contested officer elections should stay on OpaVote or similar.

**Hybrid tallies:** in-room members may vote on their phones _or_ by placard. The
secretary enters a hand count as an attributed manual tally, which is shown separately
from app votes and summed into the total, so the combined number is always explainable.

### Domain model sketch

- **Meeting** → agenda **items** (with timeboxes) → per-item **stack** and **motions**.
- **Motion stack** (planned as step 2 of `plans/live-meeting-tracker.md`, the
  transcript-driven tracker that needs it) with precedence: main motion, amendment, amendment to the amendment,
  and the privileged/subsidiary motions (previous question at 2/3, table, refer,
  postpone, recess, adjourn). Incidental requests (point of order, point of information,
  clarifying question) jump the speaking stack, with their own badge.
- **Thresholds** as data: majority / two-thirds / unanimous, _of votes cast_ or _of
  members present_. Quorum computed live from credentialed attendance.
- **Progressive stack**: priority tiers configured per meeting (defaults: hasn't spoken
  yet on this item > hasn't spoken today > everyone else; optional, _self-declared_
  priority that is never stored past the meeting or displayed), with chair override
  and a for/against alternation mode for debate.
- **ELMO**: members tap a button; the display shows a count against a threshold the
  chair sets, and the chair decides what to do with it. It isn't a motion.
- **Timers**: meeting clock, per item (planned against actual), per speaker (with a visible
  countdown), presentations, breakouts. Overruns roll up into an "are we behind?"
  indicator.
- **Slides**: built (2026-11-23; `plans/pptx-player.md`). Officers add a PowerPoint deck,
  a PDF or a picture on the console; it's prepared in that browser and played on the
  display with PowerPoint's transitions and animation builds (Collabora Online's
  slideshow engine). The console and the deck's presenter step through it from their
  devices, and every screen follows. Decks attach to agenda items. OpenSlides projects
  only PDF and images and has no presenter remote. Research:
  [`research/pptx-player.md`](../research/pptx-player.md).
- **Breakouts**: groups, a timer, and a "return to main room" broadcast. Zoom integration
  comes later (see findings).

### Implementation decisions (phases 1–2)

- **Monorepo with Bun workspaces**: `packages/core` (pure domain: types, `decide`,
  `reduce`, stack ordering, timer maths), `apps/server` (`Bun.serve`, HTTP + WebSocket,
  `bun:sqlite`), `apps/web` (React + Vite: `/display`, `/chair`, `/join`, `/host`,
  `/pair`). The Electrobun app arrives in phase 5 as `apps/desktop`.
- **Command → events → state.** A client sends a command. The server checks the role,
  then `decide(state, cmd, actor, now)` returns events or an error. The events go to
  SQLite and are folded through `reduce`. Both functions are pure, and `now` is injected
  so tests are deterministic.
- **Per-role views.** The server sends each client `viewFor(state, principal)`, so
  private data (later: ballots, self-declared priority) never leaves the server.
  Full-view snapshots for now; at under 300 clients a few KB each is fine.
- **Clock**: timers are stored as start timestamps plus accumulated time. Clients
  render them live, correcting with a server-time offset sent in every message.
- **One SQLite file per meeting** (`data/meetings/<id>.sqlite`) plus `data/host.sqlite`
  (credentials, the active-meeting pointer). Moving computers means copying the files.
- **Stack ordering is computed, never hand-sorted.** Order is: interrupt kinds first
  (point of order > point of personal privilege > point of information > clarifying
  question), then the configured progressive tiers (default: not yet spoken on this item,
  then fewer speeches on this item, then fewer speeches in the meeting), then request
  time. The chair's only overrides are an explicit, visible "move to next" and "move to
  back", which members can see. Optional for/against alternation for debate. This keeps
  the order explainable to the room, which matters more than flexibility.
- **Self-declared priority** (off by default) is held in server memory only, never in
  the event log. A crash forgets it, which is the right failure.
- **Auth, phase 1 shape**:
  - **Pairing**: a one-time pairing token, shown on `/host`, which answers only
    loopback requests that didn't come through the tunnel. Pairing gives a device a
    random secret; only its hash is stored.
  - **Recovery**: a recovery code created at first run and printed once, which can mint
    new pairing tokens.
  - **Members**: they join with a display name and get a session token.
  - **Transport**: tokens travel in the `Authorization` header and the first WebSocket
    message, never in URLs, and live in the client's `localStorage`. That means no
    cookies, so no CSRF surface.
  - Verification for voting is phase 4.
- **No generic undo.** Each feature gets explicit inverse commands (re-queue, restore,
  reopen), which stay legible in the log.

### Implementation decisions (voting, HTTPS, tunnel, layout)

- **Votes** (`packages/core/src/vote.ts`): one open vote at a time, on a verbatim
  question. Ballots are yes / no / abstain, one per eligible participant, changeable until
  close. Thresholds (majority, two-thirds, unanimous) count against votes cast;
  abstentions are recorded but count neither way; a vote with no yes/no ballots fails.
  `vote.closed` carries the computed result, so replay can never change an announced
  outcome.
- **Eligibility**: `participant.credentialed` by an officer (the credentials desk), or
  the meeting setting `voterEligibility: "anyone"` for informal meetings. Members can't
  credential themselves. This is open question 3's option (b); a roster import can feed
  the same flag later.
- **Who sees what**: while open, everyone sees ballots-in / eligible; officers also see
  the running tally, who hasn't voted, and every ballot. After close, everyone sees the
  result; names are public only for a roll call. Officers can enter a ballot for someone
  without a device (recorded with the officer device's name) and a room hand count, which
  is added to the total and shown separately.
- **No secret ballot yet.** `counted` mode hides names from everyone but officers, and the
  log links voter to choice. A real secret ballot needs ballots stored apart from voters.
- **Slack**: an incoming webhook URL set on the host console (only `hooks.slack.com`
  accepted). Posted on every `vote.closed`: question, totals, threshold. Never names.
- **HTTPS**: the server binds to loopback by default. Join and pairing links use the
  fixed `--public-url` (must be `https://`) or the tunnel's address once connected;
  without one there's no join QR, and only this computer's own browser can pair. Plain
  HTTP from another device is redirected to the HTTPS address; a proxied request marked
  `X-Forwarded-Proto: http` / `cf-visitor` http is redirected to HTTPS.
  `--insecure-lan` restores LAN HTTP for development. The public address is pushed to
  clients (`{t: "public"}`), because a quick tunnel's changes on every start.
- **cloudflared** (`TunnelManager`): finds the newest managed copy in `data/bin/`, else
  one on PATH. Downloads come from GitHub releases and are checked against the SHA-256
  `digest` GitHub publishes per asset; nothing is installed without a digest. Versions
  are kept under their own file names so an update never overwrites a running binary.
  Quick tunnels (no account, random `trycloudflare.com` URL) and named tunnels (token +
  hostname; routing configured in the Cloudflare account, never by us). The token is
  passed in `TUNNEL_TOKEN`, not argv. The process is supervised with backoff, and the
  mode persists, so a restart brings the tunnel back.
- **Single-file binary** (`scripts/build-binary.ts`, `bun run build:binary`): builds the
  web app, generates `build/entry.ts` importing every `apps/web/dist` file
  `with { type: "file" }`, and compiles it with `apps/server/src/cli.ts` for
  windows-x64, linux-x64, linux-arm64, darwin-arm64. The server reads web files through
  a `WebAssets` interface (`apps/server/src/web.ts`): a directory from source, embedded
  files in the binary. The binary keeps `data/` next to itself. About 80 MB each.
- **Scrolling lists** (`apps/web/src/components/ScrollHome.tsx`): a bounded scroll
  region (max `min(60vh, 34rem)`) with a "↑ Top" button when scrolled; resets on
  `resetKey` (the speaker's entry id) or after 20 s without scroll/touch/keys. The
  motion is CSS (user, 2026-10-24: "css animations… no js"): `scroll-behavior: smooth`
  for the glide, and a `linear()`-eased `scroll-settle` keyframe for a small overshoot
  and spring-back once it lands (`[data-landed]`, set on `scrollend`, since CSS can't
  detect the end of a scroll). Both are off under `prefers-reduced-motion`.
- **Layout checks** (`apps/web/src/lib/layoutCheck.ts`): finds text clipped by
  `overflow: hidden`, truncated by ellipsis or line clamp, spilling out of its own box, or
  making the page scroll. Deliberate truncation is opted out with `data-overflow-ok`;
  `data-fit-screen` marks pages (the display) where even scrollable boxes count. Every
  client runs it throttled and reports to the server; the host console lists reports.
  `bun run test:layout` runs it in headless Chrome over every page at projector, laptop
  and phone sizes with stress data (80-character unbroken names, the 2000-character
  maximum motion, 24 people on the stack, a full roll call).

### Desktop app (Electrobun, phase 5; started 2026-10-25)

The user will run it on their own laptop at the next meeting (user, 2026-10-25).

- **`apps/desktop`**, an Electrobun 2.x app (Bun main process, the system webview:
  WebView2 on Windows). Its main process imports `startServer` directly: one process,
  no sidecar. Built with the `electrobun` npm bootstrap pinned in `bun.lock`, which
  fetches the matching Hutch toolchain and SDK into `.hutch/` (gitignored).
- **Windows:** the host console (`/host`) opens at start; closing it quits the app. The
  display (`/display`) goes where the host console says: fullscreen on a chosen
  monitor, in an ordinary window (for sharing on Zoom), or nowhere. The choice is
  remembered in host settings and restored on the next start if that monitor is
  still there.
- **The server stays desktop-agnostic.** `startServer` takes an optional `screens`
  control (list monitors, show the display on one); `HostInfo.screens` is `null`
  without it, so the headless binary and a plain browser show the old "Open the
  display" link instead. No desktop-only meeting features.
- **Links** from the host console: external `https://` links open in the system
  browser; other local pages open in a new app window, never replacing the console.
- **Data** lives in the platform's per-user app data folder (Electrobun
  `Utils.paths.userData`), not next to the executable, since an installed app's own
  folder may not be writable. The host console shows where.
- **Port:** always 7790, since a named tunnel is configured in Cloudflare against it. If
  it's taken, the app says so (another copy, or the dev server) and quits. The
  self-test uses 7792.
- **Self-test** (`MEETING_SELF_TEST=1`, run by `bun run test:desktop`): a throwaway
  data folder, then every display choice on every real monitor, Esc, an unplugged
  screen, and the pairing link, driven through `executeJavascript` and the host API.
  Exits 0 or 1. The user can run it on the meeting laptop beforehand.

### Combining with meeting-app (started 2026-11-22)

`../meeting-app` (commits `99e697a`, `209a52d`, plan `../meeting-app/plans/meeting-app.md`)
was a Cloudflare app for chapter meetings of 50–100 voters: one Durable Object per
meeting, D1, better-auth magic-link accounts, and a vote record built for hand counts.
Its history stays in that repo, archived; the code moves here in three steps, each
committed with every check passing.

1. **The vote record, in core** (done, with the web UI: per-room counts, recounts,
   corrections and count history on the chair console; method and room per
   participant; a Rooms setting; members told when they vote by hand). Replaces `vote.hand_count`'s single,
   overwritable tally:
   - **Check-in method**: each participant votes on a device or by hand, in a room
     (`MeetingConfig.rooms`, default "Main room"); remote participants vote on a device.
     Set by an officer (`participant.set_voting`).
   - **A vote freezes who may vote, and how, when it opens** (`vote.opened` carries the
     snapshot). Hand voters can't cast in the app, so nobody is counted twice; a method
     change mid-vote applies to the next one.
   - **Hand-count entries are appended, never edited**: room, `tally` (adds to the
     result, at most that room's hand voters) or `check` (a comparison count, at most
     everyone in the room), who, when, and a note. A recount supersedes the room's
     current entry and needs a note. After close, only the chair can enter one, and it
     appends a `vote.result_revised` so the announced result and every correction stay
     on record.
   - **Secret ballots** (mode `secret`): the log records _that_ someone voted; the
     choice goes to a separate table with a random key and no voter or time, applied
     to the tally on load. Secret ballots are final; named ones change until close.
     Nobody sees a secret vote's running tally.
   - The result shows each source (app; hand per room; checks beside them) and the
     total. The log export includes secret choices only as an unordered list.
   - Event shapes for votes change in place: no meeting of record exists yet (the
     shadow run hasn't happened), so dev logs from before this may not replay.
2. **One meeting engine behind a store seam, in core** (done: `MeetingEngine` and
   `EventStore` in `packages/core/src/engine.ts`; the server's `SqliteEventStore`;
   the Hub keeps sockets and host concerns only): `decide` → durable append →
   `reduce`, per-role views and the self-priority memory, behind an `EventStore`
   interface (`load`, atomic `append` of events plus secret ballots). Backends: the
   server's `bun:sqlite` file, and the Durable Object's SQLite.
3. **`apps/cloud`** (done locally; smoke test passes, 35 checks): a Worker serving `apps/web`'s build as static assets, one Durable
   Object per meeting (WebSocket hibernation), D1 for accounts and the meetings index,
   better-auth magic links. Same wire protocol (`hello`/`welcome`/`view`/`result`); a
   signed-in account maps to an officer role or a participant. Developed and tested
   with `wrangler dev` only; nothing deployed without the user's yes.

   As built: pages, API and socket under `/m/<id>/` (the web app reads its base from
   the path, `apps/web/src/lib/base.ts`); `/meetings` to sign in, list, create, and
   manage officers by email (D1 `meeting_officer`). An officer's account earns a
   device token at `/m/<id>/api/pair`, a member's account joins once (one account,
   one participant), and the socket protocol is unchanged. Port 7793.

Carried over and done: the open questions (12–17 below), the smoke test. Still to
carry over: teller and check-in-desk roles (meeting-app had chair/teller/check-in;
here officers are chair or facilitator, and any officer enters hand counts).

### Build order (proposed)

1. **Foundations**: the event log and reducer with tests, the server with WebSocket
   sync, and display/chair/member skeletons, all running in a browser on one machine.
2. **Stack, agenda and timers**: usable at a real meeting with **no voting at all**.
   This is the low-risk first deployment and earns trust before votes depend on it.
3. **Display layouts**: big-screen and Zoom-share layouts, high contrast and
   readable from the back of the room.
4. **Credentialing and voting**: roster import, member verification, quorum, motions,
   thresholds, hybrid tally, results posted to Slack.
5. **Desktop app (Electrobun) and tunnel**: windows, monitor picking, the pairing QR, recovery
   code, moving between hosts, headless-box mode.
6. **OpenSlides compatibility**: CSV import/export first, then a whole-meeting JSON
   translator pinned to one OpenSlides migration index.
7. **Later**: Zoom integration and breakouts, a minutes/report export, rule-set
   configuration for other organizations.

## Findings / gotchas

- **Electrobun 2.x isn't on npm.** The `electrobun` package (2.0.5) is a bootstrap
  that downloads the Hutch toolchain; `electrobun prepare` projects the SDK into
  `apps/desktop/.hutch/devkit` (imports resolve there through `tsconfig` paths; the
  package's own module just throws "Electrobun 2.x APIs come from the Hutch devkit").
  The app ships its own Bun (1.4.4 with 2.0.5); `bun:sqlite` works in it.
- **WebView2 opens `target="_blank"` links in a bare popup** that outlives the app
  (an orphan `msedgewebview2` window titled "Meeting" was still open after quitting).
  Electrobun only emits `new-window-open` for Ctrl/Cmd-clicks (its preload,
  `preload/events.ts`), and `BrowserView.on`'s type doesn't list the event. Fix: our
  preload turns a plain click on such a link into a synthetic Ctrl-click, and we
  listen on the emitter as `new-window-open-<webview id>` (`apps/desktop/src/windows.ts`).
- **Electrobun starts WebView2 with `--disable-web-security --allow-insecure-localhost`**
  (seen in the `msedgewebview2` command line). Acceptable only because app windows load
  nothing but our own localhost pages; public links go to the system browser. Keep it
  that way.
- **No outside automation of the app's webviews on Windows:**
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port` is ignored (Electrobun
  passes its own arguments; `chromiumFlags` is CEF-only), and UI Automation finds no
  links inside the window. Hence the in-app self-test using `executeJavascript`.
- **Don't click by screen position to test.** `SetForegroundWindow` from a background
  process is refused, so one test click landed on another app's window (T3 Code)
  instead of the console.
- **Formatting `apps/desktop` also reformatted the downloaded SDK** in `.hutch/`;
  `.oxfmtrc.json` now ignores it (and the build folders). Re-run `electrobun prepare`
  after deleting `.hutch/` if that happens again.
- **CI desktop builds (2026-12-08):** Linux needs `libgtk-3-0 libwebkit2gtk-4.1-0
  libayatana-appindicator3-1 librsvg2-2` ("Electrobun cannot start because Linux desktop
  runtime libraries are missing … libayatana-appindicator3.so.1"), and fullscreen under
  Xvfb needs a window manager (openbox; without one, "FAIL shows it fullscreen on screen
  1"). macOS names its image `macos-<arch>-SVDSAMeeting.dmg` (no `-Setup`) next to the
  update tarball. macOS ARM runners can sit unassigned ("not acquired by Runner … capacity
  constraints"); the job is cancelled after 15 minutes and just needs a re-run.
- **Release build (Windows, 2026-10-25):** `bun run build:desktop` makes
  `apps/desktop/artifacts/win-x64-SVDSAMeeting-Setup.zip` (47 MB: `SV DSA Meeting-Setup.exe`
  plus the compressed app) and an update bundle; compression alone took 73 s. The
  installer is unsigned, so SmartScreen will warn. Builds are per-OS: Electrobun's docs
  say "Hutch builds for the operating system and architecture on which it is running",
  so macOS and ARM desktop builds need a native machine or CI runner.
- **The Windows installer, tried on noook (2026-10-25):** `SV DSA Meeting-Setup.exe`
  (run beside its `.installer` folder) installs per-user, no admin, to
  `%LOCALAPPDATA%\org.sv-dsa.meeting-tool\stable\app`, adds Desktop and Start-menu
  shortcuts and an HKCU uninstall entry, and doesn't launch the app. Run from a shell, it
  stayed open after "Installation completed successfully" until killed (a double-click
  is unaffected). The installed app passed the self-test. `uninstall.exe` with no
  arguments does nothing; `--uninstall [--quiet]` (what Settings → Apps runs) removes
  it. **Meeting data survives** both uninstalling and installing over an existing copy
  (checked with a marker file in `stable\data`). Uninstalled again afterwards.
- **Linux desktop build in WSL works** (Ubuntu 24.04, Bun installed in the WSL user's
  `~/.bun`): `linux-x64-SVDSAMeeting-Setup.tar.gz`, 49 MB. Built in a clone under
  `~/build/meeting-tool` so its `.hutch/` (Linux SDK) doesn't fight the Windows one. Not
  run: WSL has no `libwebkit2gtk-4.1`.
- **Monitor ids and order:** Electrobun's display ids are OS handles (65624, 131073…),
  and its order isn't the desk's, so the console numbers screens left to right by
  their bounds. Sizes shown are bounds × scale factor (real pixels).

- **Secret ballots and Durable Object point-in-time recovery** (from meeting-app):
  a DO's SQLite keeps 30 days of point-in-time recovery, so someone with access to
  the Cloudflare account could step through states and match each new
  `secret_ballot` row to the `vote.secret_cast` beside it. The random key only hides
  order from a single snapshot. Fine for "not visible to other members"; not for
  contested elections (question 12).
- **Wrangler types without `.dev.vars`:** `secrets.required` in `wrangler.jsonc`
  declares `BETTER_AUTH_SECRET` for type generation, and `wrangler types
  --strict-vars=false` types vars as `string` (otherwise `DEV_PRINT_MAGIC_LINKS:
  "false"` becomes a literal type that `=== "true"` can't match).
- **Not tested yet on Cloudflare:** a Durable Object hibernating and waking with
  sockets open (workerd locally doesn't evict), and real phones against it.

- **Python on this machine defaults to cp1252.** `open()` without `encoding=` fails on
  UTF-8 files containing `─` (seen on `apps/server/src/main.ts`, "UnicodeDecodeError:
  'charmap' codec can't decode byte 0x90"). Always use `python -X utf8` or
  `encoding="utf-8"`. Earlier edits round-tripped byte-for-byte; I verified every file
  is still valid UTF-8.
- **`bun --watch` ignores files outside the cwd's project.** Run from `apps/server`, it
  printed "File …packages/core/src/… is not in the project directory and will not be
  watched". Fix: the server's dev script `cd`s to the repo root first.
- **LAN address choice:** this machine has 13 IPv4 interfaces (Tailscale CGNAT
  `100.64.x`, Hyper-V switches, link-local). The first one listed was `100.64.0.1`,
  which phones can't reach. `lanUrls()` now ranks `192.168/16` first, then 10/8, then
  172.16/12, then CGNAT last, and drops link-local. Still a guess: `--public-url` is the
  real answer.
- **TypeScript 7 (the native port) works** for `tsc -p` here. Call it as
  `bun x tsc`; bare `npx tsc` hits npm's "not the tsc command you are looking for".
- **oxfmt also formats Markdown** (it realigns tables). That's expected.
- **The display's type scale:** sizing everything in `em` off
  `font-size: min(1.55vw, 2.75vh)` works. The first pass overflowed the speaker panel at
  1080p (name and pronouns wrapping at 3.2em); the speaker panel is now a two-column grid
  with the clock on the right.

- **Venue Wi-Fi usually isolates clients.** Phones on guest/venue networks often can't
  reach a laptop on the same network, so "join on the local Wi-Fi" can't be the primary
  path. Primary: the public tunnel URL. Option for the dedicated box: run its own hotspot.
  _(General knowledge, not yet tested at our venue.)_
- **Cloudflare Access can't front member voting at a general meeting.** The free Zero Trust
  tier is 50 seats (`mgmt` relies on that limit), and a general meeting can exceed that.
  Access may still suit the _chair_ paths. Member auth has to be app-level.
- **A room QR code is not proof of presence.** It gets photographed and posted to
  Slack. It may only open the app; eligibility has to come from somewhere else.
- **Infrastructure rules apply.** A named tunnel on a real hostname needs a Cloudflare
  account and DNS. The chapter's account is off-limits (sibling-project convention), and
  any change to the user's own Cloudflare needs per-change approval through the `ops`
  repo. Development can use `cloudflared` _quick tunnels_ (`trycloudflare.com`), which
  have a random URL, no account and no Access.
- **Zoom breakouts:** my understanding, _unverified_, is that the REST API can only
  pre-assign breakout rooms when a meeting is created or updated. Live control from
  outside the Zoom client likely needs a Zoom App or the Meeting SDK, running as host.
  Research this before promising it.
- **The chapter website currently 302s to Linktree** (`siliconvalleydsa.org/` and
  `/bylaws/` both redirect to `linktr.ee/siliconvalleydsa`, seen 2026-10-23 3:00 AM PDT
  (10:00Z)). So I couldn't read the bylaws (quorum, thresholds, remote voting rules)
  there. Not this project's problem to chase, but `../stack` may want to know.
- **Embedded files lose their names** in a compiled Bun binary, so `Bun.file(embedded)`
  can't infer a MIME type from it. `embeddedAssets` types each file by its URL path
  instead (`Bun.file(urlPath).type` works without the file existing). Verified with the
  Windows binary (JS `text/javascript`, fonts `font/woff2`) and the Linux x64 binary
  under WSL.
- **Cross-compiling needs no extra setup**: `--target=bun-linux-arm64` downloaded that
  runtime on first use (6 s) from this Windows machine.
- **The layout suite is slow under load**: with another project's server busy on this
  machine, 6 of 23 tests hit the 60 s per-test timeout (each launches its own Chrome
  per viewport). Raised to 120 s. In isolation the new scroll test plus the vote tap
  test took 49 s including setup.
- **Headless Chrome turns smooth scrolling off**, and Playwright's fake clock
  (`page.clock.install()`) freezes `requestAnimationFrame` too. Sampling the list
  without either showed `scrollTop` 958 → 0 within one frame. With
  `--enable-smooth-scrolling` (now in the test launcher): a ~550 ms ease-out glide,
  then a 10 px overshoot peaking ~100 ms after landing, a 0.7 px rebound, still by
  ~1.15 s.
- **The bylaws aren't in the connected Google Drive.** Searched 2026-10-24 for titles
  containing "bylaws" / "standing rules" and for SV DSA documents mentioning bylaws or
  quorum: nothing. They're likely in a chapter Drive this account can't see.
- **Self-declared progressive-stack categories are sensitive data.** If the tool collects
  them at all, they stay in memory for the meeting and are never shown on the display or
  written to the log.

## Progress log

- [x] Surveyed sibling projects and chapter systems (`../stack`, `../mgmt`)
- [x] Prior-art survey (OpenSlides, Twin Cities DSA experience, OpaVote, Philly tool)
- [x] `git init` (`master`), this plan, README
- [x] OpenSlides deep-dive: adopters, codebase, NTC forks, feature coverage
      (`research/openslides.md`)
- [x] Checked OpenSlides slide handling and its import/export formats (`research/openslides.md`)
- [x] PPTX player investigation (2026-11-22): prior art, approach, a timing-tree
      prototype and a PowerPoint-made test deck (`research/pptx-player.md`)
- [x] Slides built (2026-11-23): PowerPoint with transitions and builds, PDFs, pictures;
      console and presenter-phone control on both hosts (`plans/pptx-player.md`)
- [x] Q1 answered: roll our own, SV DSA only
- [x] Phase 1: foundations. Core domain (`b294afa`), server (`093c2b0`), web app (`65a53fc`).
      34 tests: core rules plus server end-to-end over real HTTP and WebSockets.
- [x] Phase 2: stack, agenda, timers, ELMO. Walked through in a real browser with seeded
      data: host pairing, a chair console at 1440px, the display at 1920×1080 (floor and
      agenda layouts, light and dark), and the member flow on an iPhone 12 Pro viewport.
- [~] Phase 3: display layouts. Floor, stack, agenda and message layouts exist. Still to
  do: test on a real projector, a layout for breakouts, and an overrun warning on the
  agenda layout.
- [~] Phase 4: credentialing and voting. Done: yes/no/abstain votes, officer
  credentialing, thresholds, roll call vs counted, ballots entered by officers, room hand
  counts, Slack results. Still to do: roster import and verification (open question 3),
  quorum (question 4), a motion stack (amendments, previous question), secret ballots,
  ranked choice.
- [~] Phase 5: desktop app and tunnel. Done in the server: cloudflared download with
  digest check, quick and named tunnels, supervision, HTTPS-only links. The Electrobun app
  with monitor picking and the headless binary are done (below). Still to do: a real quick-tunnel run (not done: it publishes the app, so it's the user's call), the
  Caddy/local-DNS path.
- [x] Layout-overflow detection: live reports to the host console, `bun run test:layout`.
- [x] Scrolling stack on phones and the chair console, back to top on new speaker/idle
      (e2e test with Playwright's fake clock).
- [x] Single-file binary: built for Windows x64 (run and checked), Linux x64 (run under
      WSL), Linux arm64 (built, not run). darwin-arm64 not tried.
- [x] Desktop app in Electrobun, `apps/desktop` (2026-10-25): server in-process, host
      console window, display on any monitor / a window / off, remembered, Esc,
      links to new windows or the system browser, self-test passing on this
      machine's three monitors (Windows 11). Release build: see findings.
- [ ] The desktop app on camtop (Windows; user, 2026-10-25). Installer in
      `release/<version>/`; camtop wasn't on the VPN to copy it to.
- [x] `bun run release`: server binaries for six platforms, the Windows desktop
      installer, the Linux x64 one via WSL, `SHA256SUMS`.
- [x] macOS and ARM desktop builds (open question 11): `.github/workflows/desktop.yml`
      builds and self-tests on six runners (win/linux/macos × x64/arm64, free on the
      public repo); all six green on 2026-12-08 4:52 PM PST (2026-12-09 00:52Z),
      [run 48197657745](https://github.com/cinderblock/meeting-tool/actions/runs/48197657745).
      Installers are run artifacts; a `v*` tag attaches them to the release (untested
      until the next tag).
- [x] Combined with meeting-app (2026-11-22): the vote record (hand counts per room,
      recounts, corrections, secret ballots) in core, one `MeetingEngine` behind an
      `EventStore` seam, and `apps/cloud` running locally under `wrangler dev`.
- [~] Cloudflare host (the Workers build is the one to host; user, 2026-11-22: "i thought
  we designed this to run on workers, not my server"; the noook tunnel idea is
  dropped). Passkey accounts from registration links are built (2026-11-22); deploying
  to the SVDSA Test Account is staged step by step in `plans/cloud-host.md`. Then
  teller/check-in roles, hibernation, phone testing.
- [x] Check-in desk links (user, 2026-11-22; built 2026-11-22, both hosts): the desk
      issues each in-person member their own single-use join link or QR, instead of an
      open sign-up link. It binds to the first device that opens it, so nobody joins
      twice; issuing a new one signs out the old device. `joining: "links"` turns the
      open join page off.
- [ ] Shadow-run readiness for the next general meeting: one person driving chair,
      stack and display from one laptop.
- [ ] Rule-set configuration: SV DSA variant vs RONR (needs the chapter's rules).
- [ ] Phase 6: OpenSlides compatibility (CSV, then meeting JSON)
- [ ] Phase 7: Zoom, breakouts, minutes, generic rule sets

## Open questions for the user

1. ~~Roll our own?~~ Answered 2026-10-23: yes, for SV DSA, not National.
2. ~~Architecture~~ Answered: Bun/TS server, event-sourced core, the binary headless on
   a dedicated box, Electrobun for the GUI (question 10).
3. ~~Member verification~~ Answered 2026-11-22: "all options are supported. meeting
   selects". Original (user, 2026-10-24: a big question; needs chapter
   input): (a) a roster plus an emailed magic link before
   the meeting, (b) a credentials desk approving people by name in the room and on Zoom,
   or (c) both. Where would a roster come from: an export from `mgmt`, or National's
   list? _Recommendation: (c), with (b) only as the fallback for walk-ins._
4. **Bylaws** (user, 2026-11-22: "google drive", and the app must not be limited to SV
   DSA: organizations load their own thresholds; see Decisions → rules sets). Searched
   both Drives 2026-11-22: only amendment drafts in
   [Bylaws Cmte Drafts](https://drive.google.com/drive/folders/1QgLsxRWenh09qVPmT5VDeeq6KRK-QVZp)
   and the 2017 text; no consolidated current copy. Thresholds seen: bylaw amendments
   2/3 of the chapter, resolutions simple majority, a late resolution onto the agenda
   2/3 "of the membership present", recall 2/3 with 14 days' notice (Art. XV §3, XV §2,
   IX §2). Original: where can I read the current chapter bylaws and any standing rules
   (quorum, remote participation, voting thresholds, whether "members present" includes
   Zoom)? The website currently redirects to Linktree.
5. ~~Rules of order~~ Answered: chapter variants for SV DSA, RONR as an option for
   others. Still need the variants themselves (with question 4). Original: strict Robert's Rules (RONR 12th ed.), or a simplified chapter
   variant? Is progressive stack written into any standing rule, and with which
   priorities?
6. ~~First real meeting~~ Answered: a shadow run by the user at the next general
   meeting they attend. Original: is there a target date or meeting type (general meeting,
   steering, working group) to aim phase 2 at?
7. ~~Hostname~~ Answered: the user's test SV DSA Cloudflare account for now, on its
   workers.dev hostname, not isozilla (user, 2026-11-22: "we can set it up on svdsa
   account and use that worker domain and not use isozilla"). The Worker's name is
   still the user's pick; see `plans/cloud-host.md`. Original: when it's time, whose Cloudflare account and which domain carries the
   tunnel? A sub-domain of the user's own domain while piloting? (Needs explicit
   approval when it comes up; not now.)

8. ~~Bun or Rust~~ Answered 2026-10-24: keep Bun, ship one binary. Original: Asked 2026-10-23. My recommendation: keep Bun/TS
   (reasons in the reply of that date, and under Architecture above). If Rust, the
   server moves into the Tauri process and the headless box runs a Tauri-less Rust
   binary; the web clients keep TS types generated from Rust (ts-rs or specta).
9. **First quick-tunnel run**: user, 2026-11-29: "sure". Run 2026-11-29 10:15 PM PST
   from a throwaway data folder on port 7795: connected, `/join` served over the
   `trycloudflare.com` address. The managed-download step failed (`EPROTO: The TLS
   handshake failed`), so it used the installed cloudflared 2026.11.2. The phone
   test over the tunnel was dropped (user, 2026-12-04: "aren't we hosting this on
   cloudflare?"); phones get tested on the deployed site (`plans/cloud-host.md` step 5).
10. ~~Desktop shell~~ Answered 2026-10-25: "Use Electrobun if we want a gui. bun if it's
    headless. no tauri since we're not running any rust." Original: (asked 2026-10-24 after the user's "tauri is wrapping binary? what
    happened to Bun?"): Bun stays the whole server either way; the question is only what
    gives the officer's laptop a window. (a) Tauri (Rust shell, system webview, the
    Bun binary as a sidecar: two executables, about 90 MB); (b) no shell: the binary
    opens the host console in the officer's browser and puts the display on the chosen
    monitor with the browser's Window Management API (Chromium only); (c) a Bun-native
    shell such as Electrobun (one language, younger project, not yet evaluated).
    _Recommendation: (b) now, since it keeps one file and works the same on the headless
    box; revisit (a) or (c) only if the shadow run shows a real need for a tray icon,
    autostart or a native installer._

11. **macOS and ARM desktop builds** (asked 2026-10-25, after "make all the builds"):
    Electrobun can't cross-compile them. Either a GitHub repo with Actions runners per
    OS (creating the repo is outward-facing, so it needs your go-ahead: which account,
    private?), or build on a Mac you have. User, 2026-11-22: "we should be able to build
    in public". User, 2026-11-29: "cinderblock/meeting-tool is fine for now". Created
    public at https://github.com/cinderblock/meeting-tool and `master` pushed, after a
    history sweep (no secrets, member data or business content; the two Drive links in
    the plan point at private docs). Each push still needs a yes. 2026-12-08: the
    Desktop app workflow is written and committed locally; pushing it starts its first
    run (free: public repo, standard runners).

Carried over from meeting-app (asked there 2026-11-22, not yet answered; mostly for the
chapter: chair, Steering, bylaws). Quorum is question 4 above.

12. **Which votes must be secret** (user, 2026-11-22: "Check bylaws"). Found so far
    (amendment excerpts in Drive, not the consolidated text): officer and delegate
    **elections are secret, online, preferential, open at least 72 hours**, counted
    within 24 hours (Art. IV §1, as amended by the
    [2026 BA for Election Compliance](https://docs.google.com/document/d/1vQkLug_FCxfNisyGFdmKAyzctg3IaCFcQwL5ttE_yXA/edit)).
    Nothing else seen requires secrecy. Still need the full current bylaws.
13. ~~Ranked-choice~~ Answered 2026-11-29: "DSA generally approves of ranked choice
    voting. many votes are simple up/down issues that don't need it. but the tool
    should support ranked choice". Earlier, 2026-11-22: "Yes". The bylaws
    name the methods: proportional elections (Art. VI §1, competitive and
    non-competitive) and **Condorcet** for Chair/Co-Chair (Art. VI §2, one co-chair must
    not be a man). These are asynchronous 72-hour online ballots, not in-meeting votes:
    a separate elections feature.
14. ~~Abstentions~~ Answered 2026-11-22: "abstain votes are counted". Tellers count
    abstentions by hand; whether they count toward a threshold is the rules set's
    threshold basis.
15. ~~Late arrivals~~ Answered 2026-11-22: "sounds good, or at least configurable". An
    attributed officer "admit to this vote"; a rules-set setting.
16. ~~Two tellers~~ Answered 2026-11-22: optional, off by default (rules-set setting).
17. ~~Sign-in email sender~~ Answered 2026-11-22: "I'd rather move to registration
    links and passkeys. no traditional password support". Replaces magic links on the
    Cloudflare host; see Decisions.

## Things not to do

- Don't commit member PII: no real rosters in fixtures, seeds or tests.
- Don't touch chapter infrastructure (Cloudflare, Zoom account settings, Slack app
  installs) without explicit per-change approval.
- Don't treat a room QR or the shortlink as a voting credential.
- Don't show individual votes on the display for anything except roll-call votes.
- Don't build desktop-only features. The headless box must be a full peer.
- Don't bring in Tauri or any Rust: the user ruled it out (2026-10-25).
- Don't load anything but our own localhost pages in desktop app windows: Electrobun
  turns off WebView2's web security. Public links go to the system browser.
- Don't promise live Zoom breakout control until it's been verified.
- Don't send phones to plain-HTTP addresses, and don't bind to `0.0.0.0` by default.
- Don't put the tunnel token in argv or any API response.
- Don't post names to Slack, even for roll calls.
- Don't fork OpenSlides. The NTC's own forks show how that goes (see the research note).
