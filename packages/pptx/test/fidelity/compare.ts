// Scores how far our render of a slide is from PowerPoint's, in two ways:
//
// - `exact`: the share of pixels pixelmatch calls different (anti-aliasing ignored).
//   Any shift counts, so text one pixel off scores as badly as text that is missing.
// - `tolerant`: the share of pixels with no matching pixel within RADIUS pixels in the
//   other image, checked both ways. A glyph a pixel or two off still matches; a missing
//   shape, a wrong colour or a line broken in a different place does not.
//
// Both are percentages of the slide's pixels; lower is better.
import pixelmatch from "pixelmatch";

export interface Image {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel. */
  data: Uint8Array;
}

export interface Scores {
  exact: number;
  tolerant: number;
}

/** pixelmatch's default: 0.1 of the largest YIQ colour difference. */
const THRESHOLD = 0.1;
/** How far a pixel may move and still count as matching. */
export const RADIUS = 2;
/** Not grey, so no faded unchanged pixel in pixelmatch's output can equal it. */
const AA: [number, number, number] = [255, 171, 1];

export function compare(
  reference: Image,
  ours: Image,
): Scores & { diff: Image } {
  const { width, height } = reference;
  if (ours.width !== width || ours.height !== height)
    throw new Error(
      `Size differs: reference ${width}×${height}, ours ${ours.width}×${ours.height}`,
    );
  const diff = new Uint8Array(width * height * 4);
  // Orange marks pixels that differ exactly but match within RADIUS; red (painted
  // below) the ones that don't match at all. Anti-aliasing gets its own near-orange so
  // the tolerant score can skip it as pixelmatch does: then tolerant <= exact always.
  const exactCount = pixelmatch(
    reference.data,
    ours.data,
    diff,
    width,
    height,
    {
      threshold: THRESHOLD,
      includeAA: false,
      alpha: 0.15,
      diffColor: [255, 170, 0],
      aaColor: AA,
    },
  );
  const mask = tolerantMask(reference, ours, THRESHOLD, RADIUS);
  let tolerantCount = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const o = p * 4;
    if (diff[o] === AA[0] && diff[o + 1] === AA[1] && diff[o + 2] === AA[2])
      continue;
    tolerantCount++;
    diff.set([230, 0, 0, 255], o);
  }
  const total = width * height;
  return {
    exact: (100 * exactCount) / total,
    tolerant: (100 * tolerantCount) / total,
    diff: { width, height, data: diff },
  };
}

/**
 * 1 where a pixel in either image has no pixel within `radius` in the other image whose
 * colour is within `threshold` of it.
 */
export function tolerantMask(
  a: Image,
  b: Image,
  threshold: number,
  radius: number,
): Uint8Array {
  const { width, height } = a;
  const maxDelta = 35215 * threshold * threshold;
  const ya = yiq(a);
  const yb = yiq(b);
  const out = new Uint8Array(width * height);
  const unmatched = (from: Float32Array, to: Float32Array, p: number) => {
    const x0 = p % width;
    const y0 = (p - x0) / width;
    const f = p * 3;
    if (delta(from, f, to, f) <= maxDelta) return false;
    for (let dy = -radius; dy <= radius; dy++) {
      const y = y0 + dy;
      if (y < 0 || y >= height) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = x0 + dx;
        if (x < 0 || x >= width) continue;
        if (delta(from, f, to, (y * width + x) * 3) <= maxDelta) return false;
      }
    }
    return true;
  };
  for (let p = 0; p < out.length; p++)
    if (unmatched(ya, yb, p) || unmatched(yb, ya, p)) out[p] = 1;
  return out;
}

/** Each pixel as YIQ, blended onto white (the slides are opaque; this is for safety). */
function yiq(img: Image): Float32Array {
  const n = img.width * img.height;
  const out = new Float32Array(n * 3);
  const d = img.data;
  for (let p = 0; p < n; p++) {
    const a = d[p * 4 + 3]! / 255;
    const r = 255 + (d[p * 4]! - 255) * a;
    const g = 255 + (d[p * 4 + 1]! - 255) * a;
    const b = 255 + (d[p * 4 + 2]! - 255) * a;
    out[p * 3] = r * 0.29889531 + g * 0.58662247 + b * 0.11448223;
    out[p * 3 + 1] = r * 0.59597799 - g * 0.2741761 - b * 0.32180189;
    out[p * 3 + 2] = r * 0.21147017 - g * 0.52261711 + b * 0.31114694;
  }
  return out;
}

/** The perceptual colour difference pixelmatch uses (Kotsarenko and Ramos, 2009). */
function delta(a: Float32Array, i: number, b: Float32Array, j: number) {
  const y = a[i]! - b[j]!;
  const iq = a[i + 1]! - b[j + 1]!;
  const q = a[i + 2]! - b[j + 2]!;
  return 0.5053 * y * y + 0.299 * iq * iq + 0.1957 * q * q;
}
