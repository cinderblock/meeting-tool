# Shared by the make-*.ps1 deck generators: runs desktop PowerPoint hidden over COM,
# builds one deck, saves it and exports PowerPoint's own render of every slide as the
# fidelity harness's reference PNGs (<name>-<n>.png, 1280 x 720 by default).
#
# Dot-source it, then call New-TestDeck:
#
#   . "$PSScriptRoot\common.ps1"
#   New-TestDeck -Name text -Out $Out -Build { param($pres) ... }
#
# PowerPoint must not already be running: COM would attach to the user's own instance.
# Positions are in points: the 16:9 slide is 720 x 405.

$ErrorActionPreference = 'Stop'

# PpSlideLayout
$ppLayoutTitle = 1; $ppLayoutText = 2; $ppLayoutTwoColumnText = 3; $ppLayoutTable = 4
$ppLayoutTitleOnly = 11; $ppLayoutBlank = 12
# MsoAutoShapeType
$msoShapeRectangle = 1; $msoShapeRoundedRectangle = 5; $msoShapeOval = 9
# MsoTriState
$msoTrue = -1; $msoFalse = 0

function New-TestDeck {
  param(
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][string]$Out,
    [Parameter(Mandatory)][scriptblock]$Build,
    [int]$Width = 1280,
    [int]$Height = 720
  )
  if (Get-Process POWERPNT -ErrorAction SilentlyContinue) {
    throw 'PowerPoint is running; close it first (COM would attach to it).'
  }
  $Out = (New-Item -ItemType Directory -Force $Out).FullName
  $app = New-Object -ComObject PowerPoint.Application
  # The process COM just started, so it can be ended by PID if Quit() leaves it behind.
  $ppPid = (Get-Process POWERPNT -ErrorAction SilentlyContinue | Select-Object -First 1).Id
  try {
    $pres = $app.Presentations.Add($msoFalse) # WithWindow = msoFalse: stays off screen
    $pres.PageSetup.SlideSize = 15 # ppSlideSizeOnScreen16x9
    try { & $Build $pres }
    catch { throw "$($_.Exception.Message)`n$($_.ScriptStackTrace)" }

    $pptx = Join-Path $Out "$Name.pptx"
    if (Test-Path $pptx) { Remove-Item $pptx }
    Get-ChildItem $Out -Filter "$Name-*.png" |
      Where-Object { $_.Name -match "^$([regex]::Escape($Name))-\d+\.png$" } |
      Remove-Item
    $pres.SaveAs($pptx, 24) # ppSaveAsOpenXMLPresentation
    $n = $pres.Slides.Count
    # PowerPoint's own PNG export dithers to a 256-colour palette whenever it can, so
    # export BMP (exact 24-bit colour) and convert it to PNG losslessly.
    Add-Type -AssemblyName System.Drawing
    $bmp = Join-Path ([IO.Path]::GetTempPath()) "pptx-export-$PID.bmp"
    try {
      foreach ($i in 1..$n) {
        $pres.Slides($i).Export($bmp, 'BMP', $Width, $Height)
        $img = [Drawing.Image]::FromFile($bmp)
        try { $img.Save((Join-Path $Out "$Name-$i.png"), [Drawing.Imaging.ImageFormat]::Png) }
        finally { $img.Dispose() }
      }
    } finally { if (Test-Path $bmp) { Remove-Item $bmp } }
    $pres.Close()
    "Wrote $pptx and $n PNGs"
  } finally {
    $app.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) | Out-Null
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    if ($ppPid) {
      $p = Get-Process -Id $ppPid -ErrorAction SilentlyContinue
      if ($p -and -not $p.WaitForExit(10000)) { Stop-Process -Id $ppPid -Force }
    }
  }
}

# A slide with only a title (layout "Title Only").
function Add-TitledSlide($pres, [string]$title, [int]$layout = $ppLayoutTitleOnly) {
  $s = $pres.Slides.Add($pres.Slides.Count + 1, $layout)
  $s.Shapes(1).TextFrame.TextRange.Text = $title
  $s
}

# A text box; -Outline draws its frame so insets, anchoring and wrapping show.
function Add-Text($slide, [double]$l, [double]$t, [double]$w, [double]$h, [string]$text,
  [double]$size = 0, [switch]$Outline) {
  $b = $slide.Shapes.AddTextbox(1, $l, $t, $w, $h) # msoTextOrientationHorizontal
  $b.TextFrame.TextRange.Text = $text
  if ($size) { $b.TextFrame.TextRange.Font.Size = $size }
  if ($Outline) {
    $b.Line.Visible = $msoTrue
    $b.Line.ForeColor.RGB = 0x808080
    $b.Line.Weight = 0.75
  }
  $b
}

# A small caption under a shape, so a reference PNG says what it shows.
function Add-Caption($slide, [double]$l, [double]$t, [double]$w, [string]$text) {
  $b = $slide.Shapes.AddTextbox(1, $l, $t, $w, 14)
  $b.TextFrame.TextRange.Text = $text
  $b.TextFrame.TextRange.Font.Size = 8
  $b.TextFrame.TextRange.ParagraphFormat.Alignment = 2 # ppAlignCenter
  $b.TextFrame.MarginLeft = [single]0; $b.TextFrame.MarginRight = [single]0
  $b.TextFrame.MarginTop = [single]0; $b.TextFrame.MarginBottom = [single]0
  $b
}

# Test pictures, drawn here so nothing real goes in a deck: a quadrant chart (so crops,
# flips and rotation show which way round they are), the same with a transparent
# background, and a photo-like gradient as JPEG. Returns their paths in $env:TEMP.
function New-TestImages {
  Add-Type -AssemblyName System.Drawing
  $dir = Join-Path ([IO.Path]::GetTempPath()) "pptx-test-images-$PID"
  New-Item -ItemType Directory -Force $dir | Out-Null
  $draw = {
    param([int]$w, [int]$h, [bool]$alpha)
    $bmp = New-Object Drawing.Bitmap $w, $h, ([Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
    if ($alpha) { $g.Clear([Drawing.Color]::Transparent) } else {
      $quads = @([Drawing.Color]::FromArgb(230, 80, 70), [Drawing.Color]::FromArgb(70, 160, 90),
        [Drawing.Color]::FromArgb(60, 110, 210), [Drawing.Color]::FromArgb(240, 190, 40))
      foreach ($q in 0..3) {
        $br = New-Object Drawing.SolidBrush $quads[$q]
        $g.FillRectangle($br, ($q % 2) * $w / 2, [math]::Floor($q / 2) * $h / 2, $w / 2, $h / 2)
      }
      $pen = New-Object Drawing.Pen ([Drawing.Color]::FromArgb(128, 255, 255, 255)), 1
      for ($x = 0; $x -lt $w; $x += 20) { $g.DrawLine($pen, $x, 0, $x, $h) }
      for ($y = 0; $y -lt $h; $y += 20) { $g.DrawLine($pen, 0, $y, $w, $y) }
    }
    $g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(200, 255, 255, 255))), $w * 0.3, $h * 0.3, $w * 0.4, $h * 0.4)
    $g.DrawEllipse((New-Object Drawing.Pen ([Drawing.Color]::Black), 3), $w * 0.3, $h * 0.3, $w * 0.4, $h * 0.4)
    $font = New-Object Drawing.Font 'Arial', ($h / 8), ([Drawing.FontStyle]::Bold)
    $labels = 'A', 'B', 'C', 'D'
    foreach ($q in 0..3) {
      $g.DrawString($labels[$q], $font, [Drawing.Brushes]::Black, ($q % 2) * $w / 2 + 8, [math]::Floor($q / 2) * $h / 2 + 6)
    }
    $g.DrawString('UP', $font, [Drawing.Brushes]::Black, $w * 0.41, $h * 0.42)
    $g.Dispose()
    $bmp
  }
  $png = Join-Path $dir 'quadrants.png'
  $bmp = & $draw 320 240 $false; $bmp.Save($png, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  $alphaPng = Join-Path $dir 'alpha.png'
  $bmp = & $draw 240 240 $true; $bmp.Save($alphaPng, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()

  $jpg = Join-Path $dir 'gradient.jpg'
  $bmp = New-Object Drawing.Bitmap 400, 300
  $g = [Drawing.Graphics]::FromImage($bmp)
  $rect = New-Object Drawing.Rectangle 0, 0, 400, 300
  $lg = New-Object Drawing.Drawing2D.LinearGradientBrush $rect, ([Drawing.Color]::FromArgb(30, 60, 120)), ([Drawing.Color]::FromArgb(250, 200, 120)), 35.0
  $g.FillRectangle($lg, $rect)
  $g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(255, 240, 200))), 270, 40, 70, 70)
  $hill = [Drawing.Point[]]@((New-Object Drawing.Point 0, 300), (New-Object Drawing.Point 0, 210), (New-Object Drawing.Point 120, 160), (New-Object Drawing.Point 260, 230), (New-Object Drawing.Point 400, 180), (New-Object Drawing.Point 400, 300))
  $g.FillPolygon((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(40, 90, 50))), $hill)
  $g.Dispose()
  $codec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $ep = New-Object Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality), 85L
  $bmp.Save($jpg, $codec, $ep); $bmp.Dispose()

  # A small tile for picture-tiled fills.
  $tile = Join-Path $dir 'tile.png'
  $bmp = New-Object Drawing.Bitmap 32, 32
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.Clear([Drawing.Color]::FromArgb(250, 245, 230))
  $g.FillRectangle((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(200, 90, 60))), 0, 0, 16, 16)
  $g.FillRectangle((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(60, 120, 180))), 16, 16, 16, 16)
  $g.Dispose(); $bmp.Save($tile, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()

  # An SVG: shapes, a gradient and text, with no external references.
  $svg = Join-Path $dir 'drawing.svg'
  @'
<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2a6fdb"/><stop offset="1" stop-color="#7fd1ae"/>
    </linearGradient>
  </defs>
  <rect x="5" y="5" width="290" height="190" rx="24" fill="url(#g)" stroke="#123" stroke-width="4"/>
  <circle cx="80" cy="100" r="50" fill="#fff" fill-opacity="0.7"/>
  <path d="M160 160 L210 40 L260 160 Z" fill="#f4b400" stroke="#123" stroke-width="3"/>
  <text x="80" y="110" font-family="Arial" font-size="28" text-anchor="middle" fill="#123">SVG</text>
</svg>
'@ | Set-Content -Encoding UTF8 $svg

  [pscustomobject]@{ Dir = $dir; Png = $png; Alpha = $alphaPng; Jpeg = $jpg; Tile = $tile; Svg = $svg }
}

function Remove-TestImages($imgs) {
  foreach ($f in $imgs.Png, $imgs.Alpha, $imgs.Jpeg, $imgs.Tile, $imgs.Svg) {
    if (Test-Path $f) { Remove-Item $f }
  }
  Remove-Item $imgs.Dir # empty by now; fails loudly if not
}

# COM colours are BGR: 0xBBGGRR.
function Rgb([int]$r, [int]$g, [int]$b) { $r + 256 * $g + 65536 * $b }
