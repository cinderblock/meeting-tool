# Test decks

Made-up decks authored in desktop PowerPoint over COM, each with PowerPoint's own render
of every slide (`<deck>-<n>.png`) as the fidelity harness's reference
([`../fidelity/`](../fidelity/run.ts)). No real names, organisations or chapter content.

| Deck            | Slides | Covers                                                                                                                                                        |
| --------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basics.pptx`   |      6 | Builds, triggers, autofit overflow, transitions (1920 × 1080, dithered PNGs)                                                                                  |
| `text.pptx`     |     20 | Sizes, run styles, colours, alignment, line and paragraph spacing, bullets, numbering, indents, insets, anchoring, wrap, columns, autofit, theme font schemes |
| `shapes.pptx`   |     13 | All 177 presets COM can add, captioned with their `prst`; rotation, flips, groups, connectors, arrowheads, dashes, widths, outlines, adjusted shapes          |
| `fills.pptx`    |     12 | Solid with transparency, linear, radial and preset gradients, picture, tiled and pattern fills, theme colours with brightness, shape styles, backgrounds      |
| `pictures.pptx` |      4 | PNG, JPEG, alpha PNG, SVG (`asvg:svgBlip`); stretching, cropping (incl. negative), rotation, flips, transparency, colour-key, crop to shape, recolouring      |
| `tables.pptx`   |      7 | Seven built-in table styles and their options, merged cells, cell alignment and anchoring, cell fills, borders and margins                                    |
| `themes.pptx`   |     10 | Title and content slides under Office Theme, Facet, Integral, Retrospect and Wisp                                                                             |

## Regenerating

Close PowerPoint first: COM would attach to a running instance. Each generator runs
PowerPoint hidden, saves the deck, exports the PNGs, quits it in a `finally`, and ends
the process by PID if it lingers.

```
powershell -NoProfile -ExecutionPolicy Bypass -File make-text.ps1
```

Then `bun run test:fidelity --update` to rebaseline the regenerated deck.

## What the generators do and why

- [`common.ps1`](common.ps1) holds the PowerPoint session, layout helpers and the test
  pictures (drawn with System.Drawing, so nothing is copied in).
- PNGs come from `Slide.Export(..., 'BMP')` converted to PNG losslessly. PowerPoint's
  own PNG export dithers to a 256-colour palette whenever the slide has few enough
  colours (a fill of `#E9EBF5` comes out as a speckle of three nearby colours); BMP is
  exact.
- `Presentations.Add` then `PageSetup.SlideSize = ppSlideSizeOnScreen16x9` gives a
  10 × 5.625 in slide (720 × 405 pt), and PowerPoint scales the master's text by 75 % to
  fit: body text is 21 pt, not 28, and text boxes default to 13.5 pt, not 18.
- **Autofit is never computed over COM.** With `TextFrame2.AutoSize =
  msoAutoSizeTextToFitShape`, PowerPoint saves a bare `<a:normAutofit/>` whatever you do
  next: setting the text before or after, re-setting or appending text, toggling
  AutoSize, resizing the shape, exporting the slide first, reading `Font.Size` or
  `BoundHeight`, or closing and reopening the file and saving again. Export shows the
  text unshrunk. Coverage of a stored `fontScale`/`lnSpcReduction` has to come from decks
  saved by PowerPoint's editing UI.
- COM has no picture-transparency property; `pictures.pptx` uses a picture fill with
  `Fill.Transparency`, which saves the same `<a:alphaModFix>`.
- Passing an array element to a `Single` COM property (margins, line weights) fails with
  "Specified cast is not valid"; cast with `[single]`.
