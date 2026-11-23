// The fidelity harness: compiles every deck in test/decks that has PowerPoint's
// reference PNGs (<deck>-<n>.png, made by the make-*.ps1 generators), renders each
// slide's static state in headless Chrome at the reference's size, and scores it against
// the reference (see compare.ts).
//
//   bun run test:fidelity                 compare with baseline.json; fail if worse
//   bun run test:fidelity --update        rewrite baseline.json from this run
//   bun run test:fidelity --deck text     only these decks (repeatable)
//
// Fails when a slide's score is worse than its baseline by more than MARGIN percentage
// points, or a slide has no baseline. The report (reference | ours | diff, worst first)
// goes to $TEMP/pptx-fidelity/index.html. Needs Chrome or Edge, so it isn't part of
// `bun test`.
import { DOMParser } from "@xmldom/xmldom";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PNG } from "pngjs";
import { compilePptx, COMPILER } from "../../src/index.ts";
import { compare, RADIUS, type Image } from "./compare.ts";
import { reportHtml, type ReportRow } from "./report.ts";
import { launchBrowser, SlideRasteriser, staticLayers } from "./render.ts";

/** How much worse (percentage points) a score may get before the run fails. */
const MARGIN = 0.1;
const DECKS = resolve(import.meta.dir, "../decks");
const BASELINE = resolve(import.meta.dir, "baseline.json");
const OUT = join(tmpdir(), "pptx-fidelity");

type Baseline = Record<
  string,
  Record<string, { exact: number; tolerant: number }>
>;

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    update: { type: "boolean", default: false },
    deck: { type: "string", multiple: true },
  },
});

const parseXml = (text: string) =>
  new DOMParser().parseFromString(
    text,
    "application/xml",
  ) as unknown as Document;

function decks(): { name: string; references: string[] }[] {
  const files = readdirSync(DECKS);
  return files
    .filter((f) => f.endsWith(".pptx"))
    .map((f) => f.slice(0, -5))
    .filter((name) => !args.deck || args.deck.includes(name))
    .map((name) => {
      const pattern = new RegExp(`^${escapeRegExp(name)}-(\\d+)\\.png$`);
      const references = files
        .flatMap((f) => {
          const m = pattern.exec(f);
          return m ? [{ n: Number(m[1]), f }] : [];
        })
        .sort((a, b) => a.n - b.n)
        .map((r) => r.f);
      return { name, references };
    })
    .filter((d) => d.references.length > 0);
}

function readPng(path: string): Image {
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: png.data };
}

function writePng(path: string, img: Image) {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  writeFileSync(path, PNG.sync.write(png));
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `2026-11-22 8:55 PM PST (04:55Z)`. */
function stamp(d: Date) {
  const local = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).formatToParts(d);
  const p = (t: string) => local.find((x) => x.type === t)?.value ?? "";
  const utc = d.toISOString().slice(11, 16);
  return `${p("year")}-${p("month")}-${p("day")} ${p("hour")}:${p("minute")} ${p("dayPeriod")} ${p("timeZoneName")} (${utc}Z)`;
}

async function main() {
  const found = decks();
  if (!found.length)
    throw new Error(`No decks with reference PNGs in ${DECKS}`);
  const baseline: Baseline = await Bun.file(BASELINE)
    .json()
    .catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return {};
      throw e;
    });

  // Start each run with an empty report directory: only files this harness wrote.
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT))
    if (/\.(png|html)$/.test(f)) rmSync(join(OUT, f));

  const browser = await launchBrowser();
  const rows: ReportRow[] = [];
  const errors: string[] = [];
  const next: Baseline = {};
  try {
    const raster = await SlideRasteriser.open(browser);
    for (const { name, references } of found) {
      const bytes = new Uint8Array(
        await Bun.file(join(DECKS, `${name}.pptx`)).arrayBuffer(),
      );
      let compiled;
      try {
        compiled = compilePptx(bytes, { parseXml });
      } catch (e) {
        errors.push(`${name}: compile failed: ${(e as Error).stack}`);
        continue;
      }
      if (compiled.deck.slides.length !== references.length) {
        errors.push(
          `${name}: ${compiled.deck.slides.length} slides but ${references.length} reference PNGs; re-run its generator`,
        );
        continue;
      }
      next[name] = {};
      for (const [i, slide] of compiled.deck.slides.entries()) {
        const n = i + 1;
        const reference = readPng(join(DECKS, references[i]!));
        let ours: Image;
        try {
          const png = await raster.render(
            staticLayers(compiled, slide),
            reference.width,
            reference.height,
          );
          const decoded = PNG.sync.read(png);
          ours = {
            width: decoded.width,
            height: decoded.height,
            data: decoded.data,
          };
        } catch (e) {
          errors.push(
            `${name} slide ${n}: render failed: ${(e as Error).message}`,
          );
          continue;
        }
        const scores = compare(reference, ours);
        const exact = round(scores.exact);
        const tolerant = round(scores.tolerant);
        next[name][n] = { exact, tolerant };
        const was = baseline[name]?.[n];
        const verdict: ReportRow["verdict"] = !was
          ? "new"
          : exact > was.exact + MARGIN || tolerant > was.tolerant + MARGIN
            ? "worse"
            : exact < was.exact - MARGIN || tolerant < was.tolerant - MARGIN
              ? "better"
              : "same";
        const base = `${name}-${n}`;
        writePng(join(OUT, `${base}-ref.png`), reference);
        writePng(join(OUT, `${base}-ours.png`), ours);
        writePng(join(OUT, `${base}-diff.png`), scores.diff);
        rows.push({
          deck: name,
          slide: n,
          exact,
          tolerant,
          baseline: was,
          verdict,
          reference: `${base}-ref.png`,
          ours: `${base}-ours.png`,
          diff: `${base}-diff.png`,
        });
      }
    }
    await raster.close();
  } finally {
    await browser.close();
  }

  const report = join(OUT, "index.html");
  writeFileSync(
    report,
    reportHtml(rows, {
      compiler: COMPILER,
      date: stamp(new Date()),
      radius: RADIUS,
      margin: MARGIN,
    }),
  );

  const mean = (k: "exact" | "tolerant") =>
    rows.reduce((s, r) => s + r[k], 0) / (rows.length || 1);
  const worst = [...rows].sort((a, b) => b.tolerant - a.tolerant)[0];
  console.log(
    `${rows.length} slides in ${Object.keys(next).length} decks. Mean tolerant ${mean("tolerant").toFixed(2)}%, exact ${mean("exact").toFixed(2)}%.` +
      (worst
        ? ` Worst: ${worst.deck} slide ${worst.slide} (tolerant ${worst.tolerant}%, exact ${worst.exact}%).`
        : ""),
  );
  console.log(`Report: ${report}`);

  if (errors.length) {
    console.error(`\n${errors.join("\n")}`);
    process.exitCode = 1;
    return;
  }

  if (args.update) {
    // Decks not run this time keep their entries.
    const merged = { ...baseline, ...next };
    const sorted = Object.fromEntries(
      Object.keys(merged)
        .sort()
        .map((k) => [k, merged[k]]),
    );
    writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`Baseline written: ${BASELINE}`);
    return;
  }

  const worse = rows.filter((r) => r.verdict === "worse");
  const fresh = rows.filter((r) => r.verdict === "new");
  const better = rows.filter((r) => r.verdict === "better");
  for (const r of worse)
    console.error(
      `WORSE ${r.deck} slide ${r.slide}: tolerant ${r.baseline!.tolerant} → ${r.tolerant}, exact ${r.baseline!.exact} → ${r.exact}`,
    );
  for (const r of fresh)
    console.error(`NO BASELINE ${r.deck} slide ${r.slide}: run with --update`);
  if (better.length)
    console.log(
      `${better.length} slides better than baseline; run with --update to lock them in.`,
    );
  if (worse.length || fresh.length) process.exitCode = 1;
}

await main();
