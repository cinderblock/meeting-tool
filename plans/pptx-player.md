# PPTX player — plan

Started 2026-11-22 (PST). Status (2026-11-23): **built and working end to end on both
hosts**: PowerPoint, PDF and picture decks upload from the officer console, play on the
display with transitions and builds, and step from the console or a presenter's phone.
Remaining work is the long tail (step 4). Branch `slides-player-investigation` (worktree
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
  (`deck.json` + `layers/*.svg` + `media/*`). Backends: PPTX (`@meeting/pptx`), PDF and
  pictures (`apps/web/src/lib/pageDeck.ts`, pdf.js).
- **Decks are uploaded as one zip** (`@meeting/slideshow/bundle`) and stored by the host:
  `data/decks/<meeting>/<deck>/` on the server, R2 (`DECKS`) on Cloudflare. Public: layers
  and media. Notes: officers and the deck's presenter. The original: stored, never served.
- **The meeting owns the position.** `display.presentation` = (deck, slide, step, last
  trigger); `presentation.step/goto/trigger` come from officers or the deck's presenter.
  Next past the last build ends the presentation, and any end (that, or an officer stopping it) clears the deck\'s presenter (Cameron, 2026-11-23). Screens converge on it (`Player.show`): one step forward animates once the engine is
  idle, back rewinds, anything else jumps. PowerPoint's timed auto-advance is off.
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
1. [x] **Static compiler**: tier 1 in the research doc + fidelity harness against
       PowerPoint's PNGs. Mean mismatch 2.4 % over 72 slides (shapes 0.4, text 1.0,
       themes 0.7, tables 0.5, fills 9.6, nearly all of it the pattern slide). - [x] Geometry: 187 presets + custom (delegated, merged `bee8b20`) - [x] Fonts: pinned, checksummed fetch; substitutes; HarfBuzz (`341e6d4`) - [x] Colours, fills, outlines, text cascade and layout, glyph outlines (`ef90a12`) - [x] Compile in the browser: `pptxCompiler()` Vite plugin, `/fonts/` (`4e14700`) - [x] Tables (`053906c`, `6145a48`), SmartArt drawings (`053906c`) - [x] Gradients and tiles measured from PowerPoint's renders (`6145a48`) - [x] Fidelity harness + 6 PowerPoint-made decks (delegated, merged `c6845f2`:
       [thread](t3-thread://v2/ab3781d7-a1dd-4bbb-b3e9-6331e19b7569/thread:delegated-task:command%3Amcp%3A13dfca81-5b4e-493f-86ae-dbb8a21d63ce%3Adelegate-task%3Aaaa85669-4599-4a54-98a7-d1e371a7f871))
2. [x] Motion: timing conversion, per-paragraph layers, transitions (LibreOffice's table),
       theme colours in colour animations (`053906c`). Morph plays as a fade (see 4).
3. [x] Meeting integration: core (`d25c43b`), server (`5970c54`), web (`7269944`), cloud
       (`02d6103`), PDFs and pictures (`ab60cc9`). `bun run test:slides` covers upload,
       present, step from the console and a phone, a late-joining screen, and a PDF.
4. [ ] **Long tail** (current), by what real decks use. In rough order of value: - [ ] Real chapter decks through `test:fidelity` (open question 1) - [ ] Embedded fonts (obfuscated `.fntdata`, `p:embeddedFontLst`) - [ ] Effects: outer shadow first (themes' effect styles, table backgrounds) - [ ] EMF/WMF pictures (OLE previews, old clip art) - [ ] Charts from their cached values - [ ] Morph (Collabora's vector path: MorphMatcher/SlideMorph need per-object
       primitives, which the compiler would send) - [ ] Builds by word or letter (Collabora plays the whole target at once) - [ ] Video and audio (VideoRenderer is vendored; needs the media layer info) - [ ] Pattern fills as PowerPoint's exact 8×8 bitmaps (measure from its renders) - [ ] Calibri Light: a lighter stand-in, or synthesized from Carlito - [ ] Hyperlinks and action buttons; a trigger's effect on a late-joining screen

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
- Chrome draws SVG `<text>` with huge font sizes (EMU units) tiny. Layers keep EMU as the
  user unit because text is drawn as glyph outlines (`<use>` of per-layer glyph paths),
  never as `<text>`.
- **PowerPoint doesn't form standard ligatures**; HarfBuzz does by default ("Office" shaped
  as O·ffi·c·e). Layout turns `liga`/`clig` off and `kern` on per the run's `kern` size.
- **Calibri Light** (titles in the 2013–2022 Office theme) has no free metric-compatible
  font; it draws as Carlito Regular, visibly heavier. Akasia (an Aptos clone) is gone from
  Codeberg (404, 2026-11-22), so Aptos maps to Source Sans 3 (LibreOffice's choice).
- Bun's `fetch` can't complete TLS with github.com on noook (ISSUES.md); the font fetcher
  runs under Node.
- The geometry worker found chartPlus/chartStar/chartX list their outline path before the
  filled box: the renderer draws all fills, then all outlines.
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
- **PowerPoint blends gradients in linear light** (gamma 2.2). Fitted from fills.pptx
  slide 7: the centre of a light-to-dark ramp sits 0.34 of the way in sRGB terms, and the
  model predicts 0.342. Chrome ignores SVG `color-interpolation`, so stops are added.
- **A scaled linear gradient** is defined on the unit square and stretched with the shape,
  with a ramp of length 1 through the centre (fit: 60.9° for `ang` 60°, offset −0.21),
  so corners clamp. `path="rect"` gradients are rectangular rings (four ramps).
- **Tiles** are the picture at its own DPI (PNG `pHYs`, JFIF), times `sx`/`sy`.
- **Table styles keep their shared fill in `a:tblBg`**, not in `wholeTbl`.
- **A click on a busy engine only finishes what's playing** (a transition, an effect): a
  screen that turned each position change into one click fell a build behind. The player
  converges on the target instead (caught by `test:slides`).
- **pdf.js detaches the buffer it's given** (it transfers it to its worker); pass a copy.
- A Worker holds an upload and its unpacked files at once, so Cloudflare caps decks at
  40 MB; the meeting computer takes 300 MB.

## Progress

- [x] Research and timing prototype (`aab09fb`)
- [x] Phase 0: `packages/slideshow` (vendored engine, Vite join, host, layer server,
      `Player`), `packages/pptx` (package reader, slide tree, timing, transitions, layer
      split, stub renderer), dev harness (`bun run dev` + `bun dev/drive.ts`). Verified in
      headless Chrome on basics.pptx: all 5 clicks of slides 2–3 step correctly, exits
      hide, the motion path moves, back/jump/trigger work.
- [x] Fidelity harness: deck generators `test/decks/make-*.ps1` (text, shapes, fills,
      pictures, tables, themes: 66 slides), `bun run test:fidelity` (`test/fidelity/`),
      baseline from the stub (mean tolerant 16.07 %), now 2.4 % with the real renderer.
- [x] Phases 1–3 (commits above). `bun run check` passes: typecheck, 117 unit tests, 23
      layout tests and the slides e2e. The cloud smoke test passes with decks.

## Open questions

1. Test corpus: 3–5 real chapter decks with filler content (asked 2026-11-22). Not a
   blocker; the made-up decks carry the work until then.
2. **Merging to master**: the branch is ready for review. Merge it when you're happy?
   _Recommendation: yes. It changes no existing behaviour beyond the new Slides panel
   and the display's slides layout._
3. **Cloudflare R2**: deploying the Cloudflare host with slides needs an R2 bucket
   (`meeting-decks`) on the account. Your call when the host is deployed.

## Things not to do

- Don't copy ONLYOFFICE code.
- Don't commit generated engine bundles or downloaded fonts (build output).
- Don't put member or chapter content in fixtures.
- Don't drive PowerPoint while Cameron has it open.
