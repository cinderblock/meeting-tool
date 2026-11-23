// Graphic frames: tables, SmartArt (its saved drawing), charts, embedded objects.
import { attr, path } from "../ooxml.ts";
import type { ShapeNode } from "../slides.ts";
import type { Matrix, ShapeRenderContext } from "./shape.ts";

const TABLE = "http://schemas.openxmlformats.org/drawingml/2006/table";
const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const DIAGRAM = "http://schemas.openxmlformats.org/drawingml/2006/diagram";

export function renderGraphicFrame(
  shape: ShapeNode,
  _m: Matrix,
  ctx: ShapeRenderContext,
): string {
  const data = path(shape.el, "a:graphic", "a:graphicData");
  const uri = attr(data, "uri");
  switch (uri) {
    case TABLE:
      ctx.paint.warn(`tables aren't drawn yet (${shape.name})`);
      return "";
    case CHART:
      ctx.paint.warn(`charts aren't drawn yet (${shape.name})`);
      return "";
    case DIAGRAM:
      ctx.paint.warn(`SmartArt isn't drawn yet (${shape.name})`);
      return "";
    default:
      ctx.paint.warn(
        `${shape.name}: embedded content (${uri ?? "unknown"}) isn't drawn yet`,
      );
      return "";
  }
}
