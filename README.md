# SVDSA meeting tool

A tool for running deliberative meetings — in a room and on Zoom at once: a shared
display, the progressive stack, motions and votes, ELMO, timers and breakouts.

**Status: design.** Nothing is built yet. The working plan, the architecture proposal
and the open questions are in [`plans/meeting-tool.md`](plans/meeting-tool.md). Read it
before starting a session.

## Conventions

- **Never commit member PII.** Synthetic data only, in fixtures, seeds and tests.
- **Never touch live chapter infrastructure** without explicit approval: Cloudflare,
  Zoom, Slack.
- JS/TS tooling is Bun (`bun install`, commit `bun.lock`).
