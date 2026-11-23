# Builds pictures.pptx, a made-up deck of inserted pictures, and PowerPoint's reference
# PNGs: PNG, JPEG, PNG with alpha and SVG; stretching, cropping, rotation and flips,
# transparency, a recoloured transparent colour, outlines and crop-to-shape.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-pictures.ps1 [-Out <dir>]
param([string]$Out = $PSScriptRoot)
. "$PSScriptRoot\common.ps1"

$imgs = New-TestImages
try {
  New-TestDeck -Name pictures -Out $Out -Build {
    param($pres)
    # AddPicture(FileName, LinkToFile, SaveWithDocument, Left, Top, Width, Height)
    $add = { param($s, $file, $l, $t, $w = -1, $h = -1) $s.Shapes.AddPicture($file, $msoFalse, $msoTrue, $l, $t, $w, $h) }

    # 1. Formats at their own size and stretched.
    $s = Add-TitledSlide $pres 'PNG, JPEG, alpha PNG and SVG'
    $p = & $add $s $imgs.Png 30 100 160 120
    Add-Caption $s 30 224 160 'PNG' | Out-Null
    $p = & $add $s $imgs.Jpeg 200 100 160 120
    Add-Caption $s 200 224 160 'JPEG' | Out-Null
    $bg = $s.Shapes.AddShape($msoShapeRectangle, 370, 100, 150, 120)
    $bg.Fill.Patterned(36); $bg.Fill.ForeColor.RGB = (Rgb 150 150 150); $bg.Line.Visible = $msoFalse
    $p = & $add $s $imgs.Alpha 385 100 120 120
    Add-Caption $s 370 224 150 'PNG with alpha, over a grid' | Out-Null
    try {
      $p = & $add $s $imgs.Svg 530 100 165 110
      Add-Caption $s 530 224 165 'SVG' | Out-Null
    } catch { Add-Caption $s 530 160 165 'SVG rejected by PowerPoint' | Out-Null }
    $p = & $add $s $imgs.Png 30 260 300 100
    Add-Caption $s 30 362 300 'PNG stretched wide' | Out-Null
    $p = & $add $s $imgs.Jpeg 360 250 60 120
    Add-Caption $s 330 372 120 'JPEG squeezed' | Out-Null

    # 2. Cropping.
    $s = Add-TitledSlide $pres 'Cropping'
    $crops = @(@(0, 0, 0, 0, 'none'), @(80, 0, 0, 0, 'left 80'), @(0, 60, 0, 60, 'top and bottom 60'),
      @(40, 30, 120, 90, 'all four sides'), @(-40, -30, -40, -30, 'negative (padding)'))
    foreach ($i in 0..4) {
      $p = & $add $s $imgs.Png (30 + $i * 135) 120
      $pf = $p.PictureFormat
      $pf.CropLeft = [single]$crops[$i][0]; $pf.CropTop = [single]$crops[$i][1]
      $pf.CropRight = [single]$crops[$i][2]; $pf.CropBottom = [single]$crops[$i][3]
      $p.LockAspectRatio = $msoTrue
      $p.Width = 120
      if ($p.Height -gt 150) { $p.Height = 150 }
      # Cropping moves the picture's frame; put it back in its column.
      $p.Left = 30 + $i * 135; $p.Top = 110
      # An outline shows the frame, so negative crops (padding) are visible.
      $p.Line.Visible = $msoTrue; $p.Line.Weight = 1; $p.Line.ForeColor.RGB = (Rgb 90 90 90)
      Add-Caption $s (30 + $i * 135) 290 120 $crops[$i][4] | Out-Null
    }

    # 3. Rotation and flips.
    $s = Add-TitledSlide $pres 'Rotated and flipped pictures'
    $specs = @(@(0, '', 'none'), @(15, '', 'rot 15'), @(90, '', 'rot 90'), @(0, 'h', 'flipH'), @(0, 'v', 'flipV'), @(30, 'h', 'flipH + rot 30'))
    foreach ($i in 0..5) {
      $l = 40 + ($i % 3) * 220; $t = 100 + [math]::Floor($i / 3) * 150
      $p = & $add $s $imgs.Png $l $t 150 112
      if ($specs[$i][1] -eq 'h') { $p.Flip(0) }
      if ($specs[$i][1] -eq 'v') { $p.Flip(1) }
      $p.Rotation = [single]$specs[$i][0]
      Add-Caption $s $l ($t + 120) 150 $specs[$i][2] | Out-Null
    }

    # 4. Transparency, transparent colour, outlines, crop to shape.
    $s = Add-TitledSlide $pres 'Transparency, outlines and shapes'
    foreach ($i in 0..4) {
      $st = $s.Shapes.AddShape($msoShapeRectangle, 30, 110 + $i * 24, 660, 12)
      $st.Fill.ForeColor.RGB = (Rgb 30 30 30); $st.Line.Visible = $msoFalse
    }
    # COM has no picture-transparency property; a picture fill with transparency saves
    # the same <a:alphaModFix> on the blip.
    $p = $s.Shapes.AddShape($msoShapeRectangle, 40, 100, 150, 112)
    $p.Fill.UserPicture($imgs.Jpeg)
    $p.Fill.Transparency = 0.5
    $p.Line.Visible = $msoFalse
    Add-Caption $s 40 214 150 'picture fill 50% transparent' | Out-Null
    $p = & $add $s $imgs.Png 210 100 150 112
    $p.PictureFormat.TransparentBackground = $msoTrue
    $p.PictureFormat.TransparencyColor = (Rgb 60 110 210)
    Add-Caption $s 210 214 150 'blue set transparent' | Out-Null
    $p = & $add $s $imgs.Png 380 100 150 112
    $p.Line.Visible = $msoTrue; $p.Line.Weight = 6; $p.Line.ForeColor.RGB = (Rgb 20 20 20)
    Add-Caption $s 380 214 150 'outline 6 pt' | Out-Null
    $p = & $add $s $imgs.Png 550 100 140 112
    $p.AutoShapeType = $msoShapeOval
    Add-Caption $s 550 214 140 'cropped to an ellipse' | Out-Null
    $p = & $add $s $imgs.Png 40 250 150 112
    $p.AutoShapeType = 92 # msoShape5pointStar
    Add-Caption $s 40 364 150 'cropped to a star' | Out-Null
    $p = & $add $s $imgs.Jpeg 210 250 150 112
    $p.PictureFormat.ColorType = 2 # msoPictureGrayscale
    Add-Caption $s 210 364 150 'greyscale' | Out-Null
    $p = & $add $s $imgs.Jpeg 380 250 150 112
    $p.PictureFormat.Brightness = 0.7
    $p.PictureFormat.Contrast = 0.3
    Add-Caption $s 380 364 150 'brightness 0.7, contrast 0.3' | Out-Null
    $p = & $add $s $imgs.Jpeg 550 250 140 112
    $p.PictureFormat.ColorType = 4 # msoPictureWatermark
    Add-Caption $s 550 364 140 'washout' | Out-Null
  }
} finally { Remove-TestImages $imgs }
