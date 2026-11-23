# Builds text.pptx, a made-up deck of text formatting, and PowerPoint's reference PNGs:
# sizes, styles, colours, alignment, line and paragraph spacing, bullets and numbering,
# indents, insets, anchoring, wrapping, columns, autofit and theme fonts.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-text.ps1 [-Out <dir>]
param([string]$Out = $PSScriptRoot)
. "$PSScriptRoot\common.ps1"

$themeFonts = 'C:\Program Files\Microsoft Office\root\Document Themes 16\Theme Fonts'
$lorem = 'The quick brown fox jumps over the lazy dog while the committee reviews ' +
  'the minutes, the budget and the schedule for the spring garden project.'
$short = 'The quick brown fox jumps over the lazy dog by the pond.'

New-TestDeck -Name text -Out $Out -Build {
  param($pres)

  # 1. Title slide.
  $s = $pres.Slides.Add(1, $ppLayoutTitle)
  $s.Shapes(1).TextFrame.TextRange.Text = 'Text fidelity deck'
  $s.Shapes(2).TextFrame.TextRange.Text = 'Made-up content: sizes, styles, spacing and lists'

  # 2. Font sizes.
  $s = Add-TitledSlide $pres 'Font sizes'
  $y = 95
  foreach ($size in 8, 12, 16, 20, 28, 36, 48) {
    $b = Add-Text $s 60 $y 600 ($size * 1.4) "$size pt: Sphinx of black quartz" $size
    $y += $size * 1.25 + 4
  }

  # 3. Run styles and colours.
  $s = Add-TitledSlide $pres 'Bold, italic, underline, strike, colour'
  $text = "Regular bold italic underline double strike all four`r" +
    "Red green blue accent 2, accent 1 darker 50%`r" +
    "Highlighted, superscript and subscript, small caps, ALL CAPS, spaced out"
  $b = Add-Text $s 60 100 600 260 $text 24
  $tr = $b.TextFrame2.TextRange
  # Formats the first occurrence of $needle (a whole word or phrase) in the box.
  function Style([string]$needle, [scriptblock]$apply) {
    $at = $tr.Text.IndexOf($needle)
    if ($at -lt 0) { throw "not found: $needle" }
    & $apply $tr.Characters($at + 1, $needle.Length).Font
  }
  Style 'bold' { param($f) $f.Bold = $msoTrue }
  Style 'italic' { param($f) $f.Italic = $msoTrue }
  Style 'underline' { param($f) $f.UnderlineStyle = 1 } # msoUnderlineSingleLine
  Style 'double' { param($f) $f.UnderlineStyle = 3 } # msoUnderlineDoubleLine
  Style 'strike' { param($f) $f.Strike = 1 } # msoSingleStrike
  Style 'all four' { param($f) $f.Bold = $msoTrue; $f.Italic = $msoTrue; $f.UnderlineStyle = 1; $f.Strike = 1 }
  Style 'Red' { param($f) $f.Fill.ForeColor.RGB = (Rgb 220 30 30) }
  Style 'green' { param($f) $f.Fill.ForeColor.RGB = (Rgb 20 150 60) }
  Style 'blue' { param($f) $f.Fill.ForeColor.RGB = (Rgb 30 70 200) }
  Style 'accent 2' { param($f) $f.Fill.ForeColor.ObjectThemeColor = 6 } # msoThemeColorAccent2
  Style 'accent 1 darker 50%' { param($f) $f.Fill.ForeColor.ObjectThemeColor = 5; $f.Fill.ForeColor.Brightness = -0.5 }
  Style 'Highlighted' { param($f) $f.Highlight.RGB = (Rgb 255 255 0) }
  Style 'superscript' { param($f) $f.Superscript = $msoTrue }
  Style 'subscript' { param($f) $f.Subscript = $msoTrue }
  Style 'small caps' { param($f) $f.Smallcaps = $msoTrue }
  Style 'ALL CAPS' { param($f) $f.Allcaps = $msoTrue }
  Style 'spaced out' { param($f) $f.Spacing = 4 }

  # 4. Alignment.
  $s = Add-TitledSlide $pres 'Left, centre, right, justify'
  $names = 'Left', 'Centre', 'Right', 'Justify'
  foreach ($i in 0..3) {
    $b = Add-Text $s (40 + $i * 165) 100 155 280 "$($names[$i]): $lorem" 14 -Outline
    $b.TextFrame.TextRange.ParagraphFormat.Alignment = $i + 1 # ppAlignLeft..ppAlignJustify
  }

  # 5. Line spacing and space before/after.
  $s = Add-TitledSlide $pres 'Line spacing, space before and after'
  $labels = 'Single', '1.5 lines', 'Exactly 30 pt', '0.8 lines'
  foreach ($i in 0..3) {
    $b = Add-Text $s (40 + $i * 165) 95 155 120 "$($labels[$i]): $short" 12 -Outline
    $pf = $b.TextFrame2.TextRange.ParagraphFormat
    switch ($i) {
      0 { $pf.SpaceWithin = 1 }
      1 { $pf.SpaceWithin = 1.5 }
      2 { $pf.LineRuleWithin = $msoFalse; $pf.SpaceWithin = 30 }
      3 { $pf.SpaceWithin = 0.8 }
    }
  }
  $b = Add-Text $s 40 260 310 120 "No space around`rSpace before 18 pt`rSpace after 12 pt`rNext paragraph" 14 -Outline
  $b.TextFrame2.TextRange.Paragraphs(2).ParagraphFormat.SpaceBefore = 18
  $b.TextFrame2.TextRange.Paragraphs(3).ParagraphFormat.SpaceAfter = 12
  $b = Add-Text $s 370 260 310 120 "Before and after in lines`rSpace before 1 line`rSpace after 0.5 lines`rNext paragraph" 14 -Outline
  $pf = $b.TextFrame2.TextRange.Paragraphs(2).ParagraphFormat
  $pf.LineRuleBefore = $msoTrue; $pf.SpaceBefore = 1
  $pf = $b.TextFrame2.TextRange.Paragraphs(3).ParagraphFormat
  $pf.LineRuleAfter = $msoTrue; $pf.SpaceAfter = 0.5

  # 6. The master's bullets at five levels.
  $s = Add-TitledSlide $pres 'Bullets from the master, five levels' $ppLayoutText
  $body = $s.Shapes(2)
  $body.TextFrame.TextRange.Text = "Level one`rLevel two`rLevel three`rLevel four`rLevel five`rBack to level one`rNo bullet on this paragraph"
  foreach ($i in 2..5) { $body.TextFrame.TextRange.Paragraphs($i).IndentLevel = $i }
  $body.TextFrame.TextRange.Paragraphs(7).ParagraphFormat.Bullet.Visible = $msoFalse

  # 7. Character bullets set on the paragraph.
  $s = Add-TitledSlide $pres 'Character bullets'
  $b = Add-Text $s 60 100 300 260 "Bullet dot`rEn dash`rArrow from Wingdings`rCheck mark from Wingdings`rBig red square`rPicture-free star" 20
  $chars = @(@(8226, ''), @(8211, ''), @(216, 'Wingdings'), @(252, 'Wingdings'), @(167, 'Wingdings'), @(9733, 'Segoe UI Symbol'))
  foreach ($i in 0..5) {
    $bl = $b.TextFrame.TextRange.Paragraphs($i + 1).ParagraphFormat.Bullet
    $bl.Type = 1 # ppBulletUnnumbered
    $bl.Character = $chars[$i][0]
    if ($chars[$i][1]) { $bl.Font.Name = $chars[$i][1] }
    if ($i -eq 4) { $bl.Font.Color.RGB = (Rgb 200 0 0); $bl.RelativeSize = 1.4 }
  }
  $b2 = Add-Text $s 380 100 300 260 "Indented level`rSecond level`rThird level`rBack out" 18
  foreach ($i in 1..4) {
    $pf = $b2.TextFrame2.TextRange.Paragraphs($i).ParagraphFormat
    $pf.Bullet.Type = 1 # msoBulletUnnumbered
    $pf.Bullet.Character = 8226
    $pf.IndentLevel = (1, 2, 3, 1)[$i - 1]
    $pf.LeftIndent = 20 * $pf.IndentLevel
    $pf.FirstLineIndent = -14
  }

  # 8. Numbered lists in several schemes.
  $s = Add-TitledSlide $pres 'Numbered lists'
  # MsoNumberedBulletStyle: ArabicPeriod 3, AlphaLCParenRight 9, RomanUCPeriod 7,
  # AlphaUCPeriod 1, ArabicParenRight 2, RomanLCParenBoth 4
  $schemes = @(@(3, 1, '1. 2. 3.'), @(9, 1, 'a) b) c)'), @(7, 1, 'I. II. III.'), @(1, 1, 'A. B. C.'), @(2, 4, 'from 4)'), @(4, 1, '(i) (ii)'))
  foreach ($i in 0..5) {
    $l = 40 + ($i % 3) * 220; $t = 95 + [math]::Floor($i / 3) * 150
    $b = Add-Text $s $l $t 200 130 "$($schemes[$i][2]) first`rSecond item`rThird item" 16 -Outline
    $bl = $b.TextFrame2.TextRange.ParagraphFormat.Bullet
    $bl.Type = 2 # msoBulletNumbered
    $bl.Style = $schemes[$i][0]
    $bl.StartValue = $schemes[$i][1]
    $b.TextFrame2.TextRange.ParagraphFormat.LeftIndent = 24
    $b.TextFrame2.TextRange.ParagraphFormat.FirstLineIndent = -24
  }

  # 9. Indents.
  $s = Add-TitledSlide $pres 'Indents'
  $specs = @(@(0, 0, 'No indent'), @(36, 0, 'Left 36 pt'), @(0, 36, 'First line 36 pt'), @(36, -36, 'Hanging 36 pt'))
  foreach ($i in 0..3) {
    $b = Add-Text $s (40 + $i * 165) 100 155 260 "$($specs[$i][2]): $lorem" 13 -Outline
    $pf = $b.TextFrame2.TextRange.ParagraphFormat
    $pf.LeftIndent = $specs[$i][0]
    $pf.FirstLineIndent = $specs[$i][1]
  }

  # 10. Insets.
  $s = Add-TitledSlide $pres 'Text box insets'
  $insets = @(@(0, 0, 0, 0, 'Zero insets'), @(7.2, 3.6, 7.2, 3.6, 'Default insets'), @(24, 24, 24, 24, '24 pt all round'), @(40, 0, 0, 30, 'Left 40, bottom 30'))
  foreach ($i in 0..3) {
    $b = Add-Text $s (40 + $i * 165) 100 155 200 "$($insets[$i][4]): $lorem" 13 -Outline
    $b.TextFrame.AutoSize = 0 # ppAutoSizeNone
    $b.Height = 200
    $tf = $b.TextFrame
    $tf.MarginLeft = [single]$insets[$i][0]; $tf.MarginTop = [single]$insets[$i][1]
    $tf.MarginRight = [single]$insets[$i][2]; $tf.MarginBottom = [single]$insets[$i][3]
    $b.Fill.Visible = $msoTrue; $b.Fill.ForeColor.RGB = (Rgb 235 240 250)
  }

  # 11. Vertical anchoring.
  $s = Add-TitledSlide $pres 'Anchoring top, middle, bottom'
  $anchors = @(@(1, 'Top'), @(3, 'Middle'), @(4, 'Bottom'), @(3, 'Middle, centred box'))
  foreach ($i in 0..3) {
    $b = Add-Text $s (40 + $i * 165) 100 155 260 "$($anchors[$i][1])`rtwo short lines" 16 -Outline
    $b.TextFrame.AutoSize = 0
    $b.Height = 260
    $b.TextFrame.VerticalAnchor = $anchors[$i][0] # msoAnchorTop 1, Middle 3, Bottom 4
    if ($i -eq 3) { $b.TextFrame2.HorizontalAnchor = 2 } # msoAnchorCenter
  }

  # 12. Word wrap on and off.
  $s = Add-TitledSlide $pres 'Word wrap on and off'
  $b = Add-Text $s 60 110 220 200 "Wrap on: $lorem" 16 -Outline
  $b.TextFrame.WordWrap = $msoTrue
  $b = Add-Text $s 330 110 220 40 'Wrap off: this line runs past the right edge of its box' 16 -Outline
  $b.TextFrame.AutoSize = 0
  $b.TextFrame.WordWrap = $msoFalse
  $b.Width = 220
  $b = Add-Text $s 330 200 220 40 'Wrap off, centred: runs out both sides' 16 -Outline
  $b.TextFrame.AutoSize = 0
  $b.TextFrame.WordWrap = $msoFalse
  $b.Width = 220
  $b.TextFrame.TextRange.ParagraphFormat.Alignment = 2
  $b = Add-Text $s 330 290 220 40 'Averylongwordwithnospacesthatcannotbreakanywhereatall' 16 -Outline
  $b.TextFrame.WordWrap = $msoTrue

  # 13. A long paragraph in the body placeholder.
  $s = Add-TitledSlide $pres 'A long paragraph that wraps' $ppLayoutText
  $s.Shapes(2).TextFrame.TextRange.Text = "$lorem $lorem $lorem"
  $s.Shapes(2).TextFrame.TextRange.ParagraphFormat.Bullet.Visible = $msoFalse

  # 14. Two-column layout.
  $s = Add-TitledSlide $pres 'Two-column layout' $ppLayoutTwoColumnText
  $s.Shapes(2).TextFrame.TextRange.Text = "Left column point`rAnother left point`rA sub-point"
  $s.Shapes(2).TextFrame.TextRange.Paragraphs(3).IndentLevel = 2
  $s.Shapes(3).TextFrame.TextRange.Text = "Right column point`rAnother right point"

  # 15. Columns inside one text box.
  $s = Add-TitledSlide $pres 'Columns inside a text box'
  $b = Add-Text $s 60 100 600 260 "$lorem $lorem $lorem" 16 -Outline
  $b.TextFrame.AutoSize = 0
  $b.Height = 260
  $b.TextFrame2.Column.Number = 3
  $b.TextFrame2.Column.Spacing = 18

  # 16. Autofit: shrink on overflow (no stored scale over COM), resize shape, and none.
  $s = Add-TitledSlide $pres 'Autofit settings'
  $long = ((1..10 | ForEach-Object { "Line $_ of text in the box" }) -join "`r")
  $b = Add-Text $s 40 100 200 150 '' 16 -Outline
  $b.TextFrame2.AutoSize = 0; $b.Height = 150
  $b.TextFrame2.AutoSize = 2 # msoAutoSizeTextToFitShape
  $b.TextFrame.TextRange.Text = "Shrink on overflow`r$long"
  $b = Add-Text $s 260 100 200 150 "Resize shape to fit`r$long" 16 -Outline
  $b.TextFrame2.AutoSize = 1 # msoAutoSizeShapeToFitText
  $b = Add-Text $s 480 100 200 150 "Do not autofit`r$long" 16 -Outline
  $b.TextFrame2.AutoSize = 0; $b.Height = 150

  # 17. Theme fonts and named fonts.
  $s = Add-TitledSlide $pres 'Theme fonts and named fonts'
  $fonts = @('+mj-lt', '+mn-lt', 'Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Calibri', 'Cambria', 'Verdana', 'Aptos')
  foreach ($i in 0..9) {
    $l = 60 + ($i % 2) * 320; $t = 95 + [math]::Floor($i / 2) * 55
    $label = switch ($fonts[$i]) { '+mj-lt' { 'Heading font' } '+mn-lt' { 'Body font' } default { $_ } }
    $b = Add-Text $s $l $t 300 40 "$label`: Quiz the jumbo flock" 22
    $b.TextFrame2.TextRange.Font.Name = $fonts[$i]
  }

  # 18-20. The same title and body under other theme font schemes.
  foreach ($scheme in 'Georgia', 'Garamond-TrebuchetMs', 'Century Gothic-Palatino Linotype') {
    $d = $pres.Designs.Clone($pres.Designs(1))
    $d.Name = "Fonts $scheme"
    $d.SlideMaster.Theme.ThemeFontScheme.Load((Join-Path $themeFonts "$scheme.xml"))
    $s = $pres.Slides.AddSlide($pres.Slides.Count + 1, $d.SlideMaster.CustomLayouts(2))
    $s.Shapes(1).TextFrame.TextRange.Text = "Font scheme: $scheme"
    $s.Shapes(2).TextFrame.TextRange.Text = "Body text in the scheme's minor font`rA second point`rA sub-point"
    $s.Shapes(2).TextFrame.TextRange.Paragraphs(3).IndentLevel = 2
  }
}
