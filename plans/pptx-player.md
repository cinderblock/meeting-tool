# PPTX player — plan

Started 2026-11-22 (PST). Branch `slides-player-investigation` (worktree
`.t3/worktrees/meeting-tool/slides-player-investiga-…`). Research and sources:
[`research/pptx-player.md`](../research/pptx-player.md). Read that first.

## Goal

Presenters upload a `.pptx`; the meeting tool plays it on the display, Zoom share and
phones with PowerPoint's transitions and animation builds; the presenter's phone steps
through builds and slides, the chair can take over, and every screen stays in sync. Works
on both hosts (Bun server / desktop app, and the Cloudflare host). PDF and images use the
same player as one-layer-per-page decks.

## Decisions already made (don't re-ask)

- Build it (Cameron, 2026-11-22: "sounds great. build it"), accepting the research
  recommendations: Phase 0 spike first; font substitutes only, with a visible
  substitution report; compile in the uploader's browser first; ONLYOFFICE as reference
  only, never copied.
- License AGPL-3.0-or-later (master `283e306`). Ported LibreOffice/Collabora files keep
  their MPL-2.0 headers.
- **Compiled deck is the seam.** `compile(source bytes, fonts) → CompiledDeck`
  (`deck.json` + `layers/*.svg` + `media/*`). One real backend: PPTX. PDF/images later.
- **Collabora's engine is vendored verbatim**, not rewritten: the needed files from
  `browser/src/slideshow/` copied unchanged, pinned to an upstream commit, and joined into
  one ES module at build time in Collabora's own `Makefile.am` order (they ship it the same
  way: script-mode TS concatenated into `bundle.js`). Our code supplies the globals it
  expects (`app`, `L`, `_`, `cool.*`) and replaces the app-coupled parts (layer loading
  over the socket, the presenter UI). Upstream fixes then come in by re-copying.
- **Text is laid out once in the compiler** (HarfBuzz shaping, UAX #14 line breaks plus
  PowerPoint rules) and written as glyph outlines, so displays need no fonts and every
  screen shows identical pixels.
- **Autofit**: apply stored `fontScale`/`lnSpcReduction`; never refit (research finding 1).
- Keep the original `.pptx` next to the compiled deck so decks can be recompiled when the
  compiler improves.

## Packages

- `packages/slideshow` — `@meeting/slideshow`: deck format types, the vendored engine and
  its adapter, the `Player` API (`load`, `show(slide, step)`, `next`, `prev`, `trigger`).
  Browser only.
- `packages/pptx` — `@meeting/pptx`: the compiler. Pure TS + WASM; runs in a browser, Bun
  or a Worker. XML parsing is injected (native `DOMParser` in browsers, xmldom in Bun).
- `packages/core` — presentation state and commands (`deck`, `slide`, `step`).
- `apps/web` — upload + compile in the chair console, the player on `/display`, a
  presenter remote.
- `apps/server`, `apps/cloud` — store and serve deck files.

## Plan

0. [x] **Engine spike**: vendor the engine; build the module; stub layers (boxes per
       shape); play the test deck's timing JSON in a browser; next/prev/jump/trigger.
       Two-screen sync moved to step 3 (it is `Player.show(position)` over our socket).
1. [ ] **Static compiler** (current): tier 1 in the research doc (tier 1 in the research doc) + fidelity harness against
       PowerPoint's PNGs.
2. [ ] Motion: full timing conversion, per-paragraph layers, transitions incl. Morph.
3. [ ] Meeting integration: upload, decks on agenda items, display, presenter remote,
       chair takeover, sync over the WebSocket, both hosts.
4. [ ] Long tail, by what real decks use.

## Findings / gotchas

- Collabora's engine is compiled with `module: none`, `useDefineForClassFields: false`,
  and concatenated in `browser/Makefile.am` order (lines ~974–1110 at `351123a`).
- **oxc (Vite 8's transformer) silently drops a TS `enum` its own file never uses**, even
  with `optimizeEnums: false`; Collabora's enums are used from other files, so the join
  failed with `ReferenceError: TransitionType is not defined`. The join uses TypeScript's
  `transpileModule` instead (TypeScript 5.9 in packages/slideshow, Collabora's compiler).
- `core/TimerRegistry.ts` ends with `window.app = window.app || {}`; after the
  `window.app` → `app` rewrite that's an assignment, so the factory binds `app` with `let`.
- The engine marks a node Invalid without `attributeName`, and one invalid node disables
  the slide's whole animation tree (`SlideAnimations.start: aContext.bIsInvalid`).
  LibreOffice's exporter writes `attributeName: "transform"` for `AnimateTransform` and
  none for motion paths (unomodel.cxx `exportAnimate`); the converter does the same.
- After a rewind the engine's `effect` message reports one less than the effects still
  shown (`currentEffect: nCurrentEffect - 1`); the player reads `nCurrentEffect`.
- A trigger click is `notifyEvent(OnClick, shapeId)` **plus** `handler.update()`, as
  `SourceEventElement.handleClick` does; without `update()` nothing plays.
- Chrome draws SVG text with huge font sizes (EMU units) tiny: layers use points as the
  SVG user unit.
- Headless Chrome needs `--use-angle=swiftshader --enable-unsafe-swiftshader` for WebGL2.
- PowerPoint COM positions are points (16:9 slide is 720×405 pt); `Presentations.Add(0)`
  keeps PowerPoint off screen. It must not already be running (COM would attach).
- **PowerPoint's PNG export dithers** to a 256-colour palette when it can (`#E9EBF5` becomes
  a speckle of three colours); `Slide.Export(..., 'BMP')` is exact. The deck generators
  export BMP and convert to PNG (`test/decks/common.ps1`); `basics-*.png` are still dithered.
- **Autofit can't be produced over COM**: every route tried (text before/after AutoSize,
  re-set text, toggle, resize, export first, read `Font.Size`, reopen and re-save) saves a
  bare `<a:normAutofit/>`. Stored `fontScale` coverage must come from real decks.
- `PageSetup.SlideSize = ppSlideSizeOnScreen16x9` after `Presentations.Add` scales the
  master's text by 75 % (body 21 pt, text box 13.5 pt).
- The stub renderer's text is invisible in the fidelity renders (EMU font sizes, the
  Chrome quirk above), so text slides score low only because they're mostly white.

## Progress

- [x] Research and timing prototype (`aab09fb`)
- [x] Phase 0: `packages/slideshow` (vendored engine, Vite join, host, layer server,
      `Player`), `packages/pptx` (package reader, slide tree, timing, transitions, layer
      split, stub renderer), dev harness (`bun run dev` + `bun dev/drive.ts`). Verified in
      headless Chrome on basics.pptx: all 5 clicks of slides 2–3 step correctly, exits
      hide, the motion path moves, back/jump/trigger work.
- [x] Fidelity harness: deck generators `test/decks/make-*.ps1` (text, shapes, fills,
      pictures, tables, themes: 66 slides), `bun run test:fidelity` (`test/fidelity/`),
      baseline from the stub (mean tolerant 16.07 %).

## Open questions

1. Test corpus: 3–5 real chapter decks with filler content (asked 2026-11-22). Not a
   blocker; the made-up decks carry the work until then.

## Things not to do

- Don't copy ONLYOFFICE code.
- Don't commit generated engine bundles or downloaded fonts (build output).
- Don't put member or chapter content in fixtures.
- Don't drive PowerPoint while Cameron has it open.
