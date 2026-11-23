# Builds fills.pptx, a made-up deck of fills, and PowerPoint's reference PNGs: solid
# fills with transparency, linear and radial gradients, picture and pattern fills, theme
# colours with tint and shade, shape style presets, and gradient, picture and pattern
# slide backgrounds.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-fills.ps1 [-Out <dir>]
param([string]$Out = $PSScriptRoot)
. "$PSScriptRoot\common.ps1"

$imgs = New-TestImages
try {
  New-TestDeck -Name fills -Out $Out -Build {
    param($pres)

    # 1. Solid fills with transparency, over stripes so the transparency shows.
    $s = Add-TitledSlide $pres 'Solid fills and transparency'
    foreach ($i in 0..4) {
      $st = $s.Shapes.AddShape($msoShapeRectangle, 40, 110 + $i * 45, 640, 22)
      $st.Fill.ForeColor.RGB = (Rgb 30 30 30); $st.Line.Visible = $msoFalse
    }
    $alphas = 0, 0.25, 0.5, 0.75, 0.9
    foreach ($i in 0..4) {
      $sh = $s.Shapes.AddShape($msoShapeOval, 60 + $i * 125, 120, 110, 110)
      $sh.Fill.ForeColor.RGB = (Rgb 0 120 215)
      $sh.Fill.Transparency = [single]$alphas[$i]
      $sh.Line.Visible = $msoFalse
      $sh = $s.Shapes.AddShape($msoShapeRectangle, 60 + $i * 125, 250, 110, 80)
      $sh.Fill.ForeColor.RGB = (Rgb 230 60 40)
      $sh.Fill.Transparency = [single]$alphas[$i]
      $sh.Line.ForeColor.RGB = (Rgb 230 60 40)
      $sh.Line.Weight = 4
      $sh.Line.Transparency = [single]$alphas[$i]
      Add-Caption $s (60 + $i * 125) 345 110 "$([int]($alphas[$i] * 100))% transparent" | Out-Null
    }

    # 2. Linear gradients.
    $s = Add-TitledSlide $pres 'Linear gradients'
    $angles = 0, 45, 90, 135, 270
    foreach ($i in 0..4) {
      $sh = $s.Shapes.AddShape($msoShapeRectangle, 40 + $i * 132, 110, 120, 100)
      $sh.Fill.TwoColorGradient(1, 1) # msoGradientHorizontal, variant 1
      $sh.Fill.ForeColor.RGB = (Rgb 255 255 255)
      $sh.Fill.BackColor.RGB = (Rgb 0 90 180)
      $sh.Fill.GradientAngle = [single]$angles[$i]
      Add-Caption $s (40 + $i * 132) 214 120 "two stops, $($angles[$i])" | Out-Null
    }
    # Multi-stop, with a transparent stop, and a rotated shape with a gradient.
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 40, 250, 250, 100)
    $sh.Fill.TwoColorGradient(1, 1)
    $sh.Fill.GradientStops.Insert((Rgb 255 0 0), 0)
    $sh.Fill.GradientStops.Insert((Rgb 255 200 0), 0.33)
    $sh.Fill.GradientStops.Insert((Rgb 0 170 80), 0.66)
    $sh.Fill.GradientStops.Insert((Rgb 0 80 200), 1)
    while ($sh.Fill.GradientStops.Count -gt 4) { $sh.Fill.GradientStops.Delete($sh.Fill.GradientStops.Count) }
    $sh.Fill.GradientAngle = 0
    Add-Caption $s 40 354 250 'four stops' | Out-Null
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 310, 250, 160, 100)
    $sh.Fill.TwoColorGradient(1, 1)
    $sh.Fill.ForeColor.RGB = (Rgb 120 0 160); $sh.Fill.BackColor.RGB = (Rgb 120 0 160)
    $sh.Fill.GradientStops(2).Transparency = 1
    $sh.Fill.GradientAngle = 0
    Add-Caption $s 310 354 160 'to transparent' | Out-Null
    $sh = $s.Shapes.AddShape($msoShapeRoundedRectangle, 510, 250, 160, 100)
    $sh.Fill.TwoColorGradient(1, 1)
    $sh.Fill.ForeColor.RGB = (Rgb 250 250 250); $sh.Fill.BackColor.RGB = (Rgb 200 60 30)
    $sh.Fill.GradientAngle = 90
    $sh.Rotation = 30
    Add-Caption $s 510 354 160 'rotated shape, 90' | Out-Null

    # 3. Radial, rectangular and path gradients, and PowerPoint's preset gradients.
    $s = Add-TitledSlide $pres 'Radial and path gradients'
    # MsoGradientStyle: FromCenter 7, FromCorner 5; variants pick the corner or direction.
    $specs = @(@(7, 1, 'from centre 1'), @(7, 2, 'from centre 2'), @(5, 1, 'from corner 1'), @(5, 3, 'from corner 3'), @(5, 4, 'from corner 4'))
    foreach ($i in 0..4) {
      $sh = $s.Shapes.AddShape(($msoShapeOval, $msoShapeRectangle)[$i % 2], 40 + $i * 132, 110, 120, 100)
      $sh.Fill.TwoColorGradient($specs[$i][0], $specs[$i][1])
      $sh.Fill.ForeColor.RGB = (Rgb 255 240 120)
      $sh.Fill.BackColor.RGB = (Rgb 200 40 40)
      Add-Caption $s (40 + $i * 132) 214 120 $specs[$i][2] | Out-Null
    }
    # MsoPresetGradientType: EarlySunset 1, Ocean 7, Rainbow 16, Silver 21
    $presets = @(@(1, 'early sunset'), @(7, 'ocean'), @(16, 'rainbow'), @(21, 'silver'))
    foreach ($i in 0..3) {
      $sh = $s.Shapes.AddShape($msoShapeRectangle, 40 + $i * 165, 250, 150, 90)
      $sh.Fill.PresetGradient(1, 1, $presets[$i][0])
      Add-Caption $s (40 + $i * 165) 344 150 "preset $($presets[$i][1])" | Out-Null
    }

    # 4. Picture and pattern fills.
    $s = Add-TitledSlide $pres 'Picture and pattern fills'
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 40, 100, 150, 110)
    $sh.Fill.UserPicture($imgs.Png)
    Add-Caption $s 40 212 150 'picture, stretched' | Out-Null
    $sh = $s.Shapes.AddShape($msoShapeOval, 210, 100, 150, 110)
    $sh.Fill.UserPicture($imgs.Png)
    Add-Caption $s 210 212 150 'picture in an ellipse' | Out-Null
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 380, 100, 150, 110)
    $sh.Fill.UserTextured($imgs.Tile)
    Add-Caption $s 380 212 150 'picture, tiled' | Out-Null
    $sh = $s.Shapes.AddShape(92, 550, 100, 130, 110) # msoShape5pointStar
    $sh.Fill.UserPicture($imgs.Jpeg)
    $sh.Fill.Transparency = 0.4
    Add-Caption $s 550 212 130 'JPEG, 40% transparent' | Out-Null
    # MsoPatternType: a few of the 48.
    $patterns = @(@(1, '10%'), @(7, '70%'), @(15, 'dark down diagonal'), @(21, 'wide up diagonal'), @(36, 'small grid'), @(46, 'weave'), @(48, 'zigzag'), @(29, 'dashed horizontal'))
    foreach ($i in 0..7) {
      $sh = $s.Shapes.AddShape($msoShapeRectangle, 40 + $i * 82, 260, 72, 72)
      $sh.Fill.Patterned($patterns[$i][0])
      $sh.Fill.ForeColor.RGB = (Rgb 0 80 160)
      $sh.Fill.BackColor.RGB = (Rgb 230 240 255)
      Add-Caption $s (36 + $i * 82) 336 80 $patterns[$i][1] | Out-Null
    }

    # 5. Theme colours, with tint/shade and brightness.
    $s = Add-TitledSlide $pres 'Theme colours, tint and shade'
    $levels = 0.8, 0.6, 0.4, 0, -0.25, -0.5
    foreach ($c in 0..5) {
      foreach ($r in 0..5) {
        $sh = $s.Shapes.AddShape($msoShapeRectangle, 60 + $c * 100, 95 + $r * 40, 90, 34)
        $sh.Fill.ForeColor.ObjectThemeColor = 5 + $c # msoThemeColorAccent1..6
        $sh.Fill.ForeColor.Brightness = [single]$levels[$r]
        $sh.Line.Visible = $msoFalse
      }
      Add-Caption $s (60 + $c * 100) 340 90 "accent $($c + 1)" | Out-Null
    }
    foreach ($r in 0..5) { Add-Caption $s 0 (106 + $r * 40) 58 "$($levels[$r])" | Out-Null }
    # TintAndShade (the older property) and the text/background theme colours.
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 60, 360, 90, 30)
    $sh.Fill.ForeColor.ObjectThemeColor = 5; $sh.Fill.ForeColor.TintAndShade = 0.5
    $sh.TextFrame.TextRange.Text = 'tint 0.5'; $sh.TextFrame.TextRange.Font.Size = 9
    $sh = $s.Shapes.AddShape($msoShapeRectangle, 160, 360, 90, 30)
    $sh.Fill.ForeColor.ObjectThemeColor = 5; $sh.Fill.ForeColor.TintAndShade = -0.5
    $sh.TextFrame.TextRange.Text = 'shade 0.5'; $sh.TextFrame.TextRange.Font.Size = 9
    foreach ($i in 0..3) {
      $sh = $s.Shapes.AddShape($msoShapeRectangle, 300 + $i * 95, 360, 90, 30)
      $sh.Fill.ForeColor.ObjectThemeColor = 1 + $i # msoThemeColorDark1, Light1, Dark2, Light2
      $sh.Line.ForeColor.RGB = (Rgb 128 128 128)
      $sh.TextFrame.TextRange.Text = ('dark 1', 'light 1', 'dark 2', 'light 2')[$i]
      $sh.TextFrame.TextRange.Font.Size = 9
      $sh.TextFrame.TextRange.Font.Color.ObjectThemeColor = (2, 1, 4, 3)[$i]
    }

    # 6. Shape style presets (the Shape Styles gallery).
    $s = Add-TitledSlide $pres 'Shape style presets'
    $styles = 1, 7, 13, 20, 27, 34, 41, 42, 43, 50, 57, 64, 71, 77
    foreach ($i in 0..13) {
      $l = 40 + ($i % 7) * 95; $t = 110 + [math]::Floor($i / 7) * 140
      $sh = $s.Shapes.AddShape($msoShapeRoundedRectangle, $l, $t, 85, 80)
      try { $sh.ShapeStyle = $styles[$i] } catch { $sh.TextFrame.TextRange.Text = 'rejected' }
      $sh.TextFrame.TextRange.Text = "Style $($styles[$i])"
      Add-Caption $s $l ($t + 86) 85 "preset $($styles[$i])" | Out-Null
    }

    # 7-10. Slide backgrounds: gradient, picture, tiled picture, pattern.
    $s = Add-TitledSlide $pres 'Gradient background'
    $s.FollowMasterBackground = $msoFalse
    $s.Background.Fill.TwoColorGradient(1, 1)
    $s.Background.Fill.ForeColor.RGB = (Rgb 210 230 255)
    $s.Background.Fill.BackColor.RGB = (Rgb 20 50 110)
    $s.Background.Fill.GradientAngle = 60
    $s = Add-TitledSlide $pres 'Radial gradient background'
    $s.FollowMasterBackground = $msoFalse
    $s.Background.Fill.TwoColorGradient(7, 1)
    $s.Background.Fill.ForeColor.RGB = (Rgb 255 255 230)
    $s.Background.Fill.BackColor.RGB = (Rgb 240 150 60)
    $s = Add-TitledSlide $pres 'Picture background'
    $s.FollowMasterBackground = $msoFalse
    $s.Background.Fill.UserPicture($imgs.Jpeg)
    $s = Add-TitledSlide $pres 'Tiled picture background'
    $s.FollowMasterBackground = $msoFalse
    $s.Background.Fill.UserTextured($imgs.Tile)
    $s = Add-TitledSlide $pres 'Pattern background'
    $s.FollowMasterBackground = $msoFalse
    $s.Background.Fill.Patterned(36) # msoPatternSmallGrid
    $s.Background.Fill.ForeColor.RGB = (Rgb 180 200 220)
    $s.Background.Fill.BackColor.RGB = (Rgb 255 255 255)
    $s = Add-TitledSlide $pres 'Solid background, theme colour'
    $s.FollowMasterBackground = $msoFalse
    $s.Background.Fill.Solid()
    $s.Background.Fill.ForeColor.ObjectThemeColor = 4 # msoThemeColorLight2
  }
} finally { Remove-TestImages $imgs }
