# Meeting tool — plan

Started 2026-10-23 3:00 AM PDT (10:00Z). Status: **design, awaiting answers to the open
questions below before any code is written.**

## Goal

A tool that helps the chair and officers *run* a deliberative meeting (Robert's Rules or
something close), in a room and online at the same time:

- A **display** — the dashboard everyone in the room and on Zoom watches: agenda, current
  item, what exactly is being voted on, speaking queue, timers, live and final tallies.
  Several layouts.
- **Motions and votes** — what's on the floor *right now*, verbatim; collecting votes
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
- Toolchain: Bun + TypeScript for everything JS (user standard); Tauri v2 for the
  desktop shell.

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
   standalone when there's no OpenSlides instance. *Whether OpenSlides' client API is
   usable from outside the official client is unverified.* That's the first thing to
   prove.

## Decisions already made (don't re-ask)

- **Leaning (user, 2026-10-23): roll our own outright**, with an OpenSlides
  compatibility or translation layer. Reasons given: yearly upstream releases, and the
  weight of hosting OpenSlides locally, are non-starters. Not yet final; confirm before
  building phase 4 (voting). The compatibility plan is in `research/openslides.md` →
  "Compatibility surface".

From the user's opening brief:

- Runs **on an officer's computer as a Tauri app**, *or* on a small dedicated machine
  wired to the big screen. The same software must do both.
- Remote access through **cloudflared**, so the meeting has a public web presence with
  Cloudflare protection in front of it.
- **Startup pairing by QR code**: the management QR is shown once at startup, then a
  *different* QR is shown for members for the rest of the meeting. There's a secret way
  for an admin to reconnect, or to move the meeting to another computer.
- Generic in design, DSA- and SV DSA-specific in defaults.

## Proposed architecture (recommendation — not yet approved)

```
            ┌───────────────────── meeting host (laptop or mini-PC) ─────────────────────┐
            │  Tauri shell (optional)                                                     │
            │   ├─ display window (fullscreen on chosen monitor)                          │
            │   ├─ host console window (pairing QR, tunnel status, recovery)              │
            │   └─ sidecars: meeting-server (Bun binary), cloudflared                     │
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
  Tauri runs it as a sidecar; the dedicated box runs the same binary headless with the
  display in kiosk-mode Chromium. Writing the core in Rust inside Tauri instead would split
  the domain logic across two languages, and the clients need that logic too (below).
- **Event-sourced core.** Every action (`speaker.added`, `motion.moved`,
  `vote.cast`…) is an append-only event; state is a pure `reduce(state, event)` shared by
  server and clients. That makes these nearly free: undo for the chair ("oops, wrong
  person"), crash recovery (replay the log), **moving to another computer** (copy the log
  file, or replicate it live to a standby), an audit trail of who did what, and generated
  minutes. This mirrors `mgmt`'s "append-only, never overwrite history" rule.
- **The web UI is the only UI.** Display, chair console and member view are routes of
  one React + Vite app. Tauri only adds native affordances: picking a monitor, launching
  cloudflared, the pairing screen. No Tauri-only features, so the headless box loses
  nothing.
- **Everyone uses the public URL by default, in-room phones included** (see the Wi-Fi
  isolation gotcha below). The LAN address is a fallback. If the internet drops, the
  meeting keeps going on whatever devices can still reach the host.

### Trust model (the hard part)

| Who | How they get in | Notes |
| --- | --- | --- |
| **Host** (the machine) | Physical access | Shows the admin pairing QR on its *own* screen, never on the display layout. |
| **Chair / officers** | Scan the one-time pairing QR on the host screen → device gets a long-lived key | Roles: chair, secretary, credentials, timekeeper, stack-keeper. Delegable. Every action attributed. |
| **Recovery** | A recovery code generated at first setup, kept in the chapter password manager (VaultWarden) | Re-pairs from a new device, or adopts an exported event log on a new host. |
| **Members** | The room QR or a shortlink only *opens* the app. It is **not** a credential. | The credential comes from roster verification (open question 3). |
| **Display viewers** | Read-only, no login | Must never show who voted which way on a secret ballot. |

Ballot modes, chosen per vote: **roll call** (named, public), **counted** (names visible
to credentials/secretary only), **secret** (stores *that* a member voted, separately from
*how*, with no link between them). Be honest in the docs: a "secret" ballot on a server the
chair operates protects against other members, not against whoever operates the server.
Contested officer elections should stay on OpaVote or similar.

**Hybrid tallies:** in-room members may vote on their phones *or* by placard. The
secretary enters a hand count as an attributed manual tally, which is shown separately
from app votes and summed into the total, so the combined number is always explainable.

### Domain model sketch

- **Meeting** → agenda **items** (with timeboxes) → per-item **stack** and **motions**.
- **Motion stack** with precedence: main motion, amendment, amendment to the amendment,
  and the privileged/subsidiary motions (previous question at 2/3, table, refer,
  postpone, recess, adjourn). Incidental requests (point of order, point of information,
  clarifying question) jump the speaking stack, with their own badge.
- **Thresholds** as data: majority / two-thirds / unanimous, *of votes cast* or *of
  members present*. Quorum computed live from credentialed attendance.
- **Progressive stack**: priority tiers configured per meeting (defaults: hasn't spoken
  yet on this item > hasn't spoken today > everyone else; optional, *self-declared*
  priority that is never stored past the meeting or displayed), with chair override
  and a for/against alternation mode for debate.
- **ELMO**: members tap a button; the display shows a count against a threshold the
  chair sets, and the chair decides what to do with it. It isn't a motion.
- **Timers**: meeting clock, per item (planned against actual), per speaker (with a visible
  countdown), presentations, breakouts. Overruns roll up into an "are we behind?"
  indicator.
- **Slides**: presenters upload a deck ahead of time or at the door (PDF and images;
  PPTX/ODP converted to PDF on the host with LibreOffice headless if it's installed;
  Google Slides via its PDF export link). The display renders it with pdf.js. The
  presenter advances from their own phone, the chair can take control, and a
  presentation timer runs on the display. Decks attach to agenda items. OpenSlides
  projects only PDF and images and has no presenter remote.
- **Breakouts**: groups, a timer, and a "return to main room" broadcast. Zoom integration
  comes later (see findings).

### Build order (proposed)

1. **Foundations**: the event log and reducer with tests, the server with WebSocket
   sync, and display/chair/member skeletons, all running in a browser on one machine.
2. **Stack, agenda and timers**: usable at a real meeting with **no voting at all**.
   This is the low-risk first deployment and earns trust before votes depend on it.
3. **Display layouts**: big-screen and Zoom-share layouts, high contrast and
   readable from the back of the room.
4. **Credentialing and voting**: roster import, member verification, quorum, motions,
   thresholds, hybrid tally, results posted to Slack.
5. **Tauri shell and tunnel**: sidecars, monitor picking, the pairing QR, recovery
   code, moving between hosts, headless-box mode.
6. **OpenSlides compatibility**: CSV import/export first, then a whole-meeting JSON
   translator pinned to one OpenSlides migration index.
7. **Later**: Zoom integration and breakouts, a minutes/report export, rule-set
   configuration for other organizations.

## Findings / gotchas

- **Venue Wi-Fi usually isolates clients.** Phones on guest/venue networks often can't
  reach a laptop on the same network, so "join on the local Wi-Fi" can't be the primary
  path. Primary: the public tunnel URL. Option for the dedicated box: run its own hotspot.
  *(General knowledge, not yet tested at our venue.)*
- **Cloudflare Access can't front member voting at a general meeting.** The free Zero Trust
  tier is 50 seats (`mgmt` relies on that limit), and a general meeting can exceed that.
  Access may still suit the *chair* paths. Member auth has to be app-level.
- **A room QR code is not proof of presence.** It gets photographed and posted to
  Slack. It may only open the app; eligibility has to come from somewhere else.
- **Infrastructure rules apply.** A named tunnel on a real hostname needs a Cloudflare
  account and DNS. The chapter's account is off-limits (sibling-project convention), and
  any change to the user's own Cloudflare needs per-change approval through the `ops`
  repo. Development can use `cloudflared` *quick tunnels* (`trycloudflare.com`), which
  have a random URL, no account and no Access.
- **Zoom breakouts:** my understanding, *unverified*, is that the REST API can only
  pre-assign breakout rooms when a meeting is created or updated. Live control from
  outside the Zoom client likely needs a Zoom App or the Meeting SDK, running as host.
  Research this before promising it.
- **The chapter website currently 302s to Linktree** (`siliconvalleydsa.org/` and
  `/bylaws/` both redirect to `linktr.ee/siliconvalleydsa`, seen 2026-10-23 3:00 AM PDT
  (10:00Z)). So I couldn't read the bylaws (quorum, thresholds, remote voting rules)
  there. Not this project's problem to chase, but `../stack` may want to know.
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
- [ ] Answers to the open questions ← **current step**
- [ ] Phase 1: foundations
- [ ] Phase 2: stack, agenda, timers
- [ ] Phase 3: display layouts
- [ ] Phase 4: credentialing and voting
- [ ] Phase 5: Tauri shell and tunnel
- [ ] Phase 6: OpenSlides compatibility (CSV, then meeting JSON)
- [ ] Phase 7: Zoom, breakouts, minutes, generic rule sets

## Open questions for the user

1. **Confirm "roll our own"** (currently leaning; see Decisions). If confirmed: should
   we tell the NTC early, so a migrate-to/from-OpenSlides path is something they'd
   welcome rather than a rival? *Recommendation: yes, and build file-level
   compatibility, not live API compatibility.*
2. **Architecture**: OK with a Bun/TS server as a Tauri sidecar, the same binary
   headless on a dedicated box, and an event-sourced core? *Recommendation: yes.*
3. **Member verification for voting**: (a) a roster plus an emailed magic link before
   the meeting, (b) a credentials desk approving people by name in the room and on Zoom,
   or (c) both. Where would a roster come from: an export from `mgmt`, or National's
   list? *Recommendation: (c), with (b) only as the fallback for walk-ins.*
4. **Bylaws**: where can I read the current chapter bylaws and any standing rules
   (quorum, remote participation, voting thresholds, whether "members present" includes
   Zoom)? The website currently redirects to Linktree.
5. **Rules of order**: strict Robert's Rules (RONR 12th ed.), or a simplified chapter
   variant? Is progressive stack written into any standing rule, and with which
   priorities?
6. **First real meeting**: is there a target date or meeting type (general meeting,
   steering, working group) to aim phase 2 at?
7. **Hostname**: when it's time, whose Cloudflare account and which domain carries the
   tunnel? A sub-domain of the user's own domain while piloting? (Needs explicit
   approval when it comes up; not now.)

## Things not to do

- Don't commit member PII: no real rosters in fixtures, seeds or tests.
- Don't touch chapter infrastructure (Cloudflare, Zoom account settings, Slack app
  installs) without explicit per-change approval.
- Don't treat a room QR or the shortlink as a voting credential.
- Don't show individual votes on the display for anything except roll-call votes.
- Don't build Tauri-only features. The headless box must be a full peer.
- Don't promise live Zoom breakout control until it's been verified.
- Don't fork OpenSlides. The NTC's own forks show how that goes (see the research note).
