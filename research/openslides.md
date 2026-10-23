# OpenSlides: who in DSA uses it, what it does, and whether to fork it

Researched 2026-10-23 at about 3:30 AM PDT (10:30Z). Sources are linked inline. "Read in
source" means read directly in a shallow clone of upstream `main` taken that day.

## Who in DSA uses it

**National.** In 2023 the National Tech Committee (NTC) picked OpenSlides over Loomio as
the convention voting tool. It ran the 2023 DSA and YDSA conventions, and since
**2024-01-27** the NTC has offered it **free to any chapter or national committee**,
requested through the DSA Discussion Board.
([announcement](https://tech.dsausa.org/announcing-openslides-for-chapters-and-committees/))

**The 2023 chapter pilot**, from the NTC's
[report-back](https://tech.dsausa.org/two-months-of-openslides-an-ntc-report-back/). Staff
shortlisted about 60 chapters; these took part:

| Body                           | Meeting                               | Outcome                                                                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DSA North Texas                | April general meeting                 | First chapter to conduct business with it                                                                                                                                                                                                              |
| Atlanta DSA                    | April general meeting                 | Used                                                                                                                                                                                                                                                   |
| Metro Cincinnati & N. Kentucky | April general meeting                 | **Tabled.** Zoom dial-in delays pushed the training to just before the votes                                                                                                                                                                           |
| Seattle DSA                    | April and May general meetings        | Largest: 246 accounts, 115+ at once                                                                                                                                                                                                                    |
| Boston DSA                     | April general meeting                 | Used                                                                                                                                                                                                                                                   |
| California DSA                 | May delegates meeting                 | Used, and **still uses it** ([CA DSA, SV delegate's write-up](https://www.californiadsa.org/news/a-tale-of-two-dsas-conversations-between-chapter-and-statewide-organizing-from-the-perspective-of-a-silicon-valley-delegate-to-california-dsa-25-26)) |
| Providence DSA                 | Chapter convention                    | **Shelved.** Venue Wi-Fi was down, so the training couldn't happen                                                                                                                                                                                     |
| East Bay DSA                   | Pre-convention meeting and convention | Used. An import typo locked users out for about 10 minutes                                                                                                                                                                                             |
| NTC Steering                   | Committee meeting                     | Used                                                                                                                                                                                                                                                   |

**Later adopters seen publicly:** Twin Cities DSA (general meeting, 2024:
[post](https://twincitiesdsa.org/2024/06/opensliding-into-democracy)) and New Orleans DSA
(async post-meeting votes, at least 72 hours long:
[bylaws](https://dsaneworleans.org/new-orleans-democratic-socialists-of-america-chapter-bylaws-and-coc/)).
There's also a National-run
[voting walkthrough](https://actionnetwork.org/events/openslides-voting-walkthrough-with-dsa-national/).
**No public list of current chapter instances exists.** The NTC has one.

**What decided success, every time:** the software held up. Pre-registration, walk-in
accounts, a ten-minute training, Wi-Fi and Zoom logistics decided whether a meeting went
well. Walk-ins were the biggest pain: up to about 50 accounts provisioned by hand at
the start of one meeting, because members don't RSVP through Action Network.

**Why the NTC didn't build its own**, which matters for our build-vs-adopt choice: DSA's
volunteer-built voting tools crashed or were abandoned at the 2017, 2020, 2021 and 2022
conventions (a custom web app, Google Forms, Airtable, Softr), mostly under 200 to
1,200 simultaneous users. Chapter meetings are an order of magnitude smaller. But the
trust lesson carries over: a failed vote gets the tool voted out mid-meeting.

## The codebase

Upstream: <https://github.com/OpenSlides>. MIT licensed, very active (most service repos
had pushes on 2026-10-20 to 10-23), and a major release roughly every December (4.0 in
2022, 4.1 in 2023, 4.2 in 2024; `main` is `4.3.6-dev`, and **4.3 had breaking changes**).

OpenSlides 4 is a set of microservices, deployed with Docker Compose or Kubernetes:

| Service                         | Language                          | Size (read in source)        | Role                                                   |
| ------------------------------- | --------------------------------- | ---------------------------- | ------------------------------------------------------ |
| `openslides-client`             | TypeScript / **Angular 22**, RxJS | ~2,100 TS files, ~179k lines | The whole UI, projector included                       |
| `openslides-backend`            | **Python**                        | ~830 files, ~150k lines      | All write "actions" (`speaker.create`, `poll.vote`, …) |
| `openslides-meta`               | YAML                              | `collections/*.yml`          | The data model shared by every service                 |
| `openslides-autoupdate-service` | **Go**                            | ~19k lines                   | Pushes live data to clients                            |
| `openslides-vote-service`       | Go                                | ~6.5k lines                  | Vote casting and counting                              |
| `openslides-projector-service`  | Go                                | ~6k lines                    | Server-rendered projector (newer)                      |
| `openslides-auth-service`       | TypeScript (Node)                 | small                        | Login, sessions, SAML SSO                              |
| plus                            | Go/Python/shell                   | —                            | proxy, ICC, media, search, manage, CLI                 |
| infrastructure                  | —                                 | —                            | PostgreSQL 17, Redis                                   |

So a single feature such as ELMO would touch the YAML model, a Python action, the Go
autoupdate permissions, the Angular UI and the projector: three languages and four or
more repos.

### What it already does (read in source: `openslides-meta/collections/*.yml`)

- **Speaker list.** Point of order (with configurable categories), pro/contra speeches,
  interposed questions, interventions, answers to a speaker, per-speaker notes,
  pause/unpause, a coupled countdown, and **speaking-time budgets per "structure level"**
  (a caucus or delegation). It also has a **"first contribution" badge**, which the NTC
  calls a progressive stack.
- **Ordering is FIFO plus manual drag-sort.** `speaker.create` appends at
  `max_weight + 1`; only points of order, interposed questions and interventions jump
  ahead. There's no automatic priority for first-time or least-recent speakers. The chair
  reorders by hand (`speaker.sort`).
- **Polls.** Analog (a hand count typed in), named, pseudoanonymous, cryptographic.
  Methods Y / YN / YNA / N, configurable percentage bases, vote weights, **vote
  delegation (proxies)**, live voting, and self-declared presence. In the model, each poll
  is one type, so I found **no way to mix a hand count and electronic votes in one poll**.
- Agenda, motions with amendments and change recommendations, elections ("assignments")
  with electoral lists, multiple projectors, countdowns, projector messages, chat, CSV
  account import, SAML single sign-on.
- Accessibility: tested with screen readers by the NTC and DSA's National Disability
  Working Group.

### What it lacks, relative to our brief

- Automatic progressive ordering (only a badge and manual sorting).
- ELMO.
- A _lightweight_ carry-in appliance. It **can** be self-hosted: it's MIT, and Docker
  Compose runs it on a Linux box. But that's about 12 containers plus PostgreSQL and
  Redis, which is not something you start from a Windows laptop or a Tauri app. As offered
  to DSA it's NTC-hosted, in the cloud, so Providence's dead Wi-Fi sank it.
- QR or low-friction joining for walk-ins.
- Hybrid hand-count plus electronic tallies in one vote.
- Slack posting and Zoom breakout integration.
- STV or ranked choice. The NTC started this in 2025 and it's unfinished (below).

## The NTC's forks

[`github.com/dsa-ntc`](https://github.com/dsa-ntc) forks 14 OpenSlides repos. Compared
against upstream on 2026-10-23:

- **Every fork's `main` is an untouched mirror**: 0 commits ahead, and 89 to 860
  behind (the client is 860 behind, the backend 463). Last synced around June 2025.
- The only original work is in feature branches:
  - `stv-elections` in the client (10 commits), backend (7) and vote service (2),
    June 2025, last commit messages "fix error", "editing", "merge";
  - `drag-and-drop-rankings` in the client (7 commits, last one "WIP");
  - `do-docker` / `kubernetes` deployment branches in the meta repo, Sept 2023.
- Plus [`openslides-docs`](https://github.com/dsa-ntc/openslides-docs) (DSA-specific
  user docs, last pushed Dec 2023).

None of it appears to have been merged upstream or finished. So DSA runs stock OpenSlides,
and its one substantial customization effort stalled more than a year ago.

## Should we fork it and add our features?

**No.** Here's why, roughly in order of weight:

1. **Upkeep would swamp the features.** About 330k lines across Angular, Python and Go,
   about 860 upstream client commits in the ~16 months since the NTC last synced, and yearly releases that sometimes break
   things. The NTC is a committee with more tech capacity than our chapter, and its fork
   went stale within months. Ours would too, and a stale fork of a voting system is a
   security problem.
2. **Our features cut across every service.** ELMO or progressive ordering means
   coordinated changes in four or more repos and three languages, rebased every release.
3. **A fork would lose the free hosted instance.** The point of National's offering is
   that the NTC runs it. A fork means we host a dozen containers plus Postgres and Redis
   ourselves. That's feasible on a Linux mini-PC with Docker, but impractical as a Tauri
   app on an officer's Windows laptop.
4. **It wouldn't solve what actually sank meetings**: onboarding, walk-ins, Wi-Fi.

**Better options, best first:**

- **A companion.** Our tool talks to an OpenSlides instance as a client. It reads the
  agenda, speaker list and polls live, and writes back through the same backend actions
  the official client uses. For example, progressive ordering becomes our ranking logic
  calling `speaker.sort`. ELMO, the room display, QR join and Slack posting live entirely
  in our tool. It keeps working standalone with no OpenSlides instance. **Unverified:**
  how practical OpenSlides' client API is from outside the Angular client (auth tokens,
  autoupdate subscriptions, and whether it stays stable across releases). This needs a
  spike against a local dev instance before anyone commits to it.
- **Upstream contributions** for small, generic features (an "auto-prioritize first
  contributions" setting fits naturally next to `list_of_speakers_show_first_contribution`).
  Acceptance is the upstream maintainers' call, and it would reach DSA only when the NTC
  upgrades.
- **Coordinate with the NTC.** They own DSA's instances, have hit the same walk-in and
  training problems, and started STV. A companion tool that helps chapters run their
  OpenSlides better is something they might adopt or host, which a rival tool wouldn't
  be.

## Slides: importing and presenting a speaker's deck

Read in source (`openslides-projector-service/pkg/projector/slide/meeting_mediafile.go`,
`templates/slides/meeting_mediafile.html`):

- Files are uploaded to the meeting's **media library** (`mediafile`), then projected
  onto any projector.
- **Only PDF and images can be projected.** PDFs render through a pdf.js viewer at a
  chosen page, and whoever controls the projector pages through them. Images can go
  fullscreen. There's no PowerPoint, Keynote, Google Slides or video handling, so a
  presenter has to export to PDF first.
- Any agenda item, motion or election can have **attachments**, so a deck can hang off
  its agenda item.
- I found no presenter-mode features: no speaker notes, no "the presenter advances from
  their phone", and no presentation timer separate from the speaker countdown.

## Compatibility surface, if we roll our own

What a compatibility or translation layer could target, from most stable to least:

| Surface                        | What it is                                                                                                                            | Stability                                                                                                      | Usefulness                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **CSV/JSON uploads**           | `participant_import` / `account_import` / `motion` / `topic` (agenda) `json_upload` plus `import` actions, all from CSV in the client | Column formats change rarely                                                                                   | Agenda, motions and member lists in both directions. **Cheap, do first.**                  |
| **Whole-meeting JSON**         | `export_meeting` presenter (superadmin only) and the `meeting.import` action, which requires a `_migration_index`                     | Changes with every schema migration. 4.3 reset the migrations to a new relational database (`0100_init_reldb`) | Full-fidelity meeting snapshots, both ways, pinned to one migration index. Moderate upkeep |
| **The live API**               | Backend actions over HTTP plus the autoupdate subscription service                                                                    | Internal; moves with their Angular client                                                                      | Live interoperation. Expensive, and the reason we'd be rolling our own disappears          |
| **Being an OpenSlides server** | Emulating their API so their client works against us                                                                                  | —                                                                                                              | Don't                                                                                      |

The CSV formats plus a whole-meeting JSON translator pinned to one migration index give a
real **"migrate to or from OpenSlides"** path. A chapter, or National, can then move a
meeting's agenda, motions, participants, votes and speakers between the two systems,
without us tracking their release train live.
