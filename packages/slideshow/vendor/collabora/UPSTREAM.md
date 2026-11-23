# Collabora Online slideshow engine (vendored)

Copied unchanged from Collabora Online, `browser/src/`, at commit
`351123aa56c6b1217f8992c8fe2703995387c3d9` (2026-11-23) of the read-only mirror
<https://github.com/CollaboraOnline/online.mirror> (development happens on
<https://gerrit.collaboraoffice.com>). Every file keeps its header: they are
**MPL-2.0**, "Copyright the Collabora Office contributors". The meeting tool around them is
AGPL-3.0-or-later; MPL-2.0 §3.3 allows that combination, and the MPL still covers these
files.

Paths mirror upstream's `browser/src/`. [`ORDER`](ORDER) lists them in upstream's build
order (`browser/Makefile.am`, `COOL_JS_LST`), which `../../vite.ts` follows when it joins
them into one module.

## What's here

- `slideshow/`: the engine (`engine/`: animation nodes, activities, timing, handler,
  navigator), transitions (`transition/`, `transition3d/`, `shaders/`), and the
  layer pipeline (`LayersCompositor`, `LayerDrawing`, `LayerRenderer`, `SlideRenderer`,
  `RenderContext`, video and GIF renderers).
- `core/TimerRegistry.ts`, `app/GifFrameSource.ts`: the two pieces from outside
  `slideshow/` that it calls.

## Left out, and why

- `SlideShowPresenter.ts`, `PresenterConsole.js`, `SlideshowMiddleware.ts`,
  `SlideMirror.ts`: Collabora's UI and server plumbing. `../../src/player.ts` stands in
  for the presenter.
- `VectorCompositor.ts`, `VectorSlideLayers.ts`, `MorphMatcher.ts`, `SlideMorph.ts`:
  the vector path, which draws LibreOffice's drawing-layer primitives
  (`cool.VectorPrimitivesData`). We send bitmap layers instead. Morph needs that path, so
  it comes back with Morph support (see `plans/pptx-player.md`).
- `Operation_t.ts`: not in upstream's build list.

## The one change

Joining rewrites `window.app` and `window.L` to `app` and `L`, which come from the host
object (`../../src/host.ts`) instead of the page's globals. That's done at build time; the
files here are byte-for-byte upstream.

## Updating

Copy the same files from a newer upstream commit, regenerate `ORDER` from that commit's
`browser/Makefile.am` (keep only files that are here), update the commit above, and run the
player's checks (`bun run dev` in `packages/slideshow`, then `bun dev/drive.ts`).
