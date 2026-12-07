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

## Design (proposed, awaiting the user's yes)

Practice in place, then reset:

1. A meeting starts in **practice** until an officer chooses "Start the real meeting".
   Practice shows a clear PRACTICE banner on the display, phones and console, and posts
   nothing to Slack.
2. **Reset practice** (chair, confirmed inline) ends the run and starts a fresh log seeded
   from the current setup: the same title, settings, agenda (every item back to pending,
   edits made during practice kept), decks and timer definitions. Participants, stack,
   votes, check-in links and member sessions are cleared; officers stay.
3. **Start the real meeting** does the same reset once more, then marks the meeting real
   for good: no more resets, and its record holds only the real run.
4. Each practice run's log is kept as a download (like the record export), labelled as
   practice, then dropped from the live meeting.

The alternative, "practice copies" (each run is a throwaway copy of the meeting), was set
aside: fixes made during a practice run wouldn't carry back to the real meeting.

## Steps

1. [ ] User's yes on the design.
2. [ ] Core: setup snapshot from state, `practice` flag, reset to a seeded log, Slack off
       in practice.
3. [ ] Server and cloud hosts: reset swaps the log and signs out members, links and
       sockets.
4. [ ] Web: banner; Reset practice and Start the real meeting in the console.
5. [ ] Tests (core, server, cloud smoke), then redeploy to the test site with a yes.

## Open questions

1. Practice in place with reset (above), or throwaway practice copies? _Recommendation:
   in place with reset._
