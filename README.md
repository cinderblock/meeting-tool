# SVDSA meeting tool

A tool for running deliberative meetings in a room and on Zoom at once: a shared
display, the progressive stack, ELMO, agenda timing, timers, and yes/no votes with
results posted to Slack.

**Status:** the speaking stack, agenda, timers, yes/no votes and slides work. Slides are
PowerPoint decks with their transitions and animation builds, PDFs and pictures, stepped
from the officer console or a presenter's phone. Robert's Rules motions (precedence,
amendments, take-back) are recorded from the officer console, or from its Motions-only
clerk view with keyboard shortcuts. Ranked choice,
roster import and the desktop shell are still to come. The plan, decisions and open questions are in
[`plans/meeting-tool.md`](plans/meeting-tool.md). Read it before starting a session.

---

## Running it

```sh
bun install
bun run start        # builds the web app, then serves everything on :7790
```

On first start the server prints a **recovery code once**. Put it in the chapter's
password vault. Then, on the same computer:

1. Open `http://localhost:7790/host`. Under **Public address**, download cloudflared
   (checked against GitHub's published SHA-256) and start a tunnel: a _quick tunnel_
   needs no account, a _named tunnel_ uses a token from the Cloudflare dashboard.
   Phones are only ever sent to HTTPS, so there's no join code until this is on.
2. Scan the pairing QR code with the chair's phone or laptop. That device becomes an
   officer device. (Without HTTPS yet, "pair this browser" pairs the host itself.)
3. Open `http://localhost:7790/display` on the big screen, or screen-share it to
   Zoom.
4. Members scan the QR code on the display, or go to `/join`. Officers credential
   voting members under **Participants** on the console. For an in-person check-in
   desk, an officer types each arrival's name there and shows them their own
   single-use link as a QR code; set **How members get in** to _Only check-in links_
   to turn the open join page off.
5. Optionally paste a Slack incoming-webhook URL on the host console; vote results
   (question and totals, never names) are posted when a vote closes.
6. Practise first. Every new meeting starts as **practice run 1**, marked on the
   display, phones and console, with nothing posted to Slack. **Reset practice**
   runs it again from the setup: the agenda (edits included), settings, slides and
   timers stay; participants, the stack, votes, motions and check-in links are
   cleared, and members join again. When it's ready, **Make it the real meeting**
   does that once more, for good: its record then holds only the real meeting
   (**Download every run** on the console keeps the practice runs too).

| Path       | Who                           | What                                                                                   |
| ---------- | ----------------------------- | -------------------------------------------------------------------------------------- |
| `/display` | The room, Zoom                | Read-only big screen. `?layout=stack` pins a layout, `?theme=light` suits bright rooms |
| `/join`    | Members                       | Join with a name, get on the stack, raise ELMO                                         |
| `/chair`   | Paired officer devices        | Agenda, floor, stack, timers, display, settings                                        |
| `/host`    | The host computer only        | Pair devices, the recovery code, addresses                                             |
| `/recover` | Anyone with the recovery code | Re-pair a chair device                                                                 |

Server options, and the environment variables that set them:

| Option                       | Variable                  | Default     | What                                                                                                                      |
| ---------------------------- | ------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| `--port <n>`                 | `MEETING_PORT`            | 7790        | The port to listen on                                                                                                     |
| `--data <dir>`               | `MEETING_DATA`            | `./data`    | Meetings, credentials, settings, and the managed cloudflared. The binary keeps it next to itself; the image uses `/data`  |
| `--host <addr>`              | `MEETING_HOST`            | `127.0.0.1` | Loopback only: others arrive through cloudflared or a local HTTPS proxy. The image uses `0.0.0.0`                         |
| `--public-url <https://...>` | `MEETING_PUBLIC_URL`      | (tunnel's)  | A fixed HTTPS address. Also turns on officer accounts ([On your own server](#on-your-own-server))                         |
| `--trusted-proxy <ip/cidr>`  | `MEETING_TRUSTED_PROXIES` | loopback    | Where a reverse proxy connects from, besides loopback. Repeat the option, or separate entries with commas in the variable |
| `--insecure-lan`             |                           | off         | Development only: plain HTTP to the LAN, binds `0.0.0.0`                                                                  |
| `--web <dir>`                |                           | (built in)  | Serve a different build of the web app                                                                                    |
| `--version`                  |                           |             | Print the build's version and exit                                                                                        |

`GET /health` returns `{"ok":true}` once the server and its database are ready, for
uptime monitors and container health checks. The image's health check runs
`meeting-server health`, which asks the server on the same machine.

### Slides

On the officer console, **Slides → Add a deck…** takes a PowerPoint (`.pptx`), a PDF or a
picture. The deck is prepared in that browser (PowerPoint decks are laid out with the
fonts below, PDFs drawn page by page) and uploaded; **Present** puts it full-screen on the
display, with PowerPoint's transitions and animations. **Next**, **Back** and **Go to…**
step through builds and slides, and every screen follows, including one that joins late.
Choose a **Presenter** to give a member the same controls, their speaker notes and a timer on their phone, for that one deck. Next on the last build reads **End** and finishes the deck, back to the meeting view; officers can **Stop** it any time. Either way the presenter's control ends with it.

- Fonts: PowerPoint's fonts can't be shipped, so text is drawn with stand-ins that keep
  the same widths where one exists (Carlito for Calibri, Liberation for Arial and Times,
  Caladea for Cambria). Aptos and Calibri Light have no such stand-in; the upload says
  which fonts were replaced. `bun install` fetches them (`bun run fonts` by hand), checked
  against pinned SHA-256s.
- Not shown yet: charts, video and audio, shadows and other effects, EMF/WMF pictures,
  Morph transitions (they fade), and word-by-word builds (they appear whole). The upload
  lists what a deck uses that isn't drawn.
- Deck files are kept beside the meetings (`data/decks/`). The room sees the slides; the
  speaker notes go only to officers and the presenter, and the original file is kept for
  re-preparing the deck later, never served.

How it works, and what came from where (the slideshow engine is Collabora Online's):
[`research/pptx-player.md`](research/pptx-player.md) and
[`plans/pptx-player.md`](plans/pptx-player.md).

### On Cloudflare instead

`apps/cloud` hosts the same meetings on Cloudflare (a Worker, a Durable Object per
meeting, D1 accounts with passkey sign-in) with the same web app, for meetings
without an officer's computer in the room. Developed locally only so far; see
[`apps/cloud/README.md`](apps/cloud/README.md).

### On your own server

For a server that's always on, at its own domain. Officers sign in with **passkeys**
instead of pairing from the host console: no passwords, and no email. It needs a fixed
HTTPS address, since a passkey belongs to its domain.

With Docker, [`deploy/compose.yaml`](deploy/compose.yaml) runs the server behind
Caddy, which gets and renews a Let's Encrypt certificate by itself. Point the domain's
DNS at the machine, open ports 80 and 443 (TCP, and UDP 443 for HTTP/3), and copy the
[`deploy/`](deploy) folder. Set `TZ` in `compose.yaml` to your time zone, then, in
that folder:

```sh
echo MEETING_DOMAIN=meeting.example.org > .env
docker compose up -d
docker compose logs meeting      # the recovery code, printed once: keep it
docker compose exec meeting meeting-server invite --name "Your Name"
```

Open the link `invite` prints on your phone or laptop and make a passkey: that's the
first chair. From then on, chairs invite the other officers from the account page
(`/meetings`), and anyone can add a passkey for another device there. For someone
locked out of their account, `meeting-server accounts` lists every account's id, and
`meeting-server invite --device <id>` prints a link for a new passkey. In Docker, start
both with `docker compose exec meeting`; with the binary, give them the server's
`--data` and `--public-url`. The recovery code re-pairs a chair device at `/recover`
if every officer is locked out.

The image is `ghcr.io/cinderblock/meeting-tool` (`linux/amd64` and `linux/arm64`).
`latest` and versions like `1.2` follow releases; `edge` follows `master`. It runs
the same [single-file server](#one-file-to-hand-out) on a distroless base, as a
non-root user. Meetings, officer accounts, and settings are in `/data` (the
`meeting-data` volume): back it up. To update, run
`docker compose pull && docker compose up -d`.

Already running nginx? [`deploy/nginx.conf`](deploy/nginx.conf) has the server block
for a certificate from certbot, with WebSockets and room for 300 MB slide decks, and
the `docker run` command for the server. Without Docker, run the
[binary](#one-file-to-hand-out) with `--public-url` behind any HTTPS proxy on the same
machine that passes WebSockets (`/ws`), `X-Forwarded-Proto`, and `X-Forwarded-For`,
and accepts uploads that large.

The server trusts a proxy on loopback without being told. In Docker the proxy
connects from a container network instead: from Caddy's own container in
`compose.yaml`, which gives that network a fixed range for this, or from the bridge
network's gateway when nginx on the host forwards to a published port. Name that
address or range in `MEETING_TRUSTED_PROXIES`. Without it, every page is redirected
to HTTPS again (or refused with 403). Only a trusted proxy may send plain HTTP, and
only its `X-Forwarded-For` is believed. The host console (`/host`) is never reachable
through a proxy, so in a container it isn't used.

### One file to hand out

```sh
bun run build:binary                          # this machine's platform
bun run build:binary --target linux-arm64     # or linux-x64, windows-x64/arm64, darwin-arm64/x64
bun run build:binary --all
```

Each build is a single executable in `dist/` (about 130 MB: the Bun runtime, the
server and the web app in one file). Copy it anywhere and run it; the binary keeps its
`data/` folder next to itself, so moving a meeting to another computer is copying that
folder. Use it on a headless box (a mini-PC by the projector), or on a laptop with the
display opened in a browser.

### The desktop app

```sh
bun run desktop        # build and open it (dev build)
bun run build:desktop  # release build, in apps/desktop/build and apps/desktop/artifacts
bun run test:desktop   # its self-test: windows flash up on each screen for a few seconds
```

`apps/desktop` is an [Electrobun](https://electrobun.dev) app: the same server running
in Electrobun's Bun process, with the host console in a window and the display placed
from it, fullscreen on any screen, in a window for sharing on Zoom, or off (Esc on a
fullscreen display puts it back in a window). It uses the system's web view (WebView2 on
Windows), so builds are small, and each is built on the platform it's for.

Meetings are kept in the app's per-user data folder (the host console shows where), not
next to the program. It listens on port 7790 like the server, and says so if that's
taken. The first `electrobun` command downloads Electrobun's toolchain into
`apps/desktop/.hutch/` (gitignored), including the SDK that `bun run typecheck` checks
against. The self-test runs on port 7792, clear of the server and of Vite.

### Every build at once

```sh
bun run release            # from a clean tree; --no-wsl skips the Linux desktop build
```

Collects into `release/<version>-<commit>/`: the server binary for all six platforms,
the desktop installer for this OS (on Windows, `SVDSAMeeting-Setup-…-win-x64.zip` and
the same unpacked, so `SV DSA Meeting-Setup.exe` can be run straight from the folder),
the Linux x64 desktop installer built in WSL (needs Bun installed in WSL), and
`SHA256SUMS`. Electrobun only builds the desktop app natively, so the
[Desktop app workflow](.github/workflows/desktop.yml) builds and self-tests it on a
runner for each target (Windows, Linux and macOS, each on x64 and ARM). Every run keeps
the installers as run artifacts, and a `v*` tag attaches them to its GitHub release.

The Windows installer is per-user (no admin rights): it puts the app under
`%LOCALAPPDATA%\org.sv-dsa.meeting-tool\stable`, with Desktop and Start-menu
shortcuts and an entry in Settings → Apps. It isn't signed, so SmartScreen asks
first ("More info" → "Run anyway"). Uninstalling or installing a newer build keeps
meetings (`…\stable\data`). The macOS disk image isn't signed either: the first time,
open the app from Finder with Control-click → Open (or System Settings → Privacy &
Security → Open Anyway).

### Development

```sh
bun run dev          # server on :7790 with --watch, Vite on :7791 with live reload
bun run check          # typecheck + format check + tests + layout and slides tests
bun run test:layout    # every page at projector, laptop and phone sizes, in headless Chrome
bun run test:slides    # upload, present and step a deck across chair, display and phone
bun run test:fidelity  # our render of each test deck slide against PowerPoint's own
```

The slideshow engine and compiler have their own dev page: `bun run dev` in
`packages/slideshow` (port 7795), and `bun dev/drive.ts` there steps through a deck in
headless Chrome. `packages/pptx/test/decks/` holds the PowerPoint-made test decks and the
scripts that make them.

Use `http://localhost:7791/...` while developing. The layout tests need Chrome or
Edge installed; screenshots of failures land in `apps/web/e2e/screenshots/`. Ports 7790/7791 stay clear of
`../stack` (7788) and `../mgmt` (7789).

---

## How it's put together

```
packages/core   pure domain: types, commands (valibot schemas), decide, reduce,
                speaking order, per-role views. No I/O; fully unit-tested.
packages/pptx       PowerPoint → compiled deck: DrawingML rendered to SVG layers (HarfBuzz
                    text as glyph outlines), animation timing for the engine
packages/slideshow  the player: Collabora Online's slideshow engine (vendored, MPL-2.0) and
                    the compiled-deck format and upload bundle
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
- **Robert's Rules motions are rules as data** (`packages/core/src/motions.ts`). One
  function says whether a motion is in order, and the same answer drives the steps a
  recording screen offers, so a button can't offer what the engine would refuse. Each
  step can be taken back; the take-back is itself logged. A motion can name the app
  vote that decided it. This is what the live meeting tracker
  ([`plans/live-meeting-tracker.md`](plans/live-meeting-tracker.md)) records.

### Security model, briefly

- **Officer access is per device.** It comes from a single-use pairing code that only
  the host computer itself can display, or, on a server with a fixed address, from a
  signed-in officer's passkey account. Changing or removing an officer signs out every
  console their account opened. The server refuses `/api/host/*` to anything arriving
  through a proxy or tunnel.
- **Tokens live in `localStorage`.** They're sent in the `Authorization` header and the
  first WebSocket message, never in URLs or cookies. Only their SHA-256 hashes are
  stored.
- **HTTPS only for phones.** Join and pairing links are always HTTPS; plain HTTP from
  another device is redirected. The server listens on loopback by default.
- **Member sessions are not voting credentials.** Anyone with the link can join the
  stack, unless the meeting takes only check-in links; an officer credentials who
  may vote, and how: in the app or by hand, in which room. A vote freezes that list
  when it opens, so nobody is counted twice.
- **Check-in links are one person, one device.** Each works once, carries its code
  in the URL fragment (never sent to the server's logs), and expires in a day.
  Issuing a new one for the same person cancels the old link and signs out the
  phone it let in.
- **Hand counts are appended, never edited.** Tellers enter a count per room; a
  recount supersedes the room's current count and says why. After a vote closes,
  only the chair can correct it, and the result as announced stays on record beside
  each correction. Results show each source (the app, each room's hand count, any
  check count) and the total.
- **Ballots are counted, roll call or secret**, chosen per vote. Named ballots can
  change until the vote closes. A secret ballot is final: the log records only
  _that_ someone voted, and the choice is stored apart with no voter or time. That
  protects it from other members and from anyone reading an export, not from whoever
  runs the server.
- **`data/host.sqlite` is sensitive**: it holds the tunnel token, the Slack webhook
  and the key that signs account sessions.
- **Text that doesn't fit is reported.** Every screen checks itself for cropped or
  overflowing text and reports it to the host console.
- **Self-declared progressive-stack priority** (off by default) is held in server
  memory only, and is never logged or sent to any client.

---

## License

[GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`).
Anyone who runs a modified version for others to use over a network must offer them
its source. Code ported from other projects keeps its own license headers.

## Conventions

- **Never commit member data.** `data/` is gitignored. Tests use temporary
  directories and made-up names.
- **Never touch live chapter infrastructure** (Cloudflare, Zoom, Slack) without
  explicit approval.
- Bun for everything JS (`bun install`, commit `bun.lock`). Format with
  `bun run fmt`.
