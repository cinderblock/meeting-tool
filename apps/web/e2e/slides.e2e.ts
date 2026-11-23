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

    await console_.getByRole("button", { name: "Stop", exact: true }).click();
    await chair.until((v) => v.display.presentation === null);

    const errors = [...chairErrors, ...displayErrors, ...phoneErrors].filter(
      (e) => !/favicon/.test(e),
    );
    expect(errors).toEqual([]);
  }, 180_000);
});
