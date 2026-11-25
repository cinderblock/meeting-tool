/**
 * Layout tests: every page, at the screen sizes it will meet, filled with the
 * longest realistic content, must show all of its text. Uses the same check
 * the app runs live (`src/lib/layoutCheck.ts`).
 *
 * Needs the built web app (`bun run build`) and Chrome or Edge installed.
 * Run with `bun run test:layout`. Screenshots of failures land in
 * `apps/web/e2e/screenshots/` (gitignored); `LAYOUT_SHOTS=1` keeps them all.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { LayoutIssue } from "@meeting/core";
import { startServer } from "../../server/src/app.ts";
import { dirAssets } from "../../server/src/web.ts";
import {
  Client,
  cleanups,
  joinAs,
  pairChair,
} from "../../server/test/helpers.ts";

const WEB_DIST = resolve(import.meta.dir, "../dist");
const SHOTS = resolve(import.meta.dir, "screenshots");

// Long, but all within the app's own input limits.
const TITLE =
  "Silicon Valley DSA General Meeting: October 2026, Hall B and Zoom";
const NAMES = [
  "Maria Guadalupe Hernández-Villanueva de la Cruz",
  "Bartholomew-Alexandrovich-Konstantinopoulos-Featherstonehaugh", // no spaces at all
  "Nguyễn Thị Minh Khai",
  "李小龍",
  "Siobhán Ní Dhomhnaill-O'Shaughnessy",
  "Oluwaseun Adebayo-Okonkwo",
  "Alex",
  "Jo",
  "Priyanka Venkataraghavan Subramaniam",
  "Christopher Montgomery Wellington III",
  "Ana",
  "Ben",
  "Cai",
  "Dee",
  "Eli",
  "Fen",
  "Gus",
  "Hana",
  "Ivo",
  "June",
  "Kai",
  "Lou",
  "Mo",
  "Noa",
];
const PRONOUNS = [
  "they/them",
  "she/her",
  "he/him",
  "any pronouns (ask me!)",
  "xe/xem/xyr",
  "",
];
const ITEM_TITLES = [
  "Call to order, land acknowledgement and community agreements",
  "Approval of the agenda and of the minutes of the September general meeting",
  "Resolution 2026-14: Endorsing the Santa Clara County tenant protection ordinance",
  "Report from the Housing Justice Working Group",
  "Breakout discussions: priorities for the 2027 campaign cycle",
  "Break",
  "Steering committee elections: nominations and candidate statements",
  "Treasurer's report and budget amendment",
  "New business",
  "Announcements and adjournment",
];
const NOTES =
  "Moved by the Housing Justice Working Group. Text: the chapter endorses the ordinance and commits to phone banking every Tuesday through the vote. Amendments must be submitted in writing to the secretary.";
const LONG_QUESTION =
  `Resolved, that ${"Silicon Valley DSA endorses the Santa Clara County tenant protection ordinance, commits members and resources to the campaign, and directs the Housing Justice Working Group to coordinate with coalition partners; ".repeat(9)}`.slice(
    0,
    2000,
  );

const VIEWPORTS = {
  display: [
    [1920, 1080],
    [1366, 768],
    [1280, 720],
    [1024, 768],
  ],
  phone: [
    [390, 844],
    [360, 740],
    [320, 568],
  ],
  chair: [
    [1440, 900],
    [1024, 768],
    [390, 844],
  ],
} as const;

let app: ReturnType<typeof startServer>;
let base: string;
let dataDir: string;
let inject: string;
let chairToken: string;
let memberToken: string;
let chair: Client;
const memberIds: string[] = [];
/** Participant id → the room they're counted in by hand. */
const handVoters = new Map<string, string>();
/** The longest room name the app accepts. */
const OVERFLOW_ROOM = "Overflow: the library basement, room B14";

async function launch(): Promise<Browser> {
  for (const channel of ["chrome", "msedge", "chromium"]) {
    try {
      // Headless Chrome turns smooth scrolling off; phones have it on.
      return await chromium.launch({
        channel,
        headless: true,
        args: ["--enable-smooth-scrolling"],
      });
    } catch {
      // Try the next one.
    }
  }
  throw new Error("No Chrome, Edge or Chromium found for the layout tests.");
}

beforeAll(async () => {
  if (!existsSync(join(WEB_DIST, "index.html")))
    throw new Error("Build the web app first: bun run build");
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "inject.ts")],
    target: "browser",
    format: "iife",
  });
  inject = await built.outputs[0]!.text();

  dataDir = mkdtempSync(join(tmpdir(), "meeting-layout-"));
  app = startServer({
    dataDir,
    port: 0,
    hostname: "127.0.0.1",
    publicUrl: "https://meeting.svdsa.example",
    web: dirAssets(WEB_DIST),
    tunnel: { ignorePath: true },
    // As in the desktop app, with more screens than a meeting would have.
    screens: {
      info: () => ({
        monitors: [
          { id: 1, width: 1080, height: 1920, primary: false },
          { id: 2, width: 3840, height: 2160, primary: true },
          { id: 3, width: 1920, height: 1080, primary: false },
          { id: 4, width: 1080, height: 1920, primary: false },
        ],
        showing: { monitor: 3 },
      }),
      show() {},
    },
  });
  base = `http://127.0.0.1:${app.port}`;
  await launch().then((b) => b.close()); // Fail early if there's no browser.

  chairToken = await pairChair(base);
  chair = await Client.connect(base, chairToken);
  const ok = async (command: unknown) => {
    const r = await chair.run(command);
    if (!r.ok) throw new Error(`${JSON.stringify(command)}: ${r.error}`);
  };
  await ok({ type: "meeting.rename", title: TITLE });
  for (const [i, title] of ITEM_TITLES.entries())
    await ok({
      type: "agenda.add",
      title,
      kind: i === 4 ? "breakout" : "discussion",
      plannedMs: (10 + i * 5) * 60_000,
      notes: i === 2 ? NOTES : "",
    });
  memberToken = await joinAs(base, NAMES[0]!);
  for (const name of NAMES.slice(1)) await joinAs(base, name);
  await chair.until((v) => v.officer!.participants.length === NAMES.length);
  const people = chair.view!.officer!.participants;
  await ok({
    type: "meeting.configure",
    config: { rooms: ["Main room", OVERFLOW_ROOM] },
  });
  for (const [i, p] of people.entries()) {
    memberIds.push(p.id);
    await ok({
      type: "participant.update",
      id: p.id,
      changes: {
        pronouns: PRONOUNS[i % PRONOUNS.length],
        location: i % 3 === 0 ? "remote" : "room",
      },
    });
    await ok({ type: "participant.credential", id: p.id, voting: true });
    // Some in the room vote by hand, a few of them in the overflow room.
    if (i % 3 !== 0 && i % 4 === 1) {
      const room = i % 8 === 1 ? OVERFLOW_ROOM : "Main room";
      await ok({
        type: "participant.set_voting",
        id: p.id,
        method: "hand",
        room,
      });
      handVoters.set(p.id, room);
    }
  }
  await ok({ type: "meeting.start" });
  const items = chair.view!.agenda;
  await ok({ type: "agenda.activate", id: items[0]!.id });
  await ok({ type: "agenda.activate", id: items[1]!.id });
  await ok({ type: "agenda.activate", id: items[2]!.id });
  await ok({
    type: "agenda.update",
    id: items[2]!.id,
    changes: { debateMode: true },
  });

  // The longest names first, so they're the ones on screen.
  const byLength = [...people].sort((a, b) => b.name.length - a.name.length);
  for (const [i, p] of byLength.entries()) {
    await ok({
      type: "stack.request",
      participantId: p.id,
      kind:
        i === 3 ? "point_of_order" : i === 5 ? "clarifying_question" : "speak",
      stance: i % 2 ? "against" : "for",
    });
  }
  await ok({ type: "floor.give" });
  await ok({
    type: "timer.create",
    label: "Presentation: Housing Justice WG",
    durationMs: 10 * 60_000,
    start: true,
  });
  await ok({
    type: "timer.create",
    label: "Breakout rooms return in",
    durationMs: 15 * 60_000,
    start: true,
  });
  await ok({ type: "meeting.configure", config: { elmoThreshold: 10 } });
  mkdirSync(SHOTS, { recursive: true });
  // The shared helpers close their sockets after each test; this suite's
  // chair connection has to outlive them all. `app.stop()` closes it.
  cleanups.length = 0;
}, 60_000);

afterAll(async () => {
  app?.stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

const run = async (command: unknown) => {
  const r = await chair.run(command);
  if (!r.ok) throw new Error(`${JSON.stringify(command)}: ${r.error}`);
};

/** Opens a page as a given identity and returns what the check finds. */
async function check(
  path: string,
  [width, height]: readonly [number, number],
  token: { officer?: string; member?: string; consoleMode?: string } = {},
  ready = "main, .display",
): Promise<{ issues: LayoutIssue[]; page: Page; browser: Browser }> {
  // A browser per check: bun test kills child processes when a test fails,
  // Chrome included, and a shared one would hang every test after it.
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(15_000);
  await page.addInitScript((t) => {
    if (t.officer) localStorage.setItem("meeting.officerToken", t.officer);
    if (t.member) localStorage.setItem("meeting.memberToken", t.member);
    if (t.consoleMode)
      localStorage.setItem("meeting.consoleMode", t.consoleMode);
  }, token);
  await page.goto(`${base}${path}`);
  await page.waitForSelector(ready);
  await page.waitForFunction(
    () => !document.body.textContent?.includes("Connecting…"),
  );
  await page.evaluate(() => document.fonts.ready);
  await page.addScriptTag({ content: inject });
  await page.waitForTimeout(150);
  const issues = await page.evaluate(() =>
    (
      globalThis as unknown as { findLayoutIssues: () => LayoutIssue[] }
    ).findLayoutIssues(),
  );
  return { issues, page, browser };
}

async function expectFits(
  name: string,
  path: string,
  size: readonly [number, number],
  token = {},
  ready?: string,
) {
  const { issues, page, browser } = await check(path, size, token, ready);
  const label = `${name} at ${size[0]}×${size[1]}`;
  // LAYOUT_SHOTS=1 keeps a screenshot of every check, to eyeball.
  if (issues.length || process.env.LAYOUT_SHOTS) {
    await page.screenshot({
      path: join(
        SHOTS,
        `${name.replace(/\W+/g, "-")}-${size[0]}x${size[1]}.png`,
      ),
    });
    console.error(
      `\n${label}:\n${issues.map((i) => `  ${i.kind} +${Math.round(i.overBy)}px ${i.where} "${i.text}"`).join("\n")}`,
    );
  }
  await browser.close();
  expect({ label, issues }).toEqual({ label, issues: [] });
}

describe("the display fits the screen", () => {
  for (const layout of ["standard", "stack", "agenda", "message"] as const) {
    for (const size of VIEWPORTS.display) {
      test(`${layout} layout`, async () => {
        await run({
          type: "display.set",
          changes: {
            layout,
            voteId: null,
            message:
              layout === "message"
                ? "We're on a 10 minute break. Breakout rooms return at 8:15 PM. Please be back on time so we can finish the elections."
                : "Childcare is in room 104. Masks are available at the front desk.",
          },
        });
        await expectFits(`display-${layout}`, `/display`, size);
      });
    }
  }
});

describe("votes on the display", () => {
  test("an open vote on the longest motion the app accepts", async () => {
    await run({ type: "display.set", changes: { message: "" } });
    await run({
      type: "vote.open",
      question: LONG_QUESTION,
      threshold: "two_thirds",
      mode: "roll_call",
    });
    for (const size of VIEWPORTS.display)
      await expectFits("display-vote-open", "/display", size);
  });

  test("a closed roll call with every name listed", async () => {
    const voteId = chair.view!.vote!.id;
    for (const [i, id] of memberIds.entries())
      if (!handVoters.has(id))
        await run({
          type: "vote.cast",
          voteId,
          participantId: id,
          choice: i % 5 === 0 ? "no" : i % 7 === 0 ? "abstain" : "yes",
        });
    for (const room of new Set(handVoters.values())) {
      const n = [...handVoters.values()].filter((r) => r === room).length;
      await run({
        type: "vote.hand_enter",
        voteId,
        room,
        kind: "tally",
        tally: { yes: n - 1, no: 1, abstain: 0 },
        supersedes: null,
        note: "",
      });
    }
    await run({ type: "vote.close", voteId });
    for (const size of VIEWPORTS.display)
      await expectFits("display-vote-result", "/display", size);
  });
});

describe("the member's phone", () => {
  test("on the stack, with a vote open", async () => {
    await run({
      type: "vote.open",
      question: LONG_QUESTION.slice(0, 600),
      mode: "counted",
    });
    for (const size of VIEWPORTS.phone)
      await expectFits("join", "/join", size, { member: memberToken }, ".card");
  });
});

describe("the officer console", () => {
  test("with a vote open and a full stack", async () => {
    for (const size of VIEWPORTS.chair)
      await expectFits(
        "chair",
        "/chair",
        size,
        { officer: chairToken },
        ".chair-grid",
      );
  });
});

describe("motions on the officer console", () => {
  test("a main motion with two amendments and the previous question", async () => {
    const make = async (kind: string, extra: object = {}) => {
      const count = chair.view!.motions.pending.length + 1;
      await run({ type: "motion.make", kind, mover: NAMES[1], ...extra });
      await chair.until((v) => v.motions.pending.length === count);
      const top = chair.view!.motions.pending.at(-1)!;
      if (top.status === "awaiting_second") {
        await run({ type: "motion.second", motionId: top.id });
        await chair.until(
          (v) => v.motions.pending.at(-1)!.status === "pending",
        );
      }
    };
    await make("main", { text: LONG_QUESTION.slice(0, 900) });
    await make("amend", {
      text: `Strike ${LONG_QUESTION.slice(0, 200)} and insert ${LONG_QUESTION.slice(0, 200)}`,
      newText: LONG_QUESTION.slice(0, 900),
    });
    await make("amend", { text: LONG_QUESTION.slice(0, 400) });
    await make("previous_question");
    for (const size of VIEWPORTS.chair) {
      await expectFits(
        "chair-motions",
        "/chair",
        size,
        { officer: chairToken },
        ".chair-grid",
      );
      await expectFits(
        "clerk-view",
        "/chair",
        size,
        { officer: chairToken, consoleMode: "motions" },
        ".clerk-grid",
      );
    }
  });
});

describe("recording motions in the clerk view", () => {
  test("by keyboard: move, second, adopt, take back", async () => {
    const main = chair.view!.motions.pending[0];
    if (main)
      await run({
        type: "motion.drop",
        motionId: main.id,
        outcome: "withdrawn",
      });
    await chair.until((v) => v.motions.pending.length === 0);
    const browser = await launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      page.setDefaultTimeout(15_000);
      await page.addInitScript((t) => {
        localStorage.setItem("meeting.officerToken", t);
        localStorage.setItem("meeting.consoleMode", "motions");
      }, chairToken);
      await page.goto(`${base}/chair`);
      await page.getByText("Nothing is pending.").waitFor();
      await page.keyboard.press("m");
      await page.getByLabel("The motion, as moved").fill("Buy a banner");
      await page.keyboard.press("Control+Enter");
      await chair.until(
        (v) => v.motions.pending.at(-1)?.status === "awaiting_second",
      );
      await page.getByRole("button", { name: /Seconded/ }).waitFor();
      await page.keyboard.press("s");
      await chair.until((v) => v.motions.pending.at(-1)?.status === "pending");
      await page.getByRole("button", { name: /Adopted/ }).waitFor();
      await page.keyboard.press("a");
      await chair.until((v) => v.motions.recent[0]?.outcome === "adopted");
      await page.getByText("Nothing is pending.").waitFor();
      await page.keyboard.press("z");
      await chair.until((v) => v.motions.pending.length === 1);
      expect(chair.view!.motions.pending[0]!.text).toBe("Buy a banner");
    } finally {
      await browser.close();
    }
  });
});

describe("the host console", () => {
  test("pairing and the public address", async () => {
    for (const size of [
      [1280, 800],
      [390, 844],
    ] as const)
      await expectFits("host", "/host", size, {}, ".host-grid");
  });
});

describe("voting in the browser", () => {
  test("a member taps Yes, sees it recorded, and can change it", async () => {
    const current = chair.view!.vote;
    if (current?.status === "open")
      await run({ type: "vote.cancel", voteId: current.id });
    await run({ type: "vote.open", question: "Adopt the agenda" });
    const browser = await launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      page.setDefaultTimeout(15_000);
      await page.addInitScript(
        (t) => localStorage.setItem("meeting.memberToken", t),
        memberToken,
      );
      await page.goto(`${base}/join`);
      await page.getByRole("button", { name: "Yes", exact: true }).click();
      await page.getByText("Recorded: Yes").waitFor();
      await chair.until((v) => v.vote?.tally?.yes === 1);
      await page.getByRole("button", { name: "No", exact: true }).click();
      await page.getByText("Recorded: No").waitFor();
      await chair.until(
        (v) => v.vote?.tally?.no === 1 && v.vote.tally.yes === 0,
      );
    } finally {
      await browser.close();
    }
  });
});

describe("long lists on a phone", () => {
  test("the stack scrolls, and goes back to the top for a new speaker or when left alone", async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      page.setDefaultTimeout(15_000);
      await page.clock.install();
      await page.addInitScript(
        (t) => localStorage.setItem("meeting.memberToken", t),
        memberToken,
      );
      await page.goto(`${base}/join`);
      const list = page.getByRole("region", { name: "Speaking stack" });
      await list.waitFor();
      const scrollTop = () => list.evaluate((el) => el.scrollTop);
      const scrollDown = async () => {
        await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        await page.getByRole("button", { name: "↑ Top" }).waitFor();
        expect(await scrollTop()).toBeGreaterThan(100);
      };
      // Every row is reachable, none hidden.
      expect(await list.locator("li").count()).toBe(
        1 + chair.view!.floor!.queue.length,
      );

      // Count each landing bounce at the top.
      await list.evaluate((el) => {
        const w = window as unknown as { landed: number };
        w.landed = 0;
        new MutationObserver(() => {
          if (el.hasAttribute("data-landed")) w.landed++;
        }).observe(el, { attributeFilter: ["data-landed"] });
      });
      const landed = () =>
        page.evaluate(() => (window as unknown as { landed: number }).landed);

      // Often still gliding down when the new speaker arrives: the bounce
      // must wait for the trip home, not fire on the end of this scroll.
      await scrollDown();
      await run({ type: "floor.give" });
      await page.waitForFunction(
        () =>
          document.querySelector(".scroll-list")!.scrollTop === 0 &&
          !document.querySelector(".to-top"),
      );
      await page.waitForFunction(
        () => (window as unknown as { landed: number }).landed === 1,
      );
      // The bounce cleans up after itself.
      await page.waitForFunction(
        () => !document.querySelector(".scroll-list[data-landed]"),
      );

      await scrollDown();
      await page.clock.runFor(10_000);
      expect(await scrollTop()).toBeGreaterThan(100);
      await page.clock.runFor(12_000);
      await page.waitForFunction(
        () => document.querySelector(".scroll-list")!.scrollTop === 0,
      );
      await page.waitForFunction(
        () => (window as unknown as { landed: number }).landed === 2,
      );
      expect(await landed()).toBe(2);
    } finally {
      await browser.close();
    }
  });
});
