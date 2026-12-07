# Practice runs before the real meeting

## Goal

The user, 2026-12-06: "we'll need to run through one "meeting" a couple times before the
real run through. So that every meeting can be tested to whatever level is needed before
making a "finished" meeting".

Officers prepare a meeting (agenda, settings, slides, officers), run it for practice as
many times as they need, fix things between runs, and then start the real meeting from a
clean record.

## Environment

- Core: `packages/core` (one event log per meeting, `EventStore` seam in `engine.ts`).
- Hosts: `apps/server` (meeting file, SQLite) and `apps/cloud` (Durable Object SQLite,
  D1 index). Both must support this.
- Live test site: https://meeting.cameron-test-svdsa.workers.dev (`plans/cloud-host.md`).

## Findings

- Setup and the run share one append-only log. Setup events: `meeting.created`,
  `meeting.renamed`, `meeting.configured`, `agenda.added/updated/removed/moved`,
  `deck.added/updated/removed`, `timer.created/deleted`. Everything else (start, stack,
  floor, participants, votes, presentation, display) is the run.
- Vote results post to Slack, so a practice vote must not.

## Design (user's yes, 2026-12-06)

Practice in place, then reset:

1. A meeting starts in **practice** until the chair chooses "Make it the real meeting".
   Practice shows a clear PRACTICE banner on the display, phones and console, and posts
   nothing to Slack.
2. **Reset practice** (chair, confirmed inline) ends the run and starts the next one from
   the current setup: the same title, settings, agenda (every item back to pending,
   edits made during practice kept), decks and timer definitions. Participants, stack,
   votes, check-in links and member sessions are cleared; officers stay.
3. **Make it the real meeting** does the same reset once more, then marks the meeting real
   for good: no more resets, and its record holds only the real run.
4. The log stays one append-only log. `meeting.restarted { practiceRun, setup }` carries
   the whole setup, so a run replays on its own. The record download is the current
   run (`created` + its `restarted` + what followed); `?scope=all` gives every run.

The alternative, "practice copies" (each run is a throwaway copy of the meeting), was set
aside: fixes made during a practice run wouldn't carry back to the real meeting.

## Steps

1. [x] User's yes on the design.
2. [x] Core: `meeting.created { practice: true }` for new meetings (older records are
       real), `meeting.restart { real }` (chair; allowed after adjourning),
       `setupOf`/`fromSetup` in `reduce.ts`, `practiceRun` in state and view, record
       scopes in `MeetingEngine.export`.
3. [x] Hosts: on `meeting.restarted`, sign out every member and cancel every check-in
       link (server `HostDb.endMeetingSessions`, cloud `MeetingDO.restarted`); no Slack
       in practice; `/api/meetings/active/log?scope=all`.
4. [x] Web: practice badge on the display (top bar, and a corner badge over slides),
       banner on phones, practice bar on the console with Reset practice and Make it
       the real meeting (chair), and the two record downloads.
5. [x] Tests: core (4 new), server (`practice.test.ts`, Slack tests use a real
   meeting, a practice vote posts nothing), cloud smoke (reset and real). All pass:
   `bun test` 165, layout e2e 25, slides e2e.
6. [x] Redeployed master `fa5a146` to the test site, with the user's yes ("Deploy"),
       2026-12-06 9:20 PM PST (2026-12-07 05:20Z): version
       `315d744d-e841-4060-b3f8-88de631cddaa`. No migrations were pending.

## Open questions

1. ~~In place or copies?~~ Answered: in place with reset (user, 2026-12-06: "yes").
