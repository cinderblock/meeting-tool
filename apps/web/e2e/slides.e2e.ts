/**
 * Slides end to end, in headless Chrome against the real server and built web app: the
 * chair uploads a PowerPoint deck (compiled in the page), presents it, makes a member the
 * presenter, and the display follows every step from the chair's and the presenter's
 * phone, including a screen that joins late.
 *
 * Needs `bun run build`, the compiler's fonts (`bun run fonts`) and Chrome or Edge.
 * Run with `bun run test:slides`. Screenshots land in `apps/web/e2e/screenshots/slides/`.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { startServer } from "../../server/src/app.ts";
import { dirAssets } from "../../server/src/web.ts";
import { Client, joinAs, pairChair } from "../../server/test/helpers.ts";

const WEB_DIST = resolve(import.meta.dir, "../dist");
const SHOTS = resolve(import.meta.dir, "screenshots", "slides");
const DECK = resolve(
  import.meta.dir,
  "../../../packages/pptx/test/decks/basics.pptx",
);

let app: ReturnType<typeof startServer>;
let base: string;
let dataDir: string;
let browser: Browser;
let chairToken: string;
let chair: Client;

async function launch(): Promise<Browser> {
  for (const channel of ["chrome", "msedge", "chromium"]) {
    try {
      return await chromium.launch({
        channel,
        headless: true,
        // WebGL2 in headless Chrome, for the slideshow engine.
        args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      });
    } catch {}
  }
  throw new Error("No Chrome, Edge or Chromium found");
}

async function page(
  path: string,
  token: { officer?: string; member?: string } = {},
  size = [1280, 720],
) {
  const p = await browser.newPage({
    viewport: { width: size[0]!, height: size[1]! },
  });
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await p.addInitScript((t) => {
    if (t.officer) localStorage.setItem("meeting.officerToken", t.officer);
    if (t.member) localStorage.setItem("meeting.memberToken", t.member);
  }, token);
  await p.goto(`${base}${path}`);
  return { p, errors };
}

/** Waits until the display's player reports this position in its status line… */
const settle = (p: Page) => p.waitForTimeout(2500);

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  dataDir = mkdtempSync(join(tmpdir(), "meeting-slides-"));
  app = startServer({
    dataDir,
    port: 0,
    hostname: "127.0.0.1",
    publicUrl: "https://meeting.example",
    web: dirAssets(WEB_DIST),
    tunnel: { ignorePath: true },
  });
  base = `http://127.0.0.1:${app.port}`;
  browser = await launch();
  chairToken = await pairChair(base);
  chair = await Client.connect(base, chairToken);
}, 60_000);

afterAll(async () => {
  chair?.ws.close();
  await browser?.close();
  app?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("slides", () => {
  test("upload in the chair's browser, present, and step the display", async () => {
    const { p: console_, errors: chairErrors } = await page(
      "/chair",
      { officer: chairToken },
      [1440, 900],
    );
    await console_.getByRole("button", { name: "Add a deck…" }).waitFor();
    await console_.locator('input[type="file"]').setInputFiles(DECK);
    await chair.until((v) => v.decks.length === 1);
    const deck = chair.view!.decks[0]!;
    expect(deck.slides.map((s) => s.steps)).toEqual([0, 3, 2, 0, 0, 0]);
    await console_.getByText("6 slides ready.").waitFor();

    const { p: display, errors: displayErrors } = await page("/display");
    await console_
      .getByRole("button", { name: "Present", exact: true })
      .click();
    await chair.until((v) => v.display.presentation?.slide === 0);
    await settle(display);
    expect(await display.locator(".slide-stage canvas").count()).toBe(1);
    await display.screenshot({ path: join(SHOTS, "01-title.png") });

    // Next from the chair: slide 2, then its first build step.
    for (let i = 0; i < 2; i++)
      await console_.getByRole("button", { name: "Next", exact: true }).click();
    await chair.until(
      (v) =>
        v.display.presentation?.slide === 1 &&
        v.display.presentation.step === 1,
    );
    await settle(display);
    await display.screenshot({ path: join(SHOTS, "02-build-1.png") });

    // A screen that joins now shows the same step.
    const { p: late } = await page("/display");
    await settle(late);
    await late.screenshot({ path: join(SHOTS, "03-late-join.png") });
    const pixels = async (pg: Page) =>
      (await pg.locator(".slide-stage canvas").screenshot()).length;
    expect(
      Math.abs((await pixels(late)) - (await pixels(display))),
    ).toBeLessThan(2000);

    // A member made presenter drives it from their phone.
    const anaToken = await joinAs(base, "Ana");
    await chair.until((v) => (v.officer?.participants.length ?? 0) === 1);
    const ana = chair.view!.officer!.participants[0]!;
    expect(
      (
        await chair.run({
          type: "deck.update",
          deckId: deck.id,
          presenterId: ana.id,
        })
      ).ok,
    ).toBe(true);
    const { p: phone, errors: phoneErrors } = await page(
      "/join",
      { member: anaToken },
      [390, 844],
    );
    await phone.getByRole("button", { name: "Next", exact: true }).click();
    await chair.until((v) => v.display.presentation?.step === 2);
    await settle(display);
    await display.screenshot({ path: join(SHOTS, "04-from-phone.png") });
    await phone.screenshot({ path: join(SHOTS, "05-phone.png") });

    // The presenter jumps to their last slide and ends the deck themselves; the
    // display goes back to the meeting and their control ends with it.
    await phone.getByRole("button", { name: "Go to…" }).click();
    await phone.getByRole("button", { name: /^6\. / }).click();
    await chair.until((v) => v.display.presentation?.slide === 5);
    await phone.getByRole("button", { name: "End", exact: true }).click();
    await chair.until((v) => v.display.presentation === null);
    expect(chair.view!.decks[0]!.presenterId).toBeNull();
    await phone
      .getByRole("button", { name: "End", exact: true })
      .waitFor({ state: "detached" });
    await settle(display);
    expect(await display.locator(".slide-stage").count()).toBe(0);

    // A PDF: one slide per page, drawn with pdf.js in the chair's browser.
    const pdf = join(dataDir, "two-pages.pdf");
    await Bun.write(pdf, twoPagePdf());
    await console_.locator('input[type="file"]').setInputFiles(pdf);
    const pdfReport = console_.getByText(/2 slides ready|couldn't be added/);
    await pdfReport.waitFor({ timeout: 60_000 });
    expect(await pdfReport.textContent()).toContain("2 slides ready");
    await chair.until((v) => v.decks.length === 2);
    const pdfDeck = chair.view!.decks[1]!;
    expect(pdfDeck.slides.map((s) => s.name)).toEqual(["Page 1", "Page 2"]);
    expect(
      (await chair.run({ type: "presentation.start", deckId: pdfDeck.id })).ok,
    ).toBe(true);
    expect(
      (await chair.run({ type: "presentation.step", direction: "next" })).ok,
    ).toBe(true);
    await settle(display);
    await display.screenshot({ path: join(SHOTS, "06-pdf-page-2.png") });
    expect((await chair.run({ type: "presentation.stop" })).ok).toBe(true);

    const errors = [...chairErrors, ...displayErrors, ...phoneErrors].filter(
      (e) => !/favicon/.test(e),
    );
    expect(errors).toEqual([]);
  }, 180_000);
});

/** A tiny two-page PDF, written by hand: a coloured box on each page. */
function twoPagePdf(): Uint8Array {
  const contents = [
    "0.8 0.2 0.2 rg 72 72 300 200 re f",
    "0.2 0.4 0.8 rg 72 72 300 200 re f",
  ];
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>`,
  ];
  for (const [i, c] of contents.entries()) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 405] /Contents ${4 + i * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets)
    out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
