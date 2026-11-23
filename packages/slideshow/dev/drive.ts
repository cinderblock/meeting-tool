// Drives the dev harness in headless Chrome: steps through a deck and saves a
// screenshot of each position, with the console. Start `bun run dev` first.
//   bun dev/drive.ts [deck.pptx] [outDir]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";

const deck = process.argv[2] ?? "basics.pptx";
const out =
  process.argv[3] ?? join(process.env.TEMP ?? "/tmp", "slideshow-drive");
mkdirSync(out, { recursive: true });

async function launch(): Promise<Browser> {
  for (const channel of ["chrome", "msedge", "chromium"]) {
    try {
      return await chromium.launch({
        channel,
        headless: true,
        args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      });
    } catch {}
  }
  throw new Error("No Chrome, Edge or Chromium found");
}

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 960, height: 572 } });
const logs: string[] = [];
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.goto(`http://localhost:7795/?deck=${deck}`);
await page
  .waitForFunction(() => (window as any).positions?.length > 0, null, {
    timeout: 15000,
  })
  .catch(() => {});
await page.waitForTimeout(2500);

const shot = async (label: string) => {
  const pos = await page.evaluate(() => (window as any).player?.current);
  await page.screenshot({ path: join(out, `${label}.png`) });
  console.log(label, JSON.stringify(pos));
};

await shot("00-start");
if (!(await page.evaluate(() => !!(window as any).deck))) {
  console.log(logs.join("\n"));
  await browser.close();
  process.exit(1);
}
const total = await page.evaluate(() =>
  (window as any).deck.slides.reduce((n: number, s: any) => n + s.steps + 1, 0),
);
for (let i = 1; i < total; i++) {
  await page.evaluate(() => (window as any).player.next());
  await page.waitForTimeout(2600);
  await shot(String(i).padStart(2, "0"));
}
console.log(
  logs
    .filter((l) => !l.startsWith("[debug]"))
    .slice(0, 60)
    .join("\n"),
);
await browser.close();
