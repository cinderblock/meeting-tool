# Builds shapes.pptx, a made-up deck of geometry, and PowerPoint's reference PNGs: every
# preset shape PowerPoint's COM API can add, at default adjustments, captioned with its
# DrawingML preset name; then rotation, flips, groups, connectors and arrowheads, dash
# styles and widths, and shapes with changed adjustments.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-shapes.ps1 [-Out <dir>]
param([string]$Out = $PSScriptRoot)
. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.IO.Compression.FileSystem

# Which MsoAutoShapeType values PowerPoint accepts, and the DrawingML preset each one
# saves as (read back from a scratch deck, so captions name what the renderer sees).
function Get-PresetMap($app) {
  $tmp = $app.Presentations.Add($msoFalse)
  $file = Join-Path ([IO.Path]::GetTempPath()) "presets-$PID.pptx"
  try {
    $s = $tmp.Slides.Add(1, $ppLayoutBlank)
    $types = @()
    foreach ($t in 1..250) {
      try { $s.Shapes.AddShape($t, 10, 10, 60, 45) | Out-Null; $types += $t } catch { }
    }
    $tmp.SaveAs($file, 24)
    $tmp.Close(); $tmp = $null
    $zip = [IO.Compression.ZipFile]::OpenRead($file)
    try {
      $reader = New-Object IO.StreamReader($zip.GetEntry('ppt/slides/slide1.xml').Open())
      [xml]$xml = $reader.ReadToEnd(); $reader.Close()
    } finally { $zip.Dispose() }
    $ns = New-Object Xml.XmlNamespaceManager($xml.NameTable)
    $ns.AddNamespace('p', 'http://schemas.openxmlformats.org/presentationml/2006/main')
    $ns.AddNamespace('a', 'http://schemas.openxmlformats.org/drawingml/2006/main')
    $shapes = $xml.SelectNodes('//p:spTree/p:sp | //p:spTree/p:cxnSp', $ns)
    if ($shapes.Count -ne $types.Count) { throw "Added $($types.Count) shapes, found $($shapes.Count)" }
    $map = New-Object Collections.Generic.List[object]
    $seen = @{}
    for ($i = 0; $i -lt $types.Count; $i++) {
      $g = $shapes[$i].SelectSingleNode('.//a:prstGeom', $ns)
      $prst = if ($g) { $g.GetAttribute('prst') } else { 'custom' }
      # Several COM types save as the same preset (e.g. the action buttons' icons
      # differ only in custom geometry): keep the first of each.
      if ($prst -eq 'custom' -or -not $seen.ContainsKey($prst)) {
        $seen[$prst] = $true
        $map.Add([pscustomobject]@{ Type = $types[$i]; Preset = $prst })
      }
    }
    , $map
  } finally {
    if ($tmp) { $tmp.Close() }
    if (Test-Path $file) { Remove-Item $file }
  }
}

New-TestDeck -Name shapes -Out $Out -Build {
  param($pres)
  $presets = Get-PresetMap $pres.Application

  # 1..n. Every preset in a grid: 8 x 4 per slide.
  $perSlide = 32; $cols = 8
  $keys = $presets
  for ($start = 0; $start -lt $keys.Count; $start += $perSlide) {
    $page = [math]::Floor($start / $perSlide) + 1
    $pages = [math]::Ceiling($keys.Count / $perSlide)
    $s = $pres.Slides.Add($pres.Slides.Count + 1, $ppLayoutBlank)
    $hdr = Add-Text $s 20 4 680 24 "Preset shapes $page of $pages (default adjustments)" 14
    $end = [math]::Min($start + $perSlide, $keys.Count) - 1
    foreach ($i in $start..$end) {
      $k = $i - $start
      $l = 20 + ($k % $cols) * 86; $t = 36 + [math]::Floor($k / $cols) * 92
      $sh = $s.Shapes.AddShape($keys[$i].Type, $l + 13, $t, 60, 45)
      Add-Caption $s $l ($t + 52) 86 $keys[$i].Preset | Out-Null
    }
  }

  # Rotation.
  $s = Add-TitledSlide $pres 'Rotation'
  $angles = 0, 30, 90, 135, 200, 315
  foreach ($i in 0..5) {
    $sh = $s.Shapes.AddShape(33, 40 + $i * 112, 140, 90, 50) # msoShapeRightArrow
    $sh.TextFrame.TextRange.Text = "$($angles[$i])"
    $sh.Rotation = $angles[$i]
    Add-Caption $s (40 + $i * 112) 230 90 "rot $($angles[$i])" | Out-Null
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 50 + $i * 112, 280, 70, 40)
    $sh.TextFrame.TextRange.Text = 'Text'
    $sh.Rotation = $angles[$i]
  }

  # Flips.
  $s = Add-TitledSlide $pres 'Flip horizontal and vertical'
  $labels = 'none', 'flipH', 'flipV', 'both', 'flipH + rot 30', 'flipV + rot 30'
  foreach ($i in 0..5) {
    $sh = $s.Shapes.AddShape(8, 40 + $i * 112, 120, 90, 70) # msoShapeRightTriangle
    $sh.TextFrame.TextRange.Text = 'Ab'
    if ($i -in 1, 3, 4) { $sh.Flip(0) } # msoFlipHorizontal
    if ($i -in 2, 3, 5) { $sh.Flip(1) } # msoFlipVertical
    if ($i -ge 4) { $sh.Rotation = 30 }
    Add-Caption $s (40 + $i * 112) 200 90 $labels[$i] | Out-Null
    $sh = $s.Shapes.AddShape(45, 40 + $i * 112, 250, 90, 60) # msoShapeCurvedRightArrow
    if ($i -in 1, 3, 4) { $sh.Flip(0) }
    if ($i -in 2, 3, 5) { $sh.Flip(1) }
    if ($i -ge 4) { $sh.Rotation = 30 }
  }

  # Groups.
  $s = Add-TitledSlide $pres 'Groups'
  $make = {
    param($l, $t)
    $a = $s.Shapes.AddShape($msoShapeRectangle, $l, $t, 120, 70)
    $a.TextFrame.TextRange.Text = 'Group'
    $b = $s.Shapes.AddShape($msoShapeOval, $l + 80, $t + 40, 60, 60)
    $b.Fill.ForeColor.RGB = (Rgb 237 125 49)
    $c = $s.Shapes.AddShape(7, $l + 10, $t + 75, 50, 40) # msoShapeIsoscelesTriangle
    $c.Fill.ForeColor.RGB = (Rgb 112 173 71)
    $s.Shapes.Range([object[]]@($a.Name, $b.Name, $c.Name)).Group()
  }
  $g = & $make 40 110
  Add-Caption $s 40 250 150 'group' | Out-Null
  $g = & $make 210 110
  $g.Rotation = 25
  Add-Caption $s 210 250 150 'group rot 25' | Out-Null
  $g = & $make 380 110
  $g.Flip(0)
  Add-Caption $s 380 250 150 'group flipH' | Out-Null
  $g = & $make 550 110
  $g.Width = 100; $g.Height = 160
  Add-Caption $s 550 285 150 'group squashed' | Out-Null
  # A nested group, rotated.
  $inner = & $make 60 265
  $d = $s.Shapes.AddShape(92, 200, 270, 60, 60) # msoShape5pointStar
  $outer = $s.Shapes.Range([object[]]@($inner.Name, $d.Name)).Group()
  $outer.Rotation = -15

  # Connectors and arrowheads.
  $s = Add-TitledSlide $pres 'Connectors and arrowheads'
  $a = $s.Shapes.AddShape($msoShapeRoundedRectangle, 40, 110, 110, 60); $a.TextFrame.TextRange.Text = 'From'
  $b = $s.Shapes.AddShape($msoShapeRoundedRectangle, 270, 220, 110, 60); $b.TextFrame.TextRange.Text = 'To'
  $c = $s.Shapes.AddShape($msoShapeOval, 40, 300, 90, 60); $c.TextFrame.TextRange.Text = 'Also'
  $kinds = @(@(1, 4, 1), @(2, 3, 2), @(3, 4, 3)) # msoConnectorStraight/Elbow/Curve; sites
  $ends = @($a, $a, $c)
  foreach ($i in 0..2) {
    $cx = $s.Shapes.AddConnector($kinds[$i][0], 0, 0, 10, 10)
    $cx.ConnectorFormat.BeginConnect($ends[$i], $kinds[$i][1])
    $cx.ConnectorFormat.EndConnect($b, $kinds[$i][2])
    $cx.Line.EndArrowheadStyle = 2 # msoArrowheadTriangle
    $cx.Line.Weight = 1.5
  }
  # Arrowhead styles, lengths and widths on straight lines.
  $styles = @(@(2, 'triangle'), @(3, 'open'), @(4, 'stealth'), @(5, 'diamond'), @(6, 'oval'))
  foreach ($i in 0..4) {
    $y = 100 + $i * 30
    $ln = $s.Shapes.AddLine(430, $y, 560, $y)
    $ln.Line.Weight = 2
    $ln.Line.EndArrowheadStyle = $styles[$i][0]
    $ln.Line.BeginArrowheadStyle = $styles[(4 - $i)][0]
    Add-Caption $s 565 ($y - 6) 120 "$($styles[(4 - $i)][1]) / $($styles[$i][1])" | Out-Null
  }
  foreach ($i in 0..2) {
    $y = 265 + $i * 30
    $ln = $s.Shapes.AddLine(430, $y, 560, $y)
    $ln.Line.Weight = 3
    $ln.Line.EndArrowheadStyle = 2
    $ln.Line.EndArrowheadLength = $i + 1 # msoArrowheadShort/Medium/Long
    $ln.Line.EndArrowheadWidth = 3 - $i # msoArrowheadNarrow/Medium/Wide
    Add-Caption $s 565 ($y - 6) 120 "length $($i + 1), width $(3 - $i)" | Out-Null
  }

  # Dash styles and widths.
  $s = Add-TitledSlide $pres 'Line dashes and widths'
  $dashes = 'solid', 'square dot', 'round dot', 'dash', 'dash dot', 'dash dot dot', 'long dash',
    'long dash dot', 'long dash dot dot'
  foreach ($i in 0..8) {
    $y = 100 + $i * 30
    $ln = $s.Shapes.AddLine(40, $y, 300, $y)
    $ln.Line.Weight = 3
    $ln.Line.DashStyle = $i + 1 # MsoLineDashStyle 1..9
    Add-Caption $s 305 ($y - 6) 90 $dashes[$i] | Out-Null
  }
  $weights = 0.25, 0.5, 1, 2, 4, 8, 12
  foreach ($i in 0..6) {
    $y = 100 + $i * 36
    $ln = $s.Shapes.AddLine(420, $y, 620, $y)
    $ln.Line.Weight = [single]$weights[$i]
    $ln.Line.ForeColor.RGB = (Rgb 40 40 40)
    Add-Caption $s 625 ($y - 6) 60 "$($weights[$i]) pt" | Out-Null
  }
  # Outlines on shapes: thick, dashed, compound, round-joined.
  $s = Add-TitledSlide $pres 'Shape outlines'
  $specs = @(
    @('thick 8 pt', { param($l) $l.Weight = 8 }),
    @('dashed 3 pt', { param($l) $l.Weight = 3; $l.DashStyle = 4 }),
    @('double 6 pt', { param($l) $l.Weight = 6; $l.Style = 2 }), # msoLineThinThin
    @('thick-thin 8 pt', { param($l) $l.Weight = 8; $l.Style = 4 }), # msoLineThickThin
    @('no line', { param($l) $l.Visible = $msoFalse }),
    @('red 50% transparent', { param($l) $l.Weight = 10; $l.ForeColor.RGB = (Rgb 255 0 0); $l.Transparency = 0.5 })
  )
  foreach ($i in 0..5) {
    $l = 40 + ($i % 3) * 220; $t = 110 + [math]::Floor($i / 3) * 140
    $sh = $s.Shapes.AddShape(($msoShapeRectangle, 92)[$i % 2], $l, $t, 150, 90)
    & $specs[$i][1] $sh.Line
    Add-Caption $s $l ($t + 100) 150 $specs[$i][0] | Out-Null
  }

  # Adjusted shapes: Adjustments(1..n) moved away from the defaults.
  $s = Add-TitledSlide $pres 'Adjusted shapes'
  $adj = @(
    @($msoShapeRoundedRectangle, @(0.05), 'roundRect 0.05'),
    @($msoShapeRoundedRectangle, @(0.5), 'roundRect 0.5'),
    @(33, @(0.8, 0.2), 'rightArrow 0.8, 0.2'), # msoShapeRightArrow
    @(92, @(0.1), 'star5 0.1'), # msoShape5pointStar
    @(18, @(0.1), 'donut 0.1'), # msoShapeDonut
    @(20, @(45, 270, 0.15), 'blockArc 45, 270, 0.15'), # msoShapeBlockArc
    @(52, @(0.1, 0.4), 'chevron 0.1'), # msoShapeChevron
    @(105, @(-0.5, 1.2), 'wedgeRectCallout'), # msoShapeRectangularCallout
    @(10, @(0.1), 'hexagon 0.1'), # msoShapeHexagon
    @(13, @(0.4), 'can 0.4'), # msoShapeCan
    @(25, @(-180, 45), 'arc -180, 45'), # msoShapeArc: angles in degrees
    @(2, @(0.6), 'parallelogram 0.6') # msoShapeParallelogram
  )
  foreach ($i in 0..11) {
    $l = 30 + ($i % 6) * 112; $t = 110 + [math]::Floor($i / 6) * 140
    $sh = $s.Shapes.AddShape($adj[$i][0], $l + 10, $t, 90, 70)
    $vals = $adj[$i][1]
    for ($j = 0; $j -lt $vals.Count -and $j -lt $sh.Adjustments.Count; $j++) {
      $sh.Adjustments.Item($j + 1) = [single]$vals[$j]
    }
    Add-Caption $s $l ($t + 80) 110 $adj[$i][2] | Out-Null
  }
}
