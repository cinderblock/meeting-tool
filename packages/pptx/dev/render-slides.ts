// Renders every slide of a test deck (static state: all layers shown) to PNG next to
// PowerPoint's reference, for eyeballing. The fidelity harness (test/fidelity) scores them.
//   bun dev/render-slides.ts [basics.pptx] [outDir]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { compileDeck } from "../test/support.ts";

const name = process.argv[2] ?? "basics.pptx";
const out = process.argv[3] ?? join(process.env.TEMP ?? "/tmp", "pptx-render");
mkdirSync(out, { recursive: true });

const t0 = performance.now();
const { deck, files } = await compileDeck(name);
console.log(
  `compiled in ${Math.round(performance.now() - t0)} ms; warnings:\n  ${deck.warnings.join("\n  ") || "none"}`,
);
console.log(
  "fonts:",
  deck.fonts.map((f) => `${f.requested} → ${f.used}`).join(", "),
);

const dataUrl = (path: string) => {
  let svg = files.get(path) as string;
  svg = svg.replace(/href="(media\/[^"]+)"/g, (_, m: string) => {
    const bytes = files.get(m) as Uint8Array;
    const ext = m.split(".").pop()!.toLowerCase();
    const type =
      ext === "svg"
        ? "image/svg+xml"
        : ext === "jpg"
          ? "image/jpeg"
          : `image/${ext}`;
    return `href="data:${type};base64,${Buffer.from(bytes).toString("base64")}"`;
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
for (const [i, s] of deck.slides.entries()) {
  const layers: string[] = [];
  if ("layer" in s.background) layers.push(dataUrl(s.background.layer.file));
  if (s.showMasterShapes)
    for (const l of deck.masters[s.master]?.layers ?? [])
      layers.push(dataUrl(l.file));
  for (const l of s.layers) layers.push(dataUrl(l.file));
  const bg = "color" in s.background ? s.background.color : "#fff";
  const html = `<body style="margin:0;background:${bg}">${layers
    .map(
      (u) =>
        `<img src="${u}" style="position:absolute;left:0;top:0;width:1280px;height:720px">`,
    )
    .join("")}</body>`;
  await page.setContent(html);
  await page.waitForTimeout(100);
  const file = join(out, `${name.replace(/\.pptx$/, "")}-${i + 1}.png`);
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
