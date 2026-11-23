// Writes an SVG contact sheet of every preset shape, at its default adjust
// values, to $TEMP/presets-sheet.svg (or the path given), so a person can
// eyeball the geometry. Each cell shows the shape on a 3:2 box (grey), its
// paths filled by their fill mode and outlined, and its text rectangle
// (dashed red).
//   bun packages/pptx/dev/presets-sheet.ts [out.svg]
import { DOMParser } from "@xmldom/xmldom";
import { join } from "node:path";
import {
  loadPresets,
  presetGeometry,
  presetNames,
  type PathFill,
} from "../src/geometry/index.ts";

const parseXml = (text: string) =>
  new DOMParser().parseFromString(
    text,
    "application/xml",
  ) as unknown as Document;

const temp = process.env.TEMP ?? process.env.TMPDIR;
const out = process.argv[2] ?? (temp && join(temp, "presets-sheet.svg"));
if (!out) throw new Error("No output path: pass one, or set TEMP");

loadPresets(parseXml);

const COLS = 10;
const CELL_W = 200;
const CELL_H = 180;
const BOX_W = 150; // px
const BOX_H = 100;
const SCALE = 1e-4; // EMU → px
const W = BOX_W / SCALE;
const H = BOX_H / SCALE;

const FILL: Record<PathFill, string> = {
  norm: "#8db3e2",
  none: "none",
  lighten: "#c6d9f1",
  lightenLess: "#a9c5ea",
  darken: "#4f81bd",
  darkenLess: "#6d97cf",
};

const names = presetNames();
const cells = names.map((name, i) => {
  const g = presetGeometry(name, W, H);
  if (!g) throw new Error(`No geometry for ${name}`);
  const x = (i % COLS) * CELL_W + (CELL_W - BOX_W) / 2;
  const y = Math.floor(i / COLS) * CELL_H + 30;
  // Every path's fill, then every path's outline: chartPlus, chartStar and
  // chartX list their lines before the filled box they sit on.
  const fills = g.paths
    .filter((p) => p.fill !== "none")
    .map((p) => `<path d="${p.d}" fill="${FILL[p.fill]}" stroke="none"/>`);
  const strokes = g.paths
    .filter((p) => p.stroke)
    .map((p) => `<path d="${p.d}" fill="none" stroke="#1f3864"/>`);
  const paths = [...fills, ...strokes].join("");
  const r = g.textRect;
  return (
    `<g transform="translate(${x} ${y})">` +
    `<rect width="${BOX_W}" height="${BOX_H}" fill="none" stroke="#ccc"/>` +
    `<g transform="scale(${SCALE})" vector-effect="non-scaling-stroke">${paths}` +
    `<rect x="${r.l}" y="${r.t}" width="${r.r - r.l}" height="${r.b - r.t}" fill="none" stroke="#e00" stroke-dasharray="3 2"/></g>` +
    `<text x="${BOX_W / 2}" y="${BOX_H + 30}" text-anchor="middle">${name}</text></g>`
  );
});

const rows = Math.ceil(names.length / COLS);
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CELL_W}" height="${rows * CELL_H}" font-family="sans-serif" font-size="12">` +
  `<style>path,rect{vector-effect:non-scaling-stroke;stroke-width:1px}</style>` +
  `<rect width="100%" height="100%" fill="#fff"/>${cells.join("")}</svg>`;

await Bun.write(out, svg);
console.log(`${names.length} presets → ${out}`);
