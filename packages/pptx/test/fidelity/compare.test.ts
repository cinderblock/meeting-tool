// The fidelity scores, on synthetic images (no browser needed, so it runs in `bun test`).
import { describe, expect, test } from "bun:test";
import { compare, type Image } from "./compare.ts";

const W = 200;
const H = 100;

/** White, with a black bar `bar` pixels wide at x. */
function image(x: number, bar = 4, colour = [0, 0, 0]): Image {
  const data = new Uint8Array(W * H * 4).fill(255);
  for (let y = 20; y < 80; y++)
    for (let dx = 0; dx < bar; dx++)
      data.set([...colour, 255], (y * W + x + dx) * 4);
  return { width: W, height: H, data };
}

describe("compare", () => {
  test("identical images score zero", () => {
    const s = compare(image(50), image(50));
    expect(s.exact).toBe(0);
    expect(s.tolerant).toBe(0);
  });

  test("a one-pixel shift fails exact but passes tolerant", () => {
    const s = compare(image(50), image(51));
    expect(s.exact).toBeGreaterThan(0);
    expect(s.tolerant).toBe(0);
  });

  test("a shape that is missing fails both", () => {
    const blank = {
      width: W,
      height: H,
      data: new Uint8Array(W * H * 4).fill(255),
    };
    const s = compare(image(50), blank);
    // The bar is 4 × 60 pixels of 200 × 100.
    expect(s.exact).toBeCloseTo(1.2, 5);
    expect(s.tolerant).toBeCloseTo(1.2, 5);
  });

  test("a shape far from its place fails tolerant", () => {
    const s = compare(image(50), image(120));
    expect(s.tolerant).toBeCloseTo(2.4, 5);
  });

  test("a wrong colour fails, a near one doesn't", () => {
    expect(
      compare(image(50), image(50, 4, [200, 0, 0])).tolerant,
    ).toBeGreaterThan(0);
    expect(compare(image(50), image(50, 4, [8, 8, 8])).tolerant).toBe(0);
  });

  test("the diff marks unmatched pixels red", () => {
    const { diff } = compare(image(50), image(120));
    const at = (x: number, y: number) => [
      ...diff.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3),
    ];
    expect(at(51, 50)).toEqual([230, 0, 0]);
    expect(at(10, 10)).not.toEqual([230, 0, 0]);
  });

  test("sizes must agree", () => {
    expect(() =>
      compare(image(50), { width: 1, height: 1, data: new Uint8Array(4) }),
    ).toThrow("Size differs");
  });
});
