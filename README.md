# SVDSA meeting tool

A tool for running deliberative meetings in a room and on Zoom at once: a shared
display, the progressive stack, ELMO, agenda timing and timers. Motions and voting
come next.

**Status:** phases 1–2 are working, so you can run a real meeting's speaking stack
with it. There's no voting yet. The plan, decisions and open questions are in
[`plans/meeting-tool.md`](plans/meeting-tool.md). Read it before starting a session.

---

## Running it

```sh
bun install
bun run start        # builds the web app, then serves everything on :7790
```

On first start the server prints a **recovery code once**. Put it in the chapter's
password vault. Then, on the same computer:

1. Open `http://localhost:7790/host` and scan the pairing QR code with the chair's
   phone or laptop. That device becomes an officer device.
2. Open `http://localhost:7790/display` on the big screen, or screen-share it to
   Zoom.
3. Members scan the QR code on the display, or go to `/join`.

| Path       | Who                           | What                                                                                   |
| ---------- | ----------------------------- | -------------------------------------------------------------------------------------- |
| `/display` | The room, Zoom                | Read-only big screen. `?layout=stack` pins a layout, `?theme=light` suits bright rooms |
| `/join`    | Members                       | Join with a name, get on the stack, raise ELMO                                         |
| `/chair`   | Paired officer devices        | Agenda, floor, stack, timers, display, settings                                        |
| `/host`    | The host computer only        | Pair devices, the recovery code, addresses                                             |
| `/recover` | Anyone with the recovery code | Re-pair a chair device                                                                 |

Server options: `--port` (default 7790), `--data` (default `./data`),
`--public-url https://meeting.example.org` (the tunnel's address, used in join and
pairing links).

### Development

```sh
bun run dev          # server on :7790 with --watch, Vite on :7791 with live reload
bun run check        # typecheck + format check + tests
```

Use `http://localhost:7791/...` while developing. Ports 7790/7791 stay clear of
`../stack` (7788) and `../mgmt` (7789).

---

## How it's put together

```
packages/core   pure domain: types, commands (valibot schemas), decide, reduce,
                speaking order, per-role views. No I/O; fully unit-tested.
apps/server     Bun.serve: HTTP + WebSocket, SQLite event logs, pairing and sessions
apps/web        React + Vite: display, member, chair and host pages
```

- **Every change is an event in an append-only log**, one SQLite file per meeting
  under `data/meetings/`. State is never stored, only derived by replaying the log,
  so copying a meeting file to another computer moves the whole meeting.
- **Commands are validated in one place.** `decide(state, command, actor)` either
  refuses or returns events, and `reduce` applies them. Both are pure.
- **Each client gets its own view**, filtered by role, so nothing private ever leaves
  the server.
- **The speaking order is computed, never hand-sorted.** Points of order and similar
  interrupts come first, then the chair's explicit, visible "move to next", then the
  progressive tiers configured for the meeting, then request time. Every surface
  shows _why_ each person is where they are.

### Security model, briefly

- **Officer access is per device.** It comes from a single-use pairing code that only
  the host computer itself can display. The server refuses `/api/host/*` to anything
  arriving through a proxy or tunnel.
- **Tokens live in `localStorage`.** They're sent in the `Authorization` header and the
  first WebSocket message, never in URLs or cookies. Only their SHA-256 hashes are
  stored.
- **Member sessions are not voting credentials.** Anyone with the link can join the
  stack. Verifying members for voting is a later phase.
- **Self-declared progressive-stack priority** (off by default) is held in server
  memory only, and is never logged or sent to any client.

---

## Conventions

- **Never commit member data.** `data/` is gitignored. Tests use temporary
  directories and made-up names.
- **Never touch live chapter infrastructure** (Cloudflare, Zoom, Slack) without
  explicit approval.
- Bun for everything JS (`bun install`, commit `bun.lock`). Format with
  `bun run fmt`.
