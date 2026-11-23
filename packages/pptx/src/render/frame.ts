// Graphic frames: tables, SmartArt (its saved drawing), charts, embedded objects.
import { attr, elements, path, rid } from "../ooxml.ts";
import { readShapeTree, type ShapeNode } from "../slides.ts";
import { renderShape } from "./shape.ts";
import type { Matrix, ShapeRenderContext } from "./shape.ts";
import { renderTable } from "./table.ts";

const TABLE = "http://schemas.openxmlformats.org/drawingml/2006/table";
const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const DIAGRAM = "http://schemas.openxmlformats.org/drawingml/2006/diagram";

export function renderGraphicFrame(
  shape: ShapeNode,
  m: Matrix,
  ctx: ShapeRenderContext,
): string {
  const data = path(shape.el, "a:graphic", "a:graphicData");
  const uri = attr(data, "uri");
  switch (uri) {
    case TABLE: {
      const tbl = path(data, "a:tbl");
      return tbl ? renderTable(shape, tbl, m, ctx) : "";
    }
    case CHART:
      ctx.paint.warn(`charts aren't drawn yet (${shape.name})`);
      return "";
    case DIAGRAM:
      return renderSmartArt(shape, data!, m, ctx);
    default:
      ctx.paint.warn(
        `${shape.name}: embedded content (${uri ?? "unknown"}) isn't drawn yet`,
      );
      return "";
  }
}

/**
 * SmartArt as PowerPoint last drew it: the drawing part (dsp:drawing) it saves next to the
 * diagram's data. Its shapes are placed relative to the graphic frame. Re-running the
 * layout algorithms isn't needed for showing a deck.
 */
function renderSmartArt(
  shape: ShapeNode,
  data: Element,
  m: Matrix,
  ctx: ShapeRenderContext,
): string {
  const pkg = ctx.text.pres.pkg;
  const slidePart = ctx.paint.part;
  const relIds = path(data, "dgm:relIds");
  const dataPart = pkg.rel(slidePart, rid(relIds, "dm"))?.target;
  let drawingPart: string | undefined;
  if (dataPart && pkg.has(dataPart)) {
    const ext = [...elements(path(pkg.xml(dataPart), "dgm:extLst"))]
      .flatMap((e) => [...elements(e)])
      .find((e) => e.localName === "dataModelExt");
    drawingPart = pkg.rel(slidePart, attr(ext, "relId"))?.target;
  }
  drawingPart ??= pkg.relOfType(slidePart, "diagramDrawing")?.target;
  if (!drawingPart || !pkg.has(drawingPart)) {
    ctx.paint.warn(
      `SmartArt ${shape.name} has no saved drawing; it isn't drawn`,
    );
    return "";
  }
  const tree = path(pkg.xml(drawingPart), "dsp:spTree");
  const shapes = readShapeTree(tree);
  const part = drawingPart;
  const inner: ShapeRenderContext = {
    ...ctx,
    paint: { ...ctx.paint, part, rel: (id) => pkg.rel(part, id)?.target },
  };
  // The frame's matrix maps its box (0,0)-(w,h); the drawing's shapes sit in that space.
  return shapes.map((s) => renderShape(s, m, inner).svg).join("");
}
