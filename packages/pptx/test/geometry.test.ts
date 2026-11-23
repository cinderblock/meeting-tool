import { DOMParser } from "@xmldom/xmldom";
import { beforeAll, describe, expect, test } from "bun:test";
import {
  customGeometry,
  loadPresets,
  presetGeometry,
  presetNames,
  shapeGeometry,
} from "../src/geometry/index.ts";
import { NS } from "../src/ooxml.ts";

const parseXml = (text: string) =>
  new DOMParser().parseFromString(
    text,
    "application/xml",
  ) as unknown as Document;

const xml = (body: string) =>
  parseXml(`<root xmlns:a="${NS.a}">${body.trim()}</root>`).documentElement
    .firstChild as Element;

beforeAll(() => loadPresets(parseXml));

/** The d of a preset's only (or index i) path. */
function d(prst: string, w: number, h: number, adj?: Record<string, number>) {
  const g = presetGeometry(prst, w, h, adj);
  if (!g) throw new Error(`no preset ${prst}`);
  return g.paths.map((p) => p.d);
}

/** Commands of SVG path data: [letter, ...numbers]. */
function commands(path: string): [string, ...number[]][] {
  return [...path.matchAll(/([MLQCAZ])([^MLQCAZ]*)/g)].map((m) => [
    m[1]!,
    ...m[2]!.trim().split(/\s+/).filter(Boolean).map(Number),
  ]);
}

const r = Math.round;

describe("presets", () => {
  test("all 187 load", () => {
    expect(presetNames().length).toBe(187);
    expect(presetGeometry("noSuchShape", 1, 1)).toBeUndefined();
  });

  const sizes: [string, number, number][] = [
    ["square", 1000000, 1000000],
    ["wide", 4000000, 500000],
    ["tall", 500000, 4000000],
    ["tiny", 7, 3],
    ["zero width", 0, 1000000],
    ["zero height", 1000000, 0],
  ];
  for (const [label, w, h] of sizes)
    test(`every preset evaluates: ${label}`, () => {
      for (const name of presetNames()) {
        const g = presetGeometry(name, w, h)!;
        expect(g.paths.length).toBeGreaterThan(0);
        for (const p of g.paths) {
          expect(p.d).toMatch(/^M/);
          for (const [c, ...nums] of commands(p.d)) {
            expect("MLQCAZ").toContain(c);
            for (const v of nums) expect(Number.isFinite(v)).toBe(true);
          }
        }
        for (const v of Object.values(g.textRect))
          expect(Number.isFinite(v)).toBe(true);
      }
    });

  test("rect", () => {
    const g = presetGeometry("rect", 1200000, 600000)!;
    expect(g.paths).toEqual([
      {
        d: "M0 0L1200000 0L1200000 600000L0 600000Z",
        fill: "norm",
        stroke: true,
      },
    ]);
    expect(g.textRect).toEqual({ l: 0, t: 0, r: 1200000, b: 600000 });
  });

  test("roundRect: radius 16667/100000 of the short side, quarter arcs", () => {
    // x1 = 600000 × 16667 / 100000 = 100002
    const a = "A100002 100002 0 0 1";
    expect(d("roundRect", 1200000, 600000)).toEqual([
      `M0 100002${a} 100002 0L1099998 0${a} 1200000 100002` +
        `L1200000 499998${a} 1099998 600000L100002 600000${a} 0 499998Z`,
    ]);
    const il = (100002 * 29289) / 100000;
    const t = presetGeometry("roundRect", 1200000, 600000)!.textRect;
    expect(t.l).toBeCloseTo(il, 6);
    expect(t.b).toBeCloseTo(600000 - il, 6);
    // An override, and adj1 standing in for a single-adjust preset's adj.
    expect(d("roundRect", 1200000, 600000, { adj: 0 })[0]).toBe(
      "M0 0A0 0 0 0 1 0 0L1200000 0A0 0 0 0 1 1200000 0L1200000 600000" +
        "A0 0 0 0 1 1200000 600000L0 600000A0 0 0 0 1 0 600000Z",
    );
    expect(d("roundRect", 1200000, 600000, { adj1: 0 })).toEqual(
      d("roundRect", 1200000, 600000, { adj: 0 }),
    );
  });

  test("ellipse: four quarter arcs, inscribed text rect", () => {
    const a = "A500000 300000 0 0 1";
    expect(d("ellipse", 1000000, 600000)).toEqual([
      `M0 300000${a} 500000 0${a} 1000000 300000${a} 500000 600000${a} 0 300000Z`,
    ]);
    const t = presetGeometry("ellipse", 1000000, 600000)!.textRect;
    expect(t.l).toBeCloseTo(500000 - 500000 * Math.SQRT1_2, 3);
    expect(t.t).toBeCloseTo(300000 - 300000 * Math.SQRT1_2, 3);
  });

  test("rightArrow", () => {
    // maxAdj2 = 200000; a1 = a2 = 50000; dx1 = 300000; x1 = 900000;
    // dy1 = 150000; y1 = 150000, y2 = 450000; dx2 = 150000; x2 = 1050000.
    expect(d("rightArrow", 1200000, 600000)).toEqual([
      "M0 150000L900000 150000L900000 0L1200000 300000L900000 600000L900000 450000L0 450000Z",
    ]);
    expect(presetGeometry("rightArrow", 1200000, 600000)!.textRect).toEqual({
      l: 0,
      t: 150000,
      r: 1050000,
      b: 450000,
    });
    // adj1 100000 (full-height shaft), adj2 25000 (head 150000 long).
    expect(
      d("rightArrow", 1200000, 600000, { adj1: 100000, adj2: 25000 }),
    ).toEqual([
      "M0 0L1050000 0L1050000 0L1200000 300000L1050000 600000L1050000 600000L0 600000Z",
    ]);
  });

  test("chevron, wide and tall", () => {
    // x1 = ss × 50000 / 100000 = 300000, x2 = r − x1.
    expect(d("chevron", 1200000, 600000)).toEqual([
      "M0 0L900000 0L1200000 300000L900000 600000L0 600000L300000 300000Z",
    ]);
    expect(presetGeometry("chevron", 1200000, 600000)!.textRect).toEqual({
      l: 300000,
      t: 0,
      r: 900000,
      b: 600000,
    });
    // Tall: x1 = x2 = 300000, so dx = 0 and the text rect is the whole shape.
    expect(d("chevron", 600000, 1200000)).toEqual([
      "M0 0L300000 0L600000 600000L300000 1200000L0 1200000L300000 600000Z",
    ]);
    expect(presetGeometry("chevron", 600000, 1200000)!.textRect).toEqual({
      l: 0,
      t: 0,
      r: 600000,
      b: 1200000,
    });
  });

  test("star5", () => {
    const w = 1000000;
    const h = 800000;
    const deg = Math.PI / 180;
    // The spec's guides, written out: hf 105146, vf 110557, adj 19098.
    const swd2 = (w / 2) * 1.05146;
    const shd2 = (h / 2) * 1.10557;
    const svc = (h / 2) * 1.10557;
    const hc = w / 2;
    const dx1 = swd2 * Math.cos(18 * deg);
    const dx2 = swd2 * Math.cos(306 * deg);
    const dy1 = shd2 * Math.sin(18 * deg);
    const dy2 = shd2 * Math.sin(306 * deg);
    const iwd2 = (swd2 * 19098) / 50000;
    const ihd2 = (shd2 * 19098) / 50000;
    const sdx1 = iwd2 * Math.cos(342 * deg);
    const sdx2 = iwd2 * Math.cos(54 * deg);
    const sdy1 = ihd2 * Math.sin(54 * deg);
    const sdy2 = ihd2 * Math.sin(342 * deg);
    const pts = [
      [hc - dx1, svc - dy1],
      [hc - sdx2, svc - sdy1],
      [hc, 0],
      [hc + sdx2, svc - sdy1],
      [hc + dx1, svc - dy1],
      [hc + sdx1, svc - sdy2],
      [hc + dx2, svc - dy2],
      [hc, svc + ihd2],
      [hc - dx2, svc - dy2],
      [hc - sdx1, svc - sdy2],
    ];
    const want =
      pts.map(([x, y], i) => `${i ? "L" : "M"}${r(x!)} ${r(y!)}`).join("") +
      "Z";
    expect(d("star5", w, h)).toEqual([want]);
    // Sanity: the top point, and the outer points on the 18° ray.
    expect(want.startsWith("M")).toBe(true);
    expect(commands(want)[2]).toEqual(["L", 500000, 0]);
  });

  test("wedgeRectCallout: tail below, left of centre", () => {
    // dxPos = −249996, dyPos = 375000 → xPos 350004, yPos 675000;
    // |dyPos| > |dxPos·h/w| so the tail leaves the bottom edge between
    // x1 = 2w/12 and x2 = 5w/12; the side notches collapse onto the edges.
    expect(d("wedgeRectCallout", 1200000, 600000)).toEqual([
      "M0 0L200000 0L200000 0L500000 0L1200000 0L1200000 350000L1200000 350000" +
        "L1200000 500000L1200000 600000L500000 600000L350004 675000L200000 600000" +
        "L0 600000L0 500000L0 350000L0 350000Z",
    ]);
  });

  test("blockArc: default half ring", () => {
    // stAng 180°, istAng 0 → swAng 180°, iswAng −180°; dr = 150000.
    expect(d("blockArc", 1200000, 600000)).toEqual([
      "M0 300000A600000 300000 0 0 1 600000 0A600000 300000 0 0 1 1200000 300000" +
        "L1050000 300000A450000 150000 0 0 0 600000 150000A450000 150000 0 0 0 150000 300000Z",
    ]);
  });

  test("blockArc: arcTo angles are visual, not parametric", () => {
    // stAng 225°: the guides put the start where the 225° ray from the centre
    // meets the ellipse; arcTo must continue on that ellipse, and the inner
    // arc (−135° from 0°) must end on the inner ellipse's 225° ray.
    const ray = (a: number, b: number) =>
      1 / Math.sqrt(1 / a ** 2 + 1 / b ** 2);
    const path = d("blockArc", 1200000, 600000, {
      adj1: 13500000,
      adj2: 0,
      adj3: 25000,
    })[0]!;
    const cmds = commands(path);
    const s = ray(600000, 300000);
    expect(cmds[0]).toEqual(["M", r(600000 - s), r(300000 - s)]);
    const arcs = cmds.filter((c) => c[0] === "A");
    // Outer: 135° of visual sweep is 116.6° of parametric sweep → 2 pieces.
    expect(arcs.length).toBe(4);
    expect(arcs[1]!.slice(-2)).toEqual([1200000, 300000]);
    const si = ray(450000, 150000);
    const end = arcs[3]!.slice(-2) as number[];
    expect(Math.abs(end[0]! - (600000 - si))).toBeLessThanOrEqual(1);
    expect(Math.abs(end[1]! - (300000 - si))).toBeLessThanOrEqual(1);
  });

  test("a full-circle arcTo still draws", () => {
    // donut: two full ellipses.
    const [p] = d("donut", 1000000, 1000000);
    expect(commands(p!).filter((c) => c[0] === "A").length).toBe(8);
  });

  test("path fill and stroke flags", () => {
    const g = presetGeometry("can", 1000000, 1000000)!;
    expect(g.paths.map((p) => [p.fill, p.stroke])).toEqual([
      ["norm", false],
      ["lighten", false],
      ["none", true],
    ]);
  });
});

describe("custom geometry", () => {
  const cust = xml(`
    <a:custGeom>
      <a:avLst><a:gd name="adj" fmla="val 25"/></a:avLst>
      <a:gdLst><a:gd name="q" fmla="*/ adj 1 1"/></a:gdLst>
      <a:ahLst/><a:cxnLst/>
      <a:pathLst>
        <a:path w="100" h="100">
          <a:moveTo><a:pt x="0" y="q"/></a:moveTo>
          <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
          <a:arcTo wR="50" hR="25" stAng="0" swAng="5400000"/>
          <a:quadBezTo><a:pt x="0" y="100"/><a:pt x="0" y="50"/></a:quadBezTo>
          <a:cubicBezTo><a:pt x="10" y="10"/><a:pt x="20" y="20"/><a:pt x="30" y="30"/></a:cubicBezTo>
          <a:close/>
        </a:path>
        <a:path w="0" fill="none" stroke="0">
          <a:lnTo><a:pt x="5" y="5"/></a:lnTo>
        </a:path>
      </a:pathLst>
    </a:custGeom>`);

  test("path w/h scale to the shape; arcs scale their radii", () => {
    // Shape 2000000 × 1000000: x × 20000, y × 10000.
    const g = customGeometry(cust, 2000000, 1000000);
    expect(g.paths).toEqual([
      {
        d:
          "M0 250000L2000000 0A1000000 250000 0 0 1 1000000 250000" +
          "Q0 1000000 0 500000C200000 100000 400000 200000 600000 300000Z",
        fill: "norm",
        stroke: true,
      },
      // No w/h: shape space; a path that doesn't start with moveTo starts at 0,0.
      { d: "M0 0L5 5", fill: "none", stroke: false },
    ]);
    expect(g.textRect).toEqual({ l: 0, t: 0, r: 2000000, b: 1000000 });
  });

  test("a:rect with guides", () => {
    const g = customGeometry(
      xml(`<a:custGeom><a:gdLst><a:gd name="m" fmla="*/ w 1 10"/></a:gdLst>
        <a:rect l="m" t="0" r="hc" b="b"/>
        <a:pathLst><a:path><a:moveTo><a:pt x="m" y="0"/></a:moveTo></a:path></a:pathLst></a:custGeom>`),
      1000,
      500,
    );
    expect(g.textRect).toEqual({ l: 100, t: 0, r: 500, b: 500 });
    expect(g.paths[0]!.d).toBe("M100 0");
  });
});

describe("shapeGeometry", () => {
  const spPr = (inner: string) =>
    xml(`<p:spPr xmlns:p="${NS.p}">${inner}</p:spPr>`);

  test("prstGeom with its avLst", () => {
    const g = shapeGeometry(
      spPr(
        `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst></a:prstGeom>`,
      ),
      1200000,
      600000,
    );
    expect(g.paths[0]!.d).toBe(
      d("roundRect", 1200000, 600000, { adj: 50000 })[0]!,
    );
    expect(g.paths[0]!.d).toStartWith("M0 300000A300000 300000");
  });

  test("custGeom", () => {
    const g = shapeGeometry(
      spPr(
        `<a:custGeom><a:pathLst><a:path w="2" h="2"><a:moveTo><a:pt x="1" y="1"/></a:moveTo></a:path></a:pathLst></a:custGeom>`,
      ),
      100,
      100,
    );
    expect(g.paths[0]!.d).toBe("M50 50");
  });

  test("neither: a rectangle", () => {
    expect(shapeGeometry(undefined, 10, 20)).toEqual(
      presetGeometry("rect", 10, 20)!,
    );
    expect(shapeGeometry(spPr(""), 10, 20).paths[0]!.d).toBe(
      "M0 0L10 0L10 20L0 20Z",
    );
  });

  test("unknown preset: throws, or warns and draws a rectangle", () => {
    const el = spPr(`<a:prstGeom prst="bogus"/>`);
    expect(() => shapeGeometry(el, 10, 20)).toThrow(/bogus/);
    const warnings: string[] = [];
    const g = shapeGeometry(el, 10, 20, (m) => warnings.push(m));
    expect(g.paths[0]!.d).toBe("M0 0L10 0L10 20L0 20Z");
    expect(warnings).toEqual([
      'Unknown preset geometry "bogus", drawn as a rectangle',
    ]);
  });
});
