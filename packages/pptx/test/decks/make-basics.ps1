# Builds a made-up test deck in desktop PowerPoint (hidden, over COM) and exports a
# reference PNG of every slide. The deck exercises what the player must handle:
# build-by-paragraph, entrance/emphasis/exit, a motion path, with/after-previous timing,
# a click trigger, autofit text, and Fade/Push/Wipe/Morph transitions.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-basics.ps1 -Out .
#
# Unlike the newer make-*.ps1 (see common.ps1), its reference PNGs are 1920 x 1080 and
# come from PowerPoint's PNG export, which dithers to a 256-colour palette.
#
# PowerPoint must not already be running: COM would attach to the user's instance.
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'

if (Get-Process POWERPNT -ErrorAction SilentlyContinue) { throw 'PowerPoint is running; close it first.' }
$Out = (New-Item -ItemType Directory -Force $Out).FullName

# Positions are in points: the 16:9 slide is 720 x 405.
# Office enum values (MsoAnimEffect, MsoAnimTriggerType, MsoAnimateByLevel, PpEntryEffect,...)
$fade = 10; $fly = 2; $spin = 61; $grow = 59; $wipe = 22
$onClick = 1; $withPrev = 2; $afterPrev = 3; $onShapeClick = 4
$byFirstLevel = 2
$layoutTitle = 1; $layoutText = 2; $layoutTitleOnly = 11
$ppEffectFade = 1793; $ppEffectPushLeft = 3853; $ppEffectWipeLeft = 2817; $ppEffectMorphByObject = 3954

$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Add(0) # WithWindow = msoFalse: stays off screen
  $pres.PageSetup.SlideSize = 15 # ppSlideSizeOnScreen16x9

  # 1. Title slide, fade in.
  $s = $pres.Slides.Add(1, $layoutTitle)
  $s.Shapes(1).TextFrame.TextRange.Text = 'Player test deck'
  $s.Shapes(2).TextFrame.TextRange.Text = 'Made-up content for fidelity tests'
  $s.SlideShowTransition.EntryEffect = $ppEffectFade

  # 2. Bullets built by first-level paragraph on click; a box flies in after them.
  $s = $pres.Slides.Add(2, $layoutText)
  $s.Shapes(1).TextFrame.TextRange.Text = 'Build by paragraph'
  $body = $s.Shapes(2)
  $body.TextFrame.TextRange.Text = "First point`rA sub-point`rSecond point`rThird point"
  $body.TextFrame.TextRange.Paragraphs(2).IndentLevel = 2
  $s.TimeLine.MainSequence.AddEffect($body, $fade, $byFirstLevel, $onClick) | Out-Null
  $box = $s.Shapes.AddShape(5, 540, 300, 140, 70) # msoShapeRoundedRectangle
  $box.TextFrame.TextRange.Text = 'Fly in'
  $e = $s.TimeLine.MainSequence.AddEffect($box, $fly, 0, $afterPrev)
  $e.EffectParameters.Direction = 3 # msoAnimDirectionBottom
  $s.SlideShowTransition.EntryEffect = $ppEffectPushLeft

  # 3. Emphasis, exit, motion path with-previous, and a click trigger.
  $s = $pres.Slides.Add(3, $layoutTitleOnly)
  $s.Shapes(1).TextFrame.TextRange.Text = 'Emphasis, exit, path, trigger'
  $oval = $s.Shapes.AddShape(9, 60, 120, 120, 120) # msoShapeOval
  $star = $s.Shapes.AddShape(92, 230, 120, 120, 120) # msoShape5pointStar
  $arrow = $s.Shapes.AddShape(33, 400, 150, 120, 60) # msoShapeRightArrow
  $label = $s.Shapes.AddTextbox(1, 60, 290, 300, 40)
  $label.TextFrame.TextRange.Text = 'Grows and shrinks'
  $seq = $s.TimeLine.MainSequence
  $seq.AddEffect($oval, $spin, 0, $onClick) | Out-Null
  $e = $seq.AddEffect($star, $fade, 0, $onClick); $e.Exit = -1
  $e = $seq.AddEffect($arrow, $wipe, 0, $withPrev)
  $m = $e.Behaviors.Add(1) # msoAnimTypeMotion
  $m.MotionEffect.Path = 'M 0 0 L 0.25 0 E'
  $seq.AddEffect($label, $grow, 0, $afterPrev) | Out-Null
  $btn = $s.Shapes.AddShape(1, 580, 330, 110, 40)
  $btn.TextFrame.TextRange.Text = 'Trigger'
  $target = $s.Shapes.AddShape(9, 610, 250, 50, 50)
  $s.TimeLine.InteractiveSequences.Add().AddTriggerEffect($target, $fade, $onShapeClick, $btn) | Out-Null
  $s.SlideShowTransition.EntryEffect = $ppEffectWipeLeft

  # 4. Text that overflows its placeholder: PowerPoint stores the shrink it applied.
  $s = $pres.Slides.Add(4, $layoutText)
  $s.Shapes(1).TextFrame.TextRange.Text = 'Autofit'
  $body = $s.Shapes(2)
  $body.TextFrame2.AutoSize = 2 # msoAutoSizeTextToFitShape
  $body.TextFrame.TextRange.Text = ((1..12 | ForEach-Object { "Line $_ of text that has to shrink to fit the box" }) -join "`r")

  # 5-6. Morph: the same circle moves, grows and changes colour.
  $s = $pres.Slides.Add(5, $layoutTitleOnly)
  $s.Shapes(1).TextFrame.TextRange.Text = 'Morph'
  $c = $s.Shapes.AddShape(9, 60, 150, 100, 100); $c.Name = '!!circle'
  $c.Fill.ForeColor.RGB = 0x3050C0
  $s2 = $s.Duplicate().Item(1)
  $c2 = $s2.Shapes('!!circle'); $c2.Left = 470; $c2.Top = 120; $c2.Width = 180; $c2.Height = 180
  $c2.Fill.ForeColor.RGB = 0x30A050
  $s2.SlideShowTransition.EntryEffect = $ppEffectMorphByObject

  $pptx = Join-Path $Out 'basics.pptx'
  if (Test-Path $pptx) { Remove-Item $pptx }
  $pres.SaveAs($pptx, 24) # ppSaveAsOpenXMLPresentation
  $n = $pres.Slides.Count
  foreach ($i in 1..$n) {
    $pres.Slides($i).Export((Join-Path $Out "basics-$i.png"), 'PNG', 1920, 1080)
  }
  $pres.Close()
  "Wrote $pptx and $n PNGs"
} finally {
  $app.Quit()
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) | Out-Null
}
