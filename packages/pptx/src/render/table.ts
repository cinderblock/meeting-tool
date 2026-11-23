// DrawingML tables (a:tbl): the grid with merged cells, the table style's parts
// (ppt/tableStyles.xml: wholeTbl, bands, first/last row and column, corner cells) under
// each cell's own tcPr, borders, fills, and cell text through the text layout engine.
import { attr, bool, children, elements, num, path } from "../ooxml.ts";
import type { ShapeNode } from "../slides.ts";
import { layoutText, textSvg, type BodyProps } from "../text/layout.ts";
import type { RunProps } from "../text/style.ts";
import { colorChoice, readColor, svgColor } from "./color.ts";
import {
  fillAttrs,
  fillOf,
  refFill,
  strokeAttrs,
  styleRef,
  type PaintContext,
} from "./paint.ts";
import type { Matrix, ShapeRenderContext } from "./shape.ts";

interface Cell {
  el: Element;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

type Part =
  | "wholeTbl"
  | "band1H"
  | "band2H"
  | "band1V"
  | "band2V"
  | "firstCol"
  | "lastCol"
  | "firstRow"
  | "lastRow"
  | "nwCell"
  | "neCell"
  | "swCell"
  | "seCell";

export function renderTable(
  shape: ShapeNode,
  tbl: Element,
  m: Matrix,
  ctx: ShapeRenderContext,
): string {
  const tblPr = path(tbl, "a:tblPr");
  const cols = children(path(tbl, "a:tblGrid"), "a", "gridCol").map(
    (c) => num(c, "w") ?? 0,
  );
  const rows = children(tbl, "a", "tr");
  const heights = rows.map((r) => num(r, "h") ?? 0);
  const style = tableStyle(ctx, tblPr);
  const flags = {
    firstRow: bool(tblPr, "firstRow") ?? false,
    lastRow: bool(tblPr, "lastRow") ?? false,
    firstCol: bool(tblPr, "firstCol") ?? false,
    lastCol: bool(tblPr, "lastCol") ?? false,
    bandRow: bool(tblPr, "bandRow") ?? false,
    bandCol: bool(tblPr, "bandCol") ?? false,
  };

  // The grid: skip cells covered by a span (hMerge / vMerge).
  const cells: Cell[] = [];
  rows.forEach((tr, r) => {
    children(tr, "a", "tc").forEach((tc, c) => {
      if (bool(tc, "hMerge") || bool(tc, "vMerge")) return;
      cells.push({
        el: tc,
        row: r,
        col: c,
        rowSpan: num(tc, "rowSpan") ?? 1,
        colSpan: num(tc, "gridSpan") ?? 1,
      });
    });
  });

  const nRows = rows.length;
  const nCols = cols.length;
  const partsFor = (r: number, c: number): Part[] => {
    const out: Part[] = ["wholeTbl"];
    // Bands count from the first row/column after the header, as PowerPoint does.
    if (flags.bandRow)
      out.push(
        ((r - (flags.firstRow ? 1 : 0)) % 2 === 0
          ? "band1H"
          : "band2H") as Part,
      );
    if (flags.bandCol)
      out.push(
        ((c - (flags.firstCol ? 1 : 0)) % 2 === 0
          ? "band1V"
          : "band2V") as Part,
      );
    if (flags.firstCol && c === 0) out.push("firstCol");
    if (flags.lastCol && c === nCols - 1) out.push("lastCol");
    if (flags.firstRow && r === 0) out.push("firstRow");
    if (flags.lastRow && r === nRows - 1) out.push("lastRow");
    if (flags.firstRow && flags.firstCol && r === 0 && c === 0)
      out.push("nwCell");
    if (flags.firstRow && flags.lastCol && r === 0 && c === nCols - 1)
      out.push("neCell");
    if (flags.lastRow && flags.firstCol && r === nRows - 1 && c === 0)
      out.push("swCell");
    if (flags.lastRow && flags.lastCol && r === nRows - 1 && c === nCols - 1)
      out.push("seCell");
    return out;
  };

  // Cell text first: rows grow to fit their text, as PowerPoint grows them.
  const layouts = cells.map((cell) => {
    const parts = partsFor(cell.row, cell.col)
      .map((p) => style?.get(p))
      .filter((e): e is Element => !!e);
    const tcPr = path(cell.el, "a:tcPr");
    const width = sum(cols, cell.col, cell.colSpan);
    const body: BodyProps = {
      lIns: num(tcPr, "marL") ?? 91440,
      rIns: num(tcPr, "marR") ?? 91440,
      tIns: num(tcPr, "marT") ?? 45720,
      bIns: num(tcPr, "marB") ?? 45720,
      anchor: (attr(tcPr, "anchor") as BodyProps["anchor"]) ?? "t",
      anchorCtr: false,
      wrap: true,
      vert: attr(tcPr, "vert") ?? "horz",
      rot: 0,
      fontScale: 1,
      lnSpcReduction: 0,
      numCol: 1,
      spcCol: 0,
    };
    const dflt = path(ctx.text.pres.root, "p:defaultTextStyle");
    const lst = path(cell.el, "a:txBody", "a:lstStyle");
    const styles = { styles: [dflt, lst].filter((e): e is Element => !!e) };
    const runDefaults = (run: RunProps): RunProps => {
      let out = run;
      for (const p of parts) {
        const tx = path(p, "a:tcTxStyle");
        if (!tx) continue;
        out = { ...out };
        const b = attr(tx, "b");
        if (b) out.bold = b === "on";
        const i = attr(tx, "i");
        if (i) out.italic = i === "on";
        const fontRef = path(tx, "a:fontRef");
        if (fontRef) {
          const which = attr(fontRef, "idx") === "major" ? "mj" : "mn";
          [out.latin, out.ea, out.cs] = [
            `+${which}-lt`,
            `+${which}-ea`,
            `+${which}-cs`,
          ];
          const c = readColor(colorChoice(fontRef), ctx.paint.colors);
          if (c) out.color = c;
        }
        const c = readColor(colorChoice(tx), ctx.paint.colors);
        if (c) out.color = c;
      }
      return out;
    };
    const layout = layoutText({
      ctx: ctx.text,
      fonts: ctx.fonts,
      shape,
      rect: { l: 0, t: 0, r: width, b: 0 },
      slideNumber: ctx.slideNumber,
      txBody: path(cell.el, "a:txBody"),
      // Laid out from the top; anchoring in the (possibly grown) row happens below.
      body: { ...body, anchor: "t" },
      styles,
      runDefaults,
    });
    return { layout, body, parts, tcPr };
  });
  cells.forEach((cell, i) => {
    const { layout, body } = layouts[i]!;
    if (!layout || cell.rowSpan !== 1) return;
    const need = layout.height + body.tIns + body.bIns;
    if (need > heights[cell.row]!) heights[cell.row] = need;
  });

  let fills = "";
  let texts = "";
  let borders = "";
  const doc = ctx.paint.doc;

  // The style's table-wide background (a:tblBg), under every cell.
  const tblBg = style?.get("tblBg");
  if (tblBg) {
    const total = {
      x: 0,
      y: 0,
      w: sum(cols, 0, nCols),
      h: sum(heights, 0, nRows),
    };
    let bgFill = fillOf(tblBg);
    let bgPaint: PaintContext = ctx.paint;
    const ref = styleRef(path(tblBg, "a:fillRef"), ctx.paint.colors);
    if (!bgFill && ref) {
      bgFill = refFill(ctx.paint.theme, ref.idx);
      if (ref.color)
        bgPaint = {
          ...bgPaint,
          colors: { ...bgPaint.colors, phClr: ref.color },
        };
    }
    if (bgFill && bgFill.localName !== "noFill")
      fills += `<rect width="${total.w}" height="${total.h}"${fillAttrs(bgFill, bgPaint, total)}/>`;
  }
  cells.forEach((cell, i) => {
    const { body, parts, tcPr } = layouts[i]!;
    const x = sum(cols, 0, cell.col);
    const y = sum(heights, 0, cell.row);
    const w = sum(cols, cell.col, cell.colSpan);
    const h = sum(heights, cell.row, cell.rowSpan);
    const box = { x, y, w, h };

    // Fill: the cell's own, else the most specific style part's.
    let fill = fillOf(tcPr);
    let paint: PaintContext = ctx.paint;
    if (!fill) {
      for (const p of [...parts].reverse()) {
        const tcStyle = path(p, "a:tcStyle");
        const f = fillOf(path(tcStyle, "a:fill"));
        const ref = styleRef(path(tcStyle, "a:fillRef"), ctx.paint.colors);
        if (f) {
          fill = f;
          break;
        }
        if (ref) {
          fill = refFill(ctx.paint.theme, ref.idx);
          if (ref.color)
            paint = { ...paint, colors: { ...paint.colors, phClr: ref.color } };
          break;
        }
      }
    }
    if (fill && fill.localName !== "noFill")
      // Crisp edges: adjacent cells antialiased separately leave faint seams between them.
      fills += `<rect x="${x}" y="${y}" width="${w}" height="${h}" shape-rendering="crispEdges"${fillAttrs(fill, paint, box)}/>`;

    // Borders: each edge from the cell, else the style (outer edges vs inside lines).
    const edges: [string, string, string, number, number, number, number][] = [
      ["lnL", "left", "insideV", x, y, x, y + h],
      ["lnR", "right", "insideV", x + w, y, x + w, y + h],
      ["lnT", "top", "insideH", x, y, x + w, y],
      ["lnB", "bottom", "insideH", x, y + h, x + w, y + h],
    ];
    for (const [own, outer, inner, x1, y1, x2, y2] of edges) {
      const isOuter =
        (outer === "left" && cell.col === 0) ||
        (outer === "right" && cell.col + cell.colSpan === nCols) ||
        (outer === "top" && cell.row === 0) ||
        (outer === "bottom" && cell.row + cell.rowSpan === nRows);
      let ln = path(tcPr, `a:${own}`);
      let lnPaint = ctx.paint;
      if (!ln) {
        for (const p of [...parts].reverse()) {
          const bdr = path(
            p,
            "a:tcStyle",
            "a:tcBdr",
            `a:${isOuter ? outer : inner}`,
          );
          if (!bdr) continue;
          ln = path(bdr, "a:ln");
          const ref = styleRef(path(bdr, "a:lnRef"), ctx.paint.colors);
          if (!ln && ref && ref.idx > 0) {
            ln = ctx.paint.theme.lineStyles[ref.idx - 1];
            if (ref.color)
              lnPaint = {
                ...lnPaint,
                colors: { ...lnPaint.colors, phClr: ref.color },
              };
          }
          break;
        }
      }
      if (!ln) continue;
      const stroke = strokeAttrs([ln], lnPaint, box);
      if (stroke.width > 0)
        borders += `<path d="M${x1} ${y1}L${x2} ${y2}" fill="none"${stroke.attrs}/>`;
    }

    // Text, anchored within the cell.
    const { layout } = layouts[i]!;
    if (layout) {
      const free = h - body.tIns - body.bIns - layout.height;
      const dy =
        y + (body.anchor === "ctr" ? free / 2 : body.anchor === "b" ? free : 0);
      const svg = textSvg(
        layout,
        undefined,
        undefined,
        (face, gid) => doc.glyph(face, gid),
        (run) => {
          const c = svgColor(run.color ?? { r: 0, g: 0, b: 0, a: 1 });
          return ` fill="${c.color}"${c.opacity < 1 ? ` fill-opacity="${c.opacity}"` : ""}`;
        },
      );
      if (svg) texts += `<g transform="translate(${x} ${dy})">${svg}</g>`;
    }
  });
  const t = `matrix(${m.map((v, i) => (i < 4 ? Math.round(v * 1e6) / 1e6 : Math.round(v))).join(" ")})`;
  return `<g transform="${t}">${fills}${borders}${texts}</g>`;
}

function sum(list: number[], from: number, count: number) {
  let s = 0;
  for (let i = from; i < from + count && i < list.length; i++) s += list[i]!;
  return s;
}

/** The table's style (by a:tableStyleId) from ppt/tableStyles.xml, as part name → element. */
function tableStyle(
  ctx: ShapeRenderContext,
  tblPr: Element | undefined,
): Map<string, Element> | undefined {
  const id = path(tblPr, "a:tableStyleId")?.textContent?.trim();
  const pkg = ctx.text.pres.pkg;
  const part = pkg.relOfType(ctx.text.pres.part, "tableStyles")?.target;
  if (!part || !pkg.has(part)) return undefined;
  const root = pkg.xml(part);
  const styleId = id ?? attr(root, "def");
  const style = children(root, "a", "tblStyle").find(
    (s) => attr(s, "styleId") === styleId,
  );
  if (!style) {
    if (id)
      ctx.paint.warn(`table style ${id} isn't in the file; drawn without it`);
    return undefined;
  }
  return new Map([...elements(style)].map((e) => [e.localName, e]));
}
