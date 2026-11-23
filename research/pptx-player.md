# A PowerPoint player in the browser: what it takes

_Since built, as recommended here: [`plans/pptx-player.md`](../plans/pptx-player.md)
has what was done, what was learned, and what's left._

Researched 2026-11-22 (evening, PST). The question: can the meeting tool play `.pptx` decks
itself, in the browser, with real transitions and animation builds, stepped from the
presenter's phone and in sync on every screen, on both the meeting computer and the
Cloudflare host? The project is AGPL-3.0-or-later, so MPL-2.0 and LGPL code from
LibreOffice can be ported (keeping each file's header).

"Read in source" means read in a shallow clone taken that day:

- LibreOffice `core` at `1e7013b` (2026-11-22)
- Collabora Online's read-only mirror `online.mirror` at `351123a` (2026-11-23)
- ONLYOFFICE `sdkjs` at `9d21388` (2026-10-15)

The prototype has since grown into [`packages/pptx`](../packages/pptx/) (the build is tracked in
[`plans/pptx-player.md`](../plans/pptx-player.md)); the test deck is in
[`packages/pptx/test/decks/`](../packages/pptx/test/decks/).

## TL;DR

- **Yes, and most of the hard part already exists as MPL-2.0 TypeScript.**
  Collabora Online re-implemented LibreOffice's whole slideshow engine in the browser:
  - the SMIL timing tree, every animation node and activity, about 30 2D and 20 3D
    transitions on WebGL2, and Morph with word and character matching;
  - a "follow me" leader/follower mode and effect rewind.

  It's about 31,600 lines in `browser/src/slideshow/`. It doesn't read PPTX. It plays a
  JSON animation tree and pre-rendered layers that LibreOffice core sends it.

- **What we'd write is the front half:** PPTX → that JSON (the prototype already does the
  timing part), and PPTX → layers (a DrawingML renderer). The renderer, especially text,
  is most of the work and most of the risk.
- **Recommended shape:** compile each deck once at upload, in TypeScript, into a
  self-contained "compiled deck":
  - the timing JSON;
  - one SVG per layer, with text already laid out as glyph outlines;
  - the media files.

  Every screen plays that same file through a port of Collabora's engine. The compiler is
  pure TS plus WebAssembly (HarfBuzz), so it runs in the uploader's browser, in Bun or in
  a Worker. That covers both hosts with one code path.

- **Rough effort**, in focused developer-weeks:
  - Phase 0 spike: 1–2
  - Static MVP that matches PowerPoint on typical chapter decks: 5–7
  - Animations and transitions: 3–5
  - The long tail (charts, video, effects, EMF, WordArt): 6+, open-ended
- **Biggest risks:**
  - Text layout matching PowerPoint's line breaks, and fonts: Calibri and Aptos can't be
    redistributed.
  - The size of DrawingML.
  - The engine port's real coupling to Collabora's app (measured below as mostly logging).

## What "full featured" means for chapter decks

Chapter decks are mostly title/bullet slides on a theme, pictures, a few shapes and
arrows, sometimes a table or chart, often decks exported from Google Slides or Canva.
The tiers below are ordered by how often that content shows up, not by spec order.

**Tier 1, static MVP.** Without this, decks look wrong.

| Area                                                              | What it involves                                                                                                                                                                                      | Notes                                                                                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Package and inheritance                                           | slide → layout → master → theme; placeholder matching by `idx`, then by `type`                                                                                                                        | Prototype does this (now [`slides.ts`](../packages/pptx/src/slides.ts))                                                  |
| Colour                                                            | scheme colours, colour map, and the transforms (`lumMod`, `lumOff`, `tint`, `shade`, `alpha`, ...)                                                                                                    | Port from `oox/source/drawingml/color.cxx`                                                                               |
| Fills and lines                                                   | solid, gradient (linear and path), picture fills with stretch, tile and crop; dashes and arrowheads; theme style refs (`p:style`)                                                                     |                                                                                                                          |
| Geometry                                                          | 187 presets via `presetShapeDefinitions.xml` and its guide formulas, plus custom geometry                                                                                                             | ECMA ships the XML (LibreOffice: `oox/source/drawingml/customshapes/`). PPTX2HTML (MIT) has it as data with an evaluator |
| Pictures                                                          | PNG, JPEG, GIF and SVG (with `asvg:svgBlip`); crop (`srcRect`); EMF/WMF previews                                                                                                                      | EMF/WMF is tier 3 unless decks use it                                                                                    |
| Groups                                                            | child coordinate space (`chOff`/`chExt`), rotation and flips                                                                                                                                          |                                                                                                                          |
| Text                                                              | runs and fields, the list-style cascade (master `txStyles` → layout → shape → paragraph), bullets and auto-numbering, indents, spacing, alignment, insets, anchoring, columns, autofit, line breaking | **Most of the effort and most of the fidelity risk.** See Rendering below                                                |
| Tables                                                            | `a:tbl`, table styles (`tableStyles.xml`), merged cells, cell text                                                                                                                                    |                                                                                                                          |
| SmartArt                                                          | Draw the fallback drawing PowerPoint saves (`dsp:drawing`, `ppt/diagrams/drawing*.xml`), not the layout algorithm                                                                                     | Cheap                                                                                                                    |
| Backgrounds, hidden slides, slide numbers, date and footer fields |                                                                                                                                                                                                       |                                                                                                                          |

**Tier 2, motion.** This is what PDF loses.

| Area               | What it involves                                                                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transitions        | the ECMA-376 set (fade, push, wipe, split, reveal, random bars, ...), the p14 set (vortex, ripple, honeycomb, glitter, ...), and the p159 Morph (`mc:AlternateContent` with a fade fallback, seen in the test deck)                                  |
| Timing tree        | `par`/`seq`/`excl`, begin conditions (delays, click, after/with previous, triggers on a shape), `set`, `anim` (with `tav` key times and `fmla` formulas), `animEffect` filters, `animMotion` paths, `animRot`, `animScale`, `animClr`, `cmd` (media) |
| Build by paragraph | per-paragraph targets (`txEl/pRg`), so each paragraph needs its own layer                                                                                                                                                                            |
| Iterate            | by word and by letter (`p:iterate`)                                                                                                                                                                                                                  |
| After-effects      | dim, hide after animation (`subTnLst`)                                                                                                                                                                                                               |
| Triggers           | interactive sequences started by clicking a shape: the clicker needs buttons for them                                                                                                                                                                |
| Advance            | auto-advance (`advTm`), and "next" stepping through build steps and then slides                                                                                                                                                                      |

**Tier 3, the long tail.** Each item is rare in chapter decks, and each is a project.

- Charts: render from the chart part's cached values (`c:numCache`); there's no image
  fallback.
- Embedded video and audio, with play/pause commands from the timing tree.
- Effects: shadow, glow, soft edges, reflection, bevel and 3D.
- WordArt warps (`prstTxWarp`), vertical and East Asian text, RTL and complex scripts.
- Equations (they carry an image fallback), OLE objects (EMF previews), ink, 3D models
  (image fallback), Zoom slides, sections and custom shows, hyperlinks and action buttons.

## Prior art

| Project                                                                                                                                         | License                                                                                                                                              | What it is                                                                                                                                                                                                                                                                                     | Reuse                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Collabora Online** `browser/src/slideshow/`                                                                                                   | **MPL-2.0** on every file (`SPDX-License-Identifier: MPL-2.0`, "Copyright the Collabora Office contributors")                                        | The full LibreOffice slideshow engine re-written in TypeScript (details below)                                                                                                                                                                                                                 | **Port the engine and transitions.** Replace the presenter and layer-loading code                                                                                                                                                                                     |
| **LibreOffice** `oox/source/ppt/`, `oox/source/drawingml/`                                                                                      | MPL-2.0, with the Apache-2.0 notice on older OpenOffice files                                                                                        | The PPTX importer: timing (`timenode.cxx`, `timenodelistcontext.cxx`, `pptfilterhelpers.cxx`, about 9,600 lines in `oox/source/ppt`) and DrawingML (about 56,000 lines)                                                                                                                        | Port the mapping tables and rules (the prototype does for timing). Use it as the reference for DrawingML semantics                                                                                                                                                    |
| **LibreOffice** `sd/source/ui/unoidl/unomodel.cxx` (`AnimationsExporter`, lines 600–1650) and `sd/source/ui/tools/SlideshowLayerRenderer.cxx`   | MPL-2.0                                                                                                                                              | What turns LibreOffice's animation model into Collabora's JSON, and slides into layers                                                                                                                                                                                                         | The exact contract our compiler must produce                                                                                                                                                                                                                          |
| **LibreOffice** `slideshow/source/`                                                                                                             | MPL-2.0                                                                                                                                              | The C++ engine Collabora's port follows (about 41,000 lines), including `effectrewinder.cxx`                                                                                                                                                                                                   | Reference for engine behaviour                                                                                                                                                                                                                                        |
| **LibreOffice** `filter/source/svg/presentation_engine.js`                                                                                      | Mixed: MPL-2.0 plus MIT (Hammer.js), Dojo and Chromium sections, and Hannes Hochreiner's (JessyInk) MPL/GPL section                                  | The older JS engine behind SVG export with animations (19,700 lines). Collabora's engine descends from it                                                                                                                                                                                      | Superseded by Collabora's port                                                                                                                                                                                                                                        |
| **ONLYOFFICE** `sdkjs` (`slide/Editor/Format/Timing.js` 15,200 lines, `slide/Drawing/Transitions.js`, `TransitionsGL.js`, `MorphTransition.js`) | **AGPL-3.0-only** plus Section 7 additional terms: show "based on ONLYOFFICE" in the UI, mark modifications, no trademarks (`LICENSE` lines 668–710) | A native OOXML animation player inside the editor                                                                                                                                                                                                                                              | **Reference only.** It's woven into the `AscFormat`/`AscCommon` object model and loads a binary format made by the C++ converter x2t on the server (`BinaryPPTYLoader` in `slide/api.js`), not PPTX. Copying it would pin us to AGPL-3.0-_only_ and add the UI notice |
| **PPTX2HTML** ([g21589/PPTX2HTML](https://github.com/g21589/PPTX2HTML))                                                                         | MIT (checked)                                                                                                                                        | Rewritten from scratch 2026-10-23/24. About 14,800 lines of JS: parser, all 187 presets as data with an evaluator (`src/geometry/`), timing tree and player (`src/pptx/timing.js` 538 lines, `src/runtime/engine.js` 485 lines, `player.js` 959 lines), Morph, SmartArt, charts. HTML/CSS text | Useful for preset data, a second opinion and test ideas. Young and unproven. Text is laid out by the browser                                                                                                                                                          |
| **aiden0z/pptx-renderer**                                                                                                                       | Apache-2.0                                                                                                                                           | Static HTML/SVG renderer with a visual-regression suite; README lists animations and transitions as unsupported                                                                                                                                                                                | Fidelity yardstick                                                                                                                                                                                                                                                    |
| **@silurus/ooxml** (yukiyokotani/office-open-xml-viewer)                                                                                        | MIT                                                                                                                                                  | Rust → WASM parser, Canvas 2D; strong text, charts and SmartArt; no timing                                                                                                                                                                                                                     | Fidelity yardstick                                                                                                                                                                                                                                                    |
| **PPTXjs** (meshesha)                                                                                                                           | MIT                                                                                                                                                  | Static, recently ported to TS; fake transitions, no timing                                                                                                                                                                                                                                     | No                                                                                                                                                                                                                                                                    |
| **pptxtojson** / **PPTist**                                                                                                                     | MIT / AGPL-3.0                                                                                                                                       | Parser to JSON / a Vue editor; transitions only, its own animation model                                                                                                                                                                                                                       | No                                                                                                                                                                                                                                                                    |
| **web-ppt** (unStone)                                                                                                                           | MIT                                                                                                                                                  | SVG; about 40 transitions; animations approximated from preset IDs, not a timing engine                                                                                                                                                                                                        | No                                                                                                                                                                                                                                                                    |
| **ZetaOffice** (LibreOffice in WASM, [zetajs](https://github.com/allotropia/zetajs) MIT, binaries MPL-2.0)                                      |                                                                                                                                                      | About 53 MB compressed (`soffice.wasm` 36 MB brotli). Demos are Writer and Calc; no Impress slideshow found                                                                                                                                                                                    | Fallback only: too heavy for phones, and unproven for slideshows                                                                                                                                                                                                      |

The rows for PPTX2HTML and the other JS renderers come from a survey subagent that read
their sources (grepping for `p:timing`, `bldP`, `cTn`). I re-checked PPTX2HTML's license,
size and timing files myself.

### Collabora's engine, up close

- **Size and layout.** About 31,600 lines, all MPL-2.0:
  - `engine/` (12,000 lines): animation nodes, activities, timing, the event queue,
    `SlideShowHandler`, `SlideShowNavigator`.
  - Transitions and shaders: 5,500 lines.
  - Compositing and rendering (`LayersCompositor`, `SlideRenderer`, `RenderContext`
    on WebGL2).
  - Morph (`MorphMatcher.ts`, `SlideMorph.ts`).
  - The app-facing `SlideShowPresenter.ts` and `PresenterConsole.js`.
- **Input.** `PresentationInfo` per slide (`SlideShowPresenter.ts:120`): transition type,
  subtype and duration, plus `animations` in the `AnimationNodeInfo` schema
  (`engine/animationnodes/AnimationNodeInfo.ts`). Then layers per slide
  (`LayerDrawing.ts`):
  - background, master page and draw page;
  - animated shapes as a bitmap or SVG with bounds, one per paragraph for text builds;
  - text fields.
- **Navigation.** `nextEffect`, `rewindEffect`, `skipAllEffects`, `displaySlide` and
  `rewindToPreviousSlide` (`engine/SlideShowHandler.ts`). That covers "next", "back" and
  jumping a late screen straight to the current state.
- **Sync.** A leader/follower mode exists: `newfollowmepresentation`, `dispatcheffect`,
  `rewindeffect`, `displayslide`, `skipalleffect` (`SlideShowPresenter.ts:218`). Our
  WebSocket protocol would carry the same events.
- **Coupling.** Measured by grepping host-app references across the engine and
  transitions. Most are logging (`app.console.*`, about 160). The real ties are in 17
  files, concentrated in the presenter, layer loading and navigator: `app.socket`,
  `app.map.fire`/`uiManager`, Leaflet `L.DomUtil`.
- **Code style.** Global scripts (`SlideShow.X = ...`, `declare var SlideShow`), not ES
  modules, with `// @ts-strict-ignore` on many files. Converting is mechanical but
  touches every file.

## Prototype: PPTX timing → Collabora's JSON, with no LibreOffice

It was in `research/pptx-player/prototype/` (commit `aab09fb`), now superseded by
`packages/pptx`. Run it with
`bun install && bun inspect.ts ../fixtures/test-deck.pptx` (add `--json` for the engine
JSON).

- **[`make-basics.ps1`](../packages/pptx/test/decks/make-basics.ps1)** drives desktop
  PowerPoint over COM, hidden, to author a made-up deck. The deck has:
  - a paragraph build, fly-in after previous, spin, a fade exit, a motion path with
    previous, grow/shrink, a click trigger, an overflowing autofit body, and
    Fade/Push/Wipe/Morph transitions.

  It exports PowerPoint's own render of each slide as a reference PNG
  ([`test/decks/`](../packages/pptx/test/decks/)). That's the fidelity harness's reference side,
  and it works. Desktop PowerPoint here is only an authoring and reference tool, never
  the player.

- **[`ooxml.ts`](../packages/pptx/src/ooxml.ts)** reads the package, relationships and
  `mc:AlternateContent`, using the browser DOM API (xmldom in Bun).
  **[`deck.ts`](../packages/pptx/src/slides.ts)** builds the slide tree: placeholder boxes
  inherited from layout or master, paragraphs with levels, autofit, transitions.
- **[`timing.ts`](../packages/pptx/src/timing.ts)** converts `<p:timing>` to the
  `AnimationNodeInfo` tree and click steps. It ports LibreOffice's attribute and filter
  tables (`pptfilterhelpers.cxx`) and the main and interactive sequence fix-ups
  (`timenode.cxx` `fixMainSequenceTiming`/`fixInteractiveSequenceTiming`).

Output on the test deck: every step comes out as PowerPoint defines it.

- **Slide 2, three clicks:**
  1. paragraphs 0 and 1 (the sub-point goes _with_ its parent);
  2. paragraph 2;
  3. paragraph 3, then the box flies in _after_ it.
- **Slide 3, two clicks plus a trigger:**
  1. spin;
  2. fade-out exit, with the wipe-in and motion path alongside, then grow/shrink after;
  - trigger: clicking the "Trigger" shape plays a separate fade-in.
- **Exits** get `initVisible: true` and a closing `Set visibility hidden`.
- **Morph** is read from the `p159` branch.

**Not proven yet:** that Collabora's engine _plays_ this JSON correctly. That needs the
engine ported and running, which is Phase 0. The converter also targets our own layer
naming (`s<spid>`, `s<spid>.p<n>`), which is fine because we write both sides.

## Findings that change the design

1. **PowerPoint stores autofit results; it doesn't refit when rendering.** The test
   deck's body was set to shrink-on-overflow over COM. The XML has a bare
   `<a:normAutofit/>` with no `fontScale`, and PowerPoint's own export
   ([`basics-4.png`](../packages/pptx/test/decks/basics-4.png)) shows the text
   overflowing, unshrunk. So the player should apply the stored `fontScale` and
   `lnSpcReduction` and not run its own fitting. LibreOffice does run its own, which is
   one reason its renders differ. Only recompute when the values are missing _and_ the
   deck came from a tool that never computes them (to check with Google Slides and Canva
   exports).
2. **The timing tree is executable as written.** `presetID` is only a label: the
   behaviours (`set`, `animEffect filter="fade"`, `anim` on `ppt_x`, ...) are all spelled
   out. So there's no table of PowerPoint's roughly 150 effect presets to reproduce.
3. **Every screen must show the same pixels.** Line breaks that differ between the
   projector's Chrome and an iPhone's WebKit would be visible on Zoom. That argues for
   laying text out once in the compiler, not in each browser.
4. **Collabora's engine needs layers, not a scene graph.** Anything animated separately
   (a shape, or one paragraph of a build) must be its own layer. The compiler knows which
   from the timing targets, so it can split exactly those. That's what
   `SlideshowLayerRenderer.cxx` does in LibreOffice.

## Rendering approach

**Compile once, play everywhere.**

```
upload ─► compile (TS + HarfBuzz WASM; in the browser, in Bun, or in a Worker)
            ├─ deck.json   slides, transitions, AnimationNodeInfo trees, steps, triggers
            ├─ layers/*.svg  background / master / static / one per animated shape or paragraph,
            │                text as glyph outlines (no fonts needed to display)
            └─ media/*     pictures, video, audio
play    ─► ported Collabora engine: rasterise each SVG to an ImageBitmap at the screen's
            size, composite and animate on WebGL2; state = (slide, step) from our server
```

- **DOM/CSS:** rejected. The browser decides line breaks, kerning and font fallback, so
  screens disagree with each other and with PowerPoint. It's also no use with an engine
  that animates bitmaps.
- **SVG as the layer format:** chosen. It's resolution-independent (projector, 4K, phone)
  and diffable in tests, and it's one of the two layer types Collabora already accepts
  (`AnimatedShapeInfo.type: 'svg'`). Canvas 2D is only used to rasterise.
- **WebGL2 for playback:** it's what the engine and its transitions use. It's supported
  in current Chrome, Edge, Firefox and Safari (iOS 15+).
- **Text:**
  - shape with [HarfBuzz](https://github.com/harfbuzz/harfbuzzjs) (harfbuzzjs);
  - break lines with UAX #14 plus PowerPoint's own rules (`latinLnBrk`, `eaLnBrk`,
    hanging punctuation);
  - write each glyph as a path, so displays need no fonts and nothing can fall back
    differently.

  ONLYOFFICE takes the same route with its own shaper (`common/libfont/textshaper.js`),
  and so does LibreOffice through VCL.

- **Fonts**, in order of preference:
  1. fonts embedded in the deck (`p:embeddedFontLst`; obfuscated `.fntdata`, see
     LibreOffice `oox/source/ppt/EmbeddedFontListContext.cxx`);
  2. Google Fonts by name (OFL, which covers Google Slides exports);
  3. metric-compatible substitutes: Carlito for Calibri, Caladea for Cambria, Liberation
     for Arial, Times New Roman and Courier New;
  4. for Aptos (Office's default since 2023), [Akasia](https://codeberg.org/bloudraad/akasia),
     a new OFL metric-compatible clone. Not yet checked: maturity, and how close its
     metrics are. LibreOffice's own fallback discussion settled on Source Sans, which is
     wider (227 mm vs 234 mm in [tdf#162872](https://lists.freedesktop.org/archives/libreoffice-ux-advise/2024-September/046956.html)).

  The compiler records every substitution so the presenter sees "Calibri → Carlito" at
  upload.

- **Fidelity testing:**
  - The reference is PowerPoint's own render: `make-basics.ps1` already exports
    per-slide PNGs, hidden. `Presentation.CreateVideo` could give frame references for
    animations.
  - Compare our layers rasterised in headless Chrome (the repo already runs
    Playwright-core layout tests) against the reference, with a perceptual diff and a
    per-slide threshold.
  - Keep a corpus of made-up decks covering each tier, plus a few real decks Cameron
    exports with the content replaced.
  - LibreOffice renders make a useful second reference when we disagree with PowerPoint.

## Where it fits in the meeting tool

- **The seam is the compiled deck.** `compile(source) → CompiledDeck`, with the PPTX
  compiler as the one real backend. PDF and images (today's plan) become a trivial second
  compiler: one layer per page, no timing. Google Slides' PPTX export goes through the
  PPTX compiler and keeps its animations.
- **The meeting computer** compiles in Bun at upload, or in the uploading browser, and
  serves the result as static files.
- **The Cloudflare host** compiles in the uploader's browser, or in a Worker. HarfBuzz
  WASM fits in a Worker, but this hasn't been tried. It stores the result in R2 or the
  Durable Object's storage.
- **Presenting:**
  - The server holds `(deck, slide, step)`, and `next`/`back`/`goto`/`trigger` are
    ordinary commands through `decide`/`reduce`.
  - A screen at the previous step animates. Any other screen, or a late joiner, jumps
    straight to the state (`displaySlide` with effects skipped).
  - A phone shows the slide and its notes, and buttons for any triggers.
  - Small start-time skew between screens (about 100 ms) is acceptable. A frame-locked
    sync isn't needed.

## Phases and rough effort

Estimates are focused developer-weeks for someone fluent in TS, assuming the port of
Collabora's engine goes as the coupling count suggests.

| Phase         | Scope                                                                                                                                                                                                      | Effort             | Exit test                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------- |
| 0. Spike      | Port the engine and transitions to ES modules in `packages/slideshow`, with stub layers (flat boxes per shape). Feed it the prototype's JSON. Next, back and jump. Two browsers in sync over our WebSocket | 1–2 wk             | The test deck's builds and transitions play correctly with boxes |
| 1. Static MVP | Tier 1 compiler to SVG layers; HarfBuzz text with stored autofit; fonts and substitution report; the fidelity harness with the PowerPoint references                                                       | 5–7 wk             | Corpus slides within threshold of PowerPoint                     |
| 2. Motion     | The full timing converter (iterate, `subTnLst`, media commands); per-paragraph layers; transition mapping (ECMA, p14, Morph); presenter phone UI for steps and triggers; chair takeover                    | 3–5 wk             | Test deck plus corpus animate like PowerPoint's video export     |
| 3. Long tail  | Charts, video and audio, effects, EMF/WMF, WordArt, vertical/RTL text, Zoom slides                                                                                                                         | 6+ wk, per feature | Driven by what real chapter decks use                            |

Until Phase 1 lands, PDF stays the fallback, as already planned.

## Risks

1. **Text fidelity:** PowerPoint's line breaking, justification, kerning and
   space-before/after rules are only partly documented ([MS-OI29500](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500)
   has per-element notes). Expect a long tail of one-word-wraps-differently bugs. The
   harness is what keeps this honest.
2. **Fonts:** Calibri, Aptos and Segoe can't be shipped. Metric clones keep line breaks
   but not the exact look. Reading the uploader's installed fonts (the Local Font Access
   API, Chromium only) would match better, but embedding Microsoft fonts into a compiled
   deck is a licensing question.
3. **Engine port:** the coupling count is low, but `@ts-strict-ignore` code and global
   namespaces make it a real port, not a copy. Upstream keeps changing it (commits
   landed the day of the clone), so we'd own a fork. Collabora develops it on Gerrit,
   with GitHub kept only as a mirror.
4. **DrawingML breadth:** it's a big spec. The tiers keep it bounded, but the long tail
   never ends.
5. **Browser support for WebGL2** on the display machines: fine on anything recent.
   Collabora's engine also has a Canvas 2D context (`RenderContext2d` in
   `RenderContext.ts`); which transitions degrade on it is to check in Phase 0.

## Fallbacks, if this is shelved

- **PDF via LibreOffice** (current plan): no animations. A middle ground is "PDF plus
  builds": each build step as its own page.
- **ZetaOffice in the browser:** about 53 MB, and Impress slideshows unproven.
- **Embedding Google Slides or Microsoft's viewer:** third-party, and the clicker can't
  step builds.
- **PowerPoint over COM:** Windows-only, not in the browser.

## Open questions for Cameron

1. **Go ahead with Phase 0** (the engine spike, 1–2 weeks) before committing to the
   rest? _Recommendation: yes. It settles the biggest unknown cheaply, and the result is
   reusable even if the renderer slips._
2. **Fonts:** use metric-compatible substitutes (Carlito, Liberation, Akasia), or also
   let the uploader's machine supply real fonts when present? _Recommendation:
   substitutes only, with a visible substitution report. It's simpler, the same
   everywhere, and has no licensing exposure._
3. **A test corpus:** can you (or a chapter member) export 3–5 typical chapter decks
   with the content replaced by filler? Real templates and themes matter more than
   content. _Recommendation: yes, kept out of git if there's any doubt about the
   templates._
4. **Where compiling happens on Cloudflare:** in the uploader's browser (no server
   compute, but a slow phone makes a slow upload) or in a Worker (CPU limits apply).
   _Recommendation: browser first, Worker later if needed._
5. **ONLYOFFICE code:** keep it reference-only? Copying it would make the combined work
   AGPL-3.0-only and require an "based on ONLYOFFICE" notice in the UI. _Recommendation:
   reference only._
