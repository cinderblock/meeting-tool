// bun inspect.ts <deck.pptx> [--json]
// Prints each slide's shape tree (with where each box was inherited from), autofit,
// transition, and its build steps; --json prints the converted engine JSON instead.
import { readDeck, type Shape } from "./deck.ts";
import { convertTiming } from "./timing.ts";

const [file, flag] = process.argv.slice(2);
if (!file) throw new Error("usage: bun inspect.ts <deck.pptx> [--json]");
const deck = readDeck(new Uint8Array(await Bun.file(file).arrayBuffer()));

if (flag === "--json") {
  const out = deck.slides.map((s) => ({
    slide: s.index,
    timing: s.timing ? convertTiming(s.timing) : null,
  }));
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}

const fmt = (n: number) => Math.round(n);
console.log(
  `${fmt(deck.width)}×${fmt(deck.height)} px, ${deck.slides.length} slides, embedded fonts: ${deck.embeddedFonts.join(", ") || "none"}`,
);

function printShape(s: Shape, indent: string) {
  const b = s.box
    ? `${fmt(s.box.x)},${fmt(s.box.y)} ${fmt(s.box.w)}×${fmt(s.box.h)} from ${s.boxFrom}`
    : "no box";
  const ph = s.placeholder
    ? ` ph=${s.placeholder.type}${s.placeholder.idx ? `#${s.placeholder.idx}` : ""}`
    : "";
  const af =
    s.autofit?.kind === "shrink"
      ? ` autofit=shrink ${s.autofit.stored ? `${s.autofit.fontScale * 100}%/-${s.autofit.lineSpacingReduction * 100}% lines` : "(no stored scale)"}`
      : s.autofit?.kind === "shape"
        ? " autofit=grow-shape"
        : "";
  console.log(
    `${indent}#${s.id} ${s.kind} "${s.name}"${ph} ${s.geometry ?? ""} [${b}]${af}`,
  );
  for (const p of s.paragraphs)
    if (p.text) console.log(`${indent}    ${"  ".repeat(p.level)}¶ ${p.text}`);
  for (const c of s.children ?? []) printShape(c, indent + "  ");
}

for (const s of deck.slides) {
  const t = s.transition;
  console.log(
    `\nSlide ${s.index}${s.hidden ? " (hidden)" : ""} — layout ${s.layout.replace(/.*\//, "")}` +
      (t
        ? `, transition ${t.type}${t.option ? `(${t.option})` : ""} ${t.durationMs ?? t.speed ?? ""}${t.durationMs ? "ms" : ""}`
        : ""),
  );
  for (const sh of s.shapes) printShape(sh, "  ");
  if (!s.timing) continue;
  const timing = convertTiming(s.timing);
  console.log(
    `  Build steps: ${timing.steps.length}${timing.autoStart ? " (the first plays on entry)" : ""}`,
  );
  timing.steps.forEach((st, i) => {
    const label =
      i === 0 && timing.autoStart
        ? "on entry"
        : `click ${timing.autoStart ? i : i + 1}`;
    console.log(
      `    ${label}: ${st.effects.map((e) => `${e.presetClass} ${e.presetId} → ${e.target} (${e.start})`).join("; ")}`,
    );
  });
  for (const tr of timing.triggers)
    console.log(`    trigger: click ${tr.shape} → ${tr.effects} effect(s)`);
  for (const w of timing.warnings) console.log(`    ⚠ ${w}`);
}
