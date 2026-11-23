# Builds tables.pptx, a made-up deck of tables, and PowerPoint's reference PNGs: built-in
# table styles with their banding options, merged cells, cell alignment and anchoring,
# and cells with their own fills and borders.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File make-tables.ps1 [-Out <dir>]
param([string]$Out = $PSScriptRoot)
. "$PSScriptRoot\common.ps1"

# Built-in table style GUIDs (tableStyles.xml ids PowerPoint ships).
$styles = [ordered]@{
  'Medium Style 2 - Accent 1' = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'
  'Light Style 1 - Accent 1'  = '{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}'
  'Light Style 2 - Accent 1'  = '{69012ECD-51FC-41F1-AA8D-1B2483CD663E}'
  'Medium Style 4'            = '{D7AC3CCA-C797-4891-BE02-D94E43425B78}'
  'Dark Style 1'              = '{E8034E78-7F5D-4C2E-B375-FC64B27BC917}'
  'Themed Style 1 - Accent 2' = '{D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7}'
  'No Style, Table Grid'      = '{5940675A-B579-460E-94D1-54222C63F5DA}'
}

function Fill-Table($table, [string[]]$header) {
  for ($c = 1; $c -le $table.Columns.Count; $c++) {
    $table.Cell(1, $c).Shape.TextFrame.TextRange.Text = $header[$c - 1]
  }
  for ($r = 2; $r -le $table.Rows.Count; $r++) {
    $table.Cell($r, 1).Shape.TextFrame.TextRange.Text = "Item $($r - 1)"
    for ($c = 2; $c -le $table.Columns.Count; $c++) {
      $table.Cell($r, $c).Shape.TextFrame.TextRange.Text = "$(($r - 1) * 10 + $c)"
    }
  }
}

New-TestDeck -Name tables -Out $Out -Build {
  param($pres)
  $names = @($styles.Keys)

  # 1-4. Two styled tables per slide; the second of each pair also has a total row,
  # first column and banded columns turned on.
  for ($i = 0; $i -lt $names.Count; $i += 2) {
    $s = Add-TitledSlide $pres 'Table styles'
    foreach ($j in 0..1) {
      if ($i + $j -ge $names.Count) { continue }
      $name = $names[$i + $j]
      $shape = $s.Shapes.AddTable(5, 4, 30 + $j * 345, 110, 320, 200)
      $t = $shape.Table
      Fill-Table $t @('Name', 'Q1', 'Q2', 'Q3')
      $t.ApplyStyle($styles[$name], $msoTrue)
      if ($j -eq 1) {
        $t.LastRow = $msoTrue; $t.FirstCol = $msoTrue; $t.VertBanding = $msoTrue; $t.HorizBanding = $msoFalse
      }
      $opts = if ($j -eq 1) { 'total row, first column, banded columns' } else { 'header row, banded rows' }
      Add-Caption $s (30 + $j * 345) 330 320 "$name; $opts" | Out-Null
    }
  }

  # 5. Merged cells.
  $s = Add-TitledSlide $pres 'Merged cells'
  $t = $s.Shapes.AddTable(5, 5, 40, 100, 640, 260).Table
  Fill-Table $t @('Group', 'A', 'B', 'C', 'D')
  $t.Cell(1, 2).Merge($t.Cell(1, 3))
  $t.Cell(1, 2).Shape.TextFrame.TextRange.Text = 'Merged across'
  $t.Cell(2, 1).Merge($t.Cell(4, 1))
  $t.Cell(2, 1).Shape.TextFrame.TextRange.Text = 'Merged down'
  $t.Cell(3, 3).Merge($t.Cell(4, 4))
  $t.Cell(3, 3).Shape.TextFrame.TextRange.Text = 'Merged block, two by two'
  $t.Cell(3, 3).Shape.TextFrame.TextRange.ParagraphFormat.Alignment = 2
  $t.Cell(3, 3).Shape.TextFrame.VerticalAnchor = 3

  # 6. Alignment and anchoring in cells.
  $s = Add-TitledSlide $pres 'Cell alignment and anchoring'
  $t = $s.Shapes.AddTable(4, 4, 40, 100, 640, 270).Table
  $t.ApplyStyle($styles['Light Style 2 - Accent 1'], $msoTrue)
  $hAlign = @(@(1, 'Left'), @(2, 'Centre'), @(3, 'Right'))
  $vAlign = @(@(1, 'top'), @(3, 'middle'), @(4, 'bottom'))
  $t.Cell(1, 1).Shape.TextFrame.TextRange.Text = ''
  foreach ($c in 0..2) { $t.Cell(1, $c + 2).Shape.TextFrame.TextRange.Text = $hAlign[$c][1] }
  foreach ($r in 0..2) {
    $t.Cell($r + 2, 1).Shape.TextFrame.TextRange.Text = $vAlign[$r][1]
    $t.Rows($r + 2).Height = 70
    foreach ($c in 0..2) {
      $cell = $t.Cell($r + 2, $c + 2).Shape.TextFrame
      $cell.TextRange.Text = "$($hAlign[$c][1]), $($vAlign[$r][1])"
      $cell.TextRange.ParagraphFormat.Alignment = $hAlign[$c][0]
      $cell.VerticalAnchor = $vAlign[$r][0]
    }
  }

  # 7. Cells with their own fills, borders, margins and text.
  $s = Add-TitledSlide $pres 'Cell fills, borders and margins'
  $t = $s.Shapes.AddTable(4, 3, 40, 100, 640, 240).Table
  $t.ApplyStyle($styles['No Style, Table Grid'], $msoTrue)
  Fill-Table $t @('Plain', 'Filled', 'Bordered')
  for ($r = 1; $r -le 4; $r++) {
    $cell = $t.Cell($r, 2)
    $cell.Shape.Fill.Visible = $msoTrue
    $cell.Shape.Fill.ForeColor.RGB = (Rgb (250 - $r * 30) (230 - $r * 20) 180)
    $b = $t.Cell($r, 3).Borders
    # PpBorderType: top 1, left 2, bottom 3, right 4
    foreach ($side in 1..4) {
      $b.Item($side).Weight = 3; $b.Item($side).ForeColor.RGB = (Rgb 200 40 40)
    }
  }
  $t.Cell(2, 1).Shape.TextFrame.MarginLeft = [single]30
  $t.Cell(2, 1).Shape.TextFrame.TextRange.Text = 'Left margin 30 pt'
  $t.Cell(3, 1).Shape.TextFrame.TextRange.Text = "Two lines`rin one cell"
  $t.Cell(4, 1).Shape.TextFrame.TextRange.Text = 'Bold red text'
  $t.Cell(4, 1).Shape.TextFrame.TextRange.Font.Bold = $msoTrue
  $t.Cell(4, 1).Shape.TextFrame.TextRange.Font.Color.RGB = (Rgb 200 0 0)
  $t.Columns(1).Width = 260
}
