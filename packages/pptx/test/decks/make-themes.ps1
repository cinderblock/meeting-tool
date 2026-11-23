# Builds themes.pptx, a made-up deck of the same simple content under several of the
# themes Office installs, and PowerPoint's reference PNGs. Each theme is loaded as its own
# design (slide master), so one deck carries them all.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-themes.ps1 [-Out <dir>]
param([string]$Out = $PSScriptRoot)
. "$PSScriptRoot\common.ps1"

$themeDir = 'C:\Program Files\Microsoft Office\root\Document Themes 16'
$themes = 'Facet', 'Integral', 'Retrospect', 'Wisp'

New-TestDeck -Name themes -Out $Out -Build {
  param($pres)
  # The default design first (Office Theme), then one design per theme.
  $designs = @($pres.Designs(1))
  foreach ($t in $themes) {
    $d = $pres.Designs.Load((Join-Path $themeDir "$t.thmx"), $pres.Designs.Count + 1)
    $designs += $d
  }
  foreach ($d in $designs) {
    $layouts = $d.SlideMaster.CustomLayouts
    # Layout 1 is Title Slide, 2 Title and Content in every built-in theme.
    $s = $pres.Slides.AddSlide($pres.Slides.Count + 1, $layouts.Item(1))
    $s.Shapes(1).TextFrame.TextRange.Text = "Theme: $($d.Name)"
    $s.Shapes(2).TextFrame.TextRange.Text = 'A made-up subtitle'

    $s = $pres.Slides.AddSlide($pres.Slides.Count + 1, $layouts.Item(2))
    $s.Shapes(1).TextFrame.TextRange.Text = 'Agenda for the meeting'
    $body = $s.Shapes(2)
    $body.TextFrame.TextRange.Text = "Call to order`rReports`rA sub-point under reports`rNew business`rAdjourn"
    $body.TextFrame.TextRange.Paragraphs(3).IndentLevel = 2
    $sh = $s.Shapes.AddShape($msoShapeRoundedRectangle, 500, 300, 160, 60)
    $sh.TextFrame.TextRange.Text = 'Accent shape'
  }
}
