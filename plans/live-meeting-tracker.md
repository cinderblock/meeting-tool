# Live meeting tracker: meeting audio → transcript → AI → live flowcharts

**Plan path:** `plans/live-meeting-tracker.md` (in meeting-tool)
**Status (2026-11-24):** the motion engine (`8a59f8e`) and the manual controls are built: a
Motions panel in the officer console and a Motions-only clerk view, switchable per
device. Next: the pending motions on the display and member page, and the live
flowchart page (both new surfaces, so waiting on a yes). The AI waits on test data and
the API key.

## Goal

During a chapter meeting, a public page shows where the meeting is, live: the current
agenda item, what's on the floor, what's pending above it, and the matching node lit up
on the Robert's Rules flowcharts. The state is inferred automatically from the meeting
audio: speech-to-text, then an AI that reads the transcript against the rules.

Later version: any observer can say "notify me when we get here", for example "I want to
propose X, tell me when it's in order". The system picks the right moment (the right
agenda item, the floor clear, new business open) and pings them a little ahead of it.

## Environment / context

- Flowcharts: `../stack/docs/roberts-rules.md` (stack commits `dca9d58`, `aed36ca`,
  `ac2328f`). The design started in `../stack/plans/live-meeting-tracker.md`, which now
  points here.
- This repo (meeting-tool) absorbed meeting-app on 2026-11-22: a pure core
  (`packages/core`: `decide`/`reduce`), a local server, a desktop app, and a Cloudflare
  host (`apps/cloud`, one Durable Object per meeting). Its plan is `plans/meeting-tool.md`;
  the [Meeting app thread](t3-thread://v2/ab3781d7-a1dd-4bbb-b3e9-6331e19b7569/mcp:launch:aa98b08079a8497dc198c2351660bf8d425d5330eeb8fce72783d803714ebc17)
  did that work.
- **Robert's Rules motions are not built in the core yet.** The domain model in
  `plans/meeting-tool.md` ("Motion stack with precedence") describes them; Cameron chose
  full Robert's Rules with precedence (2026-11-22).
- The chapter has its own Zoom account (Cameron, 2026-11-22).
- noook has no NVIDIA GPU (only Intel UHD, plus a DisplayLink adapter). **Sentinel**
  (the build host) is available for GPU speech-to-text (Cameron, 2026-11-24).
- The Anthropic API key goes in `.env.local` at the repo root (ignored by git; Bun loads
  it automatically). Plain `.env` is **not** ignored here.

## Decisions already made (don't re-ask)

- **Lives in meeting-tool** (Cameron, 2026-11-22: "yes, in meeting app works"; meeting-app
  is now meeting-tool).
- **Audio comes from a member's Zoom client**, not from Zoom's API: a computer joins the
  chapter's meeting as an ordinary participant, and we capture its system audio output
  (Cameron, 2026-11-22). No Zoom app or Developer Pack purchase needed. RTMS stays a
  possible second backend.
- **Chapter approval for AI transcription is deferred** until it works (Cameron,
  2026-11-22: "lets get it working first"). Until then, only replays and private tests.
- **Claude API spend for the replay prototype is approved** (Cameron, 2026-11-22).
- **GPU speech-to-text runs on Sentinel** if an NVIDIA GPU is needed (Cameron,
  2026-11-24). So capture and transcription can be on different machines: the capture
  computer streams audio to Sentinel over the LAN.
- **Manual mode comes first** (Cameron, 2026-11-24: "Sounds good. Do it"). A person
  advances the tracker by hand, quickly and reliably, with undo, so it works with no AI
  at all. The AI comes after, as another source of the same commands.
- **Controls: both, chosen at runtime** (Cameron, 2026-11-24: "runtime selectable, or
  both..."). Each officer device picks, in the console header, between the full console
  (with a Motions panel) and a Motions-only clerk view with big buttons and keyboard
  shortcuts. Same page, same pairing; the choice is kept per device.
- **Loading a past meeting is a feature** (Cameron, 2026-11-24, on the test-data item:
  "should be included as a feature"). Users import a meeting's transcript (Zoom
  transcript, VTT, SRT), and later a recording, and replay it through the tracker. That
  is the replay `TranscriptSource` with a UI, and it's how test data gets in.

## Design

### Manual mode (the first and always-available input)

- A clerk screen shows **only the steps that are legal right now** (the core computes
  them from the state), as large buttons with keyboard shortcuts. "Seconded",
  "Chair states the question", "Vote: adopted", "Next agenda item".
- Steps that need a detail (the motion's wording, which amendment) take one short text
  field; everything else is one tap.
- **Undo:** "take back last step" retracts the most recent observed step. The retraction
  is itself an event, so the log keeps both and the history stays legible. This fits
  meeting-tool's "no generic undo" rule because the tracker's state is observed, not
  official. Redo is just pressing the step again.
- Illegal steps can't be pressed, so a mis-tap can't reach an impossible state.
- When the AI is on, its proposals appear on the same screen as pre-filled buttons to
  confirm, so manual mode and AI mode are one UI.

### The key decision: the AI proposes, the rules engine decides

The AI never writes meeting state directly. It turns transcript into **proposed
commands** for the same core the chair's console uses ("motion made: …", "seconded",
"chair states the question", "previous question moved", "vote taken: adopted"). Each one
goes through `decide()`:

- Legal under the current state → applied, shown live, marked "inferred".
- Illegal (an amendment with nothing on the floor) → rejected and logged. That catches
  most misreadings for free.
- Low confidence → shown as "probably…" and queued for a human clerk to confirm or fix
  with one tap.

The tracker's state is **observed, not official**. Votes and results recorded by the
tool are the official record; the tracker never records an official result. If the
chair runs the meeting in the tool, the tracker only fills gaps; if not, it's a
read-only "observed meeting".

### Pipeline

```
Zoom client (member) ──system audio──▶ Capture ──▶ Speech-to-text
                                                     │ lines + timestamps
                                                     ▼
                            Interpreter (Claude, tool calls → proposed commands)
                                                     │
                                                     ▼
                            Core decide()/reduce()  ◀── clerk screen (manual steps,
                                                     │   confirmations, take-backs)
                                                     │
                                                     ▼
              Live page (WebSocket): agenda, pending-motion ladder, lit flowchart
              node, rolling transcript; notification triggers
```

### Seams (each with one real backend)

1. **`TranscriptSource`**: yields `{speaker?, text, startedAt, final}` lines.
   - Real backend, step 1: **replay** of a saved transcript (VTT/SRT/Zoom text).
   - Real backend, live: **capture + speech-to-text**. A computer in the meeting as a
     member, Windows WASAPI loopback capture of the Zoom client's output, then streaming
     speech-to-text. Speaker names are lost this way; the interpreter infers "the chair"
     from what's said. Engine to pick in step 5; a local GPU model runs on Sentinel,
     fed audio from the capture computer.
   - Possible later: Zoom RTMS (Zoom's own live transcript with names; per-minute
     Developer Pack credits; [Zoom RTMS](https://www.zoom.com/en/realtime-media-streams/)).
2. **`Interpreter`**: `(state, recentLines) → ProposedCommand[]`. Real backend: Claude
   via the API, with tool definitions generated from the core's command types so the
   model can only emit well-formed commands.

### Live page

- A read-only public view of the meeting (local server or the Durable Object).
- **Flowchart highlighting:** every flowchart node gets a stable ID matching a state in
  the core (for example `motion.seconding`, `vote.voice`). The page renders the same
  Mermaid source and adds a "you are here" class to the current node. Long-term,
  generate the charts from the core's state definitions so they can't drift apart.
- Shows the pending-motion ladder with what's on the floor now, plus the rolling
  transcript, with each inferred step linked to the line that triggered it.

### "Notify me when we get here" (v2)

- A subscription is a **predicate over state**: "agenda item N starts", "new business
  opens", "floor is clear during item N", "motion X goes to a vote".
- **"I want to propose something":** the member types the idea in plain words. The
  interpreter matches it to an agenda item and the right motion, shows the exact words
  to say (Part 7 of the flowcharts), and subscribes them to "that moment, one step
  ahead".
- **Delivery:** Web Push (works on iPhone for web apps added to the home screen, iOS
  16.4+) plus an in-page alert.

## Risks

1. **Consent and privacy** (deferred by Cameron, not dropped): every speaker's words go
   to an AI provider. Needs chapter approval and an announcement before any live use.
   Keep no audio.
2. **Accuracy.** Chairs speak loosely. The rules engine filters illegal steps; a clerk
   fixes the rest. Measure on replays first.
3. **Latency.** Speech-to-text plus one model call, about 5 s behind. Fine.
4. **Hybrid meetings.** People in the room are heard only if a room mic feeds Zoom.
5. **Keep off Cameron's screen.** The capture computer runs Zoom in the foreground with
   its audio; that can't be noook while Cameron works. A spare machine or a VM.

## Plan / steps

1. **Motion stack in `packages/core`**, done 2026-11-24 (`8a59f8e`): pure decide/reduce for main motions,
   seconds, amendments (two levels), the ranked subsidiary and privileged motions, votes
   and thresholds as data, plus "legal next steps" for a state and the take-back event.
   Shared with the chair's console later. Tests first. Needs nothing from Cameron.
2. **Manual mode** ← _current_: a Motions panel in the officer console and a
   Motions-only clerk view, switchable per device (legal-steps buttons, shortcuts, take
   back); then the pending motions read-only on the display and member page, and the
   live page with the lit flowchart node. Over the existing WebSocket. Usable at a real
   meeting with no AI.
3. **Import a past meeting** (feature): upload a transcript (Zoom transcript, VTT,
   SRT) and replay it, with the transcript shown beside the motions; recordings later,
   transcribed on Sentinel (step 6). **Test data** for the AI comes in this way. The only transcript on hand
   (`../stack/sources/raw/2026-07-27-tech-wg-meeting-transcript.txt`, a Zoom transcript)
   is an informal working-group call with no motions (2 hits for motion/second/"all in
   favor" in 878 lines), so it can't test this. Need a real meeting run under Robert's
   Rules: a chapter general meeting's Zoom transcript, or a public recording with
   captions (a DSA convention session, a city council). Hand-label one 20–30 minute
   stretch with the steps that happened. A manual-mode log from a real meeting is
   exactly this label set.
4. **Replay harness** (`packages/tracker`): replay source → Claude interpreter → core →
   log and score against the labels; proposals show on the clerk screen as pre-filled
   buttons. Iterate on the prompt until accuracy is usable. Needs the API key.
5. Live audio: capture computer, loopback, stream to Sentinel, speech-to-text engine
   choice (GPU on Sentinel).
6. Import a recording: the same speech-to-text on Sentinel, then step 3's replay.
7. v2: subscriptions and Web Push; "I want to propose" matching.

## Progress

- [x] Flowcharts written and reviewed (stack repo)
- [x] Design drafted (2026-11-22)
- [x] Where it lives, audio route, approval timing, API spend: answered (2026-11-22)
- [x] Manual mode first: decided (2026-11-24)
- [x] Motion stack in core (`8a59f8e`, `packages/core/src/motions.ts`)
- [x] Manual mode: console panel and clerk view (`apps/web/src/pages/MotionsPanel.tsx`)
- [ ] Manual mode: motions on the display and member page; live flowchart page
- [ ] Import a past meeting's transcript
- [ ] Test data with motions, labelled
- [ ] Anthropic API key in `.env.local`
- [ ] Replay harness and first accuracy score

## Open questions for Cameron

1. **Test data:** importing is now a feature (decided above), but building and scoring it
   needs a first real meeting with motions. Do you have a chapter general meeting's
   Zoom transcript? _Recommendation: use it if so (it matches the chair's style);
   otherwise I'll develop against captions from a public DSA convention session._
2. **Capture computer** (needed at step 5, not now): which machine joins Zoom and runs
   capture during a meeting? _Recommendation: a spare laptop or a Hyper-V VM, not noook._

## Findings

- **What the motion engine covers** (`packages/core/src/motions.ts`): main motions,
  seconds, two levels of amendment, the subsidiary and privileged ladder (13 ranks),
  thresholds per kind, how each was decided (voice, hands, unanimous consent, an app
  vote by id, the chair's ruling), and take-back. Not yet: incidental motions (appeal,
  suspend the rules, division of the question, objection to consideration) and
  motions that bring a question back (reconsider, rescind, take from the table).
- **Take-back is one step at a time**, and steps are fine-grained: taking back a
  seconded amendment takes two taps (the second, then the amendment).
- **A motion made with nothing pending that's normally privileged** (a recess with
  nothing on the floor) is really a main motion and debatable. The engine treats it as
  privileged; rare enough to leave.
- **An adopted secondary amendment leaves the primary amendment's resulting wording
  unknown**: the engine clears it, and whoever records the meeting re-enters it (or the
  AI does).
- **`bun run typecheck` failed on `@simplewebauthn/browser`** until
  `bun install --frozen-lockfile` (2026-11-24): the passkey commit `a9b4435` added the
  dependency and this checkout hadn't been reinstalled. Nothing to fix in the repo.

## Things not to do

- Don't let the AI write official results or votes; it proposes commands only.
- Don't use a third-party meeting-bot relay.
- Don't store audio.
- Don't put the API key in `.env` (not ignored here); use `.env.local`.
- Don't run the Zoom client on noook's foreground while Cameron works.
