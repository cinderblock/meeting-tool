/**
 * End-to-end smoke test of the Cloudflare host, against the real Worker,
 * Durable Object and D1 running locally in workerd, with its own throwaway
 * state. Starts its own dev server (port 7793 must be free) and a headless
 * browser whose virtual authenticator makes the passkeys: the operator's
 * registration link, an officer invite, an invite accepted by an existing
 * account, a device link, signing out and in. Then runs a meeting over
 * WebSockets: officers by account, members joining by name and by check-in
 * link, a counted vote with hand counts, a recount and a correction after
 * close, a secret vote, a reconnect, the record export, and removing an
 * officer and a member.
 *
 * Needs Chrome, Edge or Chromium.
 *
 *   bun run smoke            (in apps/cloud)
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { packDeck } from "@meeting/slideshow/bundle";
import { DECK_FORMAT } from "@meeting/slideshow/format";
import type {
  CheckinLinkResponse,
  AccountInfo,
  IssuedLink,
  AccountMeetings,
  OfficerList,
  Command,
  JoinResponse,
  MeetingExport,
  MeetingView,
  PairResponse,
  ServerMessage,
  VoteView,
} from "@meeting/core";

const BASE = "http://localhost:7793";
const ORIGIN = new URL(BASE).origin;

function check(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`  ok  ${what}`);
}

// ── Dev server ────────────────────────────────────────────────────────────

const inUse = await fetch(BASE).then(
  () => true,
  () => false,
);
if (inUse) {
  throw new Error(
    `${BASE} is already answering. Stop that server first; this test starts its own.`,
  );
}

// Its own D1, Durable Objects and R2, so it neither needs nor touches `bun run dev`'s.
const STATE = mkdtempSync(join(tmpdir(), "meeting-cloud-smoke-"));
const server = spawn(
  `cd ../.. && bun run build && cd apps/cloud && bunx wrangler d1 migrations apply meeting-cloud --local --persist-to "${STATE}" && bunx wrangler dev --persist-to "${STATE}"`,
  { cwd: new URL("..", import.meta.url), shell: true },
);
let output = "";
const waiters: { re: RegExp; resolve: (m: RegExpMatchArray) => void }[] = [];
const onData = (chunk: Buffer) => {
  output += chunk.toString().replace(/\x1b\[[0-9;]*m/g, "");
  for (const w of [...waiters]) {
    const m = output.match(w.re);
    if (m) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(m);
    }
  }
};
server.stdout.on("data", onData);
server.stderr.on("data", onData);

function waitFor(re: RegExp, ms = 120_000): Promise<RegExpMatchArray> {
  const m = output.match(re);
  if (m) return Promise.resolve(m);
  return new Promise((resolve, reject) => {
    waiters.push({ re, resolve });
    setTimeout(
      () =>
        reject(
          new Error(`Timed out waiting for ${re}. Server output:\n${output}`),
        ),
      ms,
    );
  });
}

/** Synchronous, so the whole dev-server tree is gone before this process exits. */
function stopServer() {
  if (process.platform === "win32" && server.pid)
    spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"]);
  else server.kill();
}

// ── HTTP ──────────────────────────────────────────────────────────────────

async function call<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    token?: string;
    origin?: string | null;
  } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.origin !== null) headers.origin = options.origin ?? ORIGIN;
  const res = await fetch(`${BASE}${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return {
    status: res.status,
    data: (await res.json().catch(() => null)) as T,
  };
}

// ── Accounts, in a headless browser ───────────────────────────────────────

let browser: Browser | null = null;

async function launchBrowser(): Promise<Browser> {
  for (const channel of ["chrome", "msedge", "chromium"]) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {}
  }
  throw new Error("No Chrome, Edge or Chromium found");
}

/** A browser's session, as a Cookie header for plain HTTP calls. */
async function cookieOf(context: BrowserContext) {
  return (await context.cookies(BASE))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

/** A registration link from the operator's command, against this test's state. */
function operatorInvite(name: string): string {
  const run = spawnSync(
    "bun",
    ["scripts/invite.ts", "--name", name, "--persist-to", STATE],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  const url = run.stdout.match(/https?:\/\/\S+\/register#\S+/)?.[0];
  if (run.status !== 0 || !url)
    throw new Error(`bun run invite failed:\n${run.stdout}\n${run.stderr}`);
  return url;
}

/**
 * Opens a registration link in a fresh browser with its own virtual
 * authenticator, makes the passkey, and returns that session's cookie.
 * `name` is typed for a new account; null for a device link.
 */
async function register(url: string, name: string | null) {
  const context = await browser!.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(url);
  if (name !== null) await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Create a passkey" }).click();
  // Signed in and sent on, or an error on the page: whichever comes first.
  const shown = page.locator(".error, .banner");
  await Promise.race([
    page.waitForURL(/\/meetings$/),
    shown
      .first()
      .waitFor()
      .then(async () => {
        throw new Error(
          `Registering ${name}: ${await shown.first().textContent()} ${errors.join(" | ")}`,
        );
      }),
  ]);
  const cookie = await cookieOf(context);
  const me = await call<AccountInfo>("/api/accounts/me", { cookie });
  if (!me.data) throw new Error(`No session after registering ${name}`);
  return {
    page,
    cookie,
    userId: me.data.id,
    token: new URL(url).hash.slice(1),
  };
}

// ── Meeting client ────────────────────────────────────────────────────────

type Result = { ok: boolean; error?: string };

class Client {
  view: MeetingView | null = null;
  revoked: string | null = null;
  tokenRejected = false;
  private ws!: WebSocket;
  private n = 0;
  private results = new Map<number, (r: Result) => void>();
  private viewWaiters: (() => void)[] = [];

  constructor(
    readonly name: string,
    private readonly meetingId: string,
    private readonly token: string | null,
  ) {}

  connect(): Promise<void> {
    this.view = null;
    const url = `${BASE.replace("http", "ws")}/m/${this.meetingId}/ws`;
    // Bun's WebSocket takes headers, which a browser's doesn't; a browser sends Origin itself.
    this.ws = new WebSocket(url, { headers: { origin: ORIGIN } } as never);
    this.ws.onopen = () =>
      this.ws.send(JSON.stringify({ t: "hello", token: this.token }));
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as ServerMessage;
      if (msg.t === "welcome") this.tokenRejected = msg.tokenRejected;
      if (msg.t === "view") {
        this.view = msg.view;
        for (const w of this.viewWaiters.splice(0)) w();
      }
      if (msg.t === "result") {
        this.results.get(msg.id)?.(msg);
        this.results.delete(msg.id);
      }
      if (msg.t === "revoked") this.revoked = msg.reason;
    };
    return new Promise((resolve, reject) => {
      this.ws.onerror = () => reject(new Error(`${this.name}: socket failed`));
      this.viewWaiters.push(resolve);
    });
  }

  close() {
    this.ws.close();
  }

  /** The current vote. A method, so TypeScript doesn't carry narrowing across updates. */
  vote(): VoteView {
    const v = this.view?.vote;
    if (!v) throw new Error(`${this.name}: no vote`);
    return v;
  }

  run(command: Command): Promise<Result> {
    const id = ++this.n;
    return new Promise((resolve) => {
      this.results.set(id, resolve);
      this.ws.send(JSON.stringify({ t: "cmd", id, command }));
    });
  }

  async ok(command: Command) {
    const r = await this.run(command);
    if (!r.ok) throw new Error(`${this.name} ${command.type}: ${r.error}`);
    await new Promise((r) => setTimeout(r, 60)); // let the broadcast land
  }

  /** Waits until a view satisfies `predicate`. */
  async until(what: string, predicate: (v: MeetingView) => boolean) {
    for (let i = 0; i < 50 && !(this.view && predicate(this.view)); i++) {
      await Promise.race([
        new Promise<void>((r) => this.viewWaiters.push(r)),
        new Promise((r) => setTimeout(r, 100)),
      ]);
    }
    check(this.view && predicate(this.view), `${this.name}: ${what}`);
  }
}

// ── The meeting ───────────────────────────────────────────────────────────

try {
  await waitFor(/Ready on http:\/\/localhost:7793/);
  console.log("Dev server up.");
  browser = await launchBrowser();

  // Accounts: the operator's command makes the first chair's link; the chair
  // invites the rest. Every account is a passkey in a virtual authenticator.
  const chairPerson = await register(
    operatorInvite("Chair Person"),
    "Chair Person",
  );
  check(
    (
      await call<AccountInfo>("/api/accounts/me", {
        cookie: chairPerson.cookie,
      })
    ).data?.name === "Chair Person",
    "the operator's link makes an account on a passkey",
  );
  check(
    (
      await call("/api/accounts/links/info", {
        body: { token: chairPerson.token },
      })
    ).status === 404,
    "a registration link works once",
  );
  const dee = await register(operatorInvite("Dee"), "Dee");

  // Signing out and back in with the passkey.
  await chairPerson.page.getByRole("button", { name: "Sign out" }).click();
  await chairPerson.page
    .getByRole("button", { name: "Sign in with a passkey" })
    .click();
  await chairPerson.page.getByRole("heading", { name: "Meetings" }).waitFor();
  const chairCookie = await cookieOf(chairPerson.page.context());
  check(
    chairCookie !== chairPerson.cookie &&
      (await call<AccountInfo>("/api/accounts/me", { cookie: chairCookie }))
        .data?.id === chairPerson.userId,
    "signs out, and back in with the passkey",
  );

  // Meetings and officers.
  check(
    (
      await call("/api/accounts/meetings", {
        body: { title: "Smoke" },
        cookie: chairCookie,
        origin: null,
      })
    ).status === 403,
    "a state-changing call without our Origin is refused",
  );
  const created = await call<{ id: string }>("/api/accounts/meetings", {
    body: { title: "General meeting (smoke test)" },
    cookie: chairCookie,
  });
  check(created.status === 201, "the chair creates a meeting");
  const id = created.data.id;
  const listed = await call<AccountMeetings>("/api/accounts/meetings", {
    cookie: chairCookie,
  });
  check(
    listed.data.meetings.some(
      (m) => m.id === id && m.role === "chair" && m.base === `/m/${id}`,
    ),
    "it's listed as theirs, as chair",
  );
  check(
    (
      await call<AccountMeetings>("/api/accounts/meetings", {
        cookie: dee.cookie,
      })
    ).data.meetings.length === 0,
    "another account runs no meetings",
  );
  check(
    (await call(`/m/nope/ws`)).status === 404,
    "an unknown meeting is 404 before any Durable Object",
  );
  const page = await fetch(`${BASE}/m/${id}/chair`);
  check(
    page.status === 200 && (await page.text()).includes('<div id="root">'),
    "a meeting page serves the web app",
  );

  const chairPair = await call<PairResponse>(`/m/${id}/api/pair`, {
    body: {},
    cookie: chairCookie,
  });
  check(
    chairPair.status === 200 && chairPair.data.role === "chair",
    "the chair's account opens the console",
  );
  check(
    (await call(`/m/${id}/api/pair`, { body: {}, cookie: dee.cookie }))
      .status === 403,
    "an account that isn't an officer can't",
  );
  check(
    (await call(`/m/${id}/api/pair`, { body: {} })).status === 401,
    "nor can nobody",
  );

  const invite = await call<IssuedLink>(
    `/api/accounts/meetings/${id}/invites`,
    {
      body: { name: "Fran", role: "facilitator" },
      cookie: chairCookie,
    },
  );
  check(invite.status === 200, "the chair makes an officer invite");
  const officers = await call<OfficerList>(
    `/api/accounts/meetings/${id}/officers`,
    { cookie: chairCookie },
  );
  check(
    officers.data.invites.some((i) => i.name === "Fran"),
    "the open invite is listed",
  );
  const fran = await register(invite.data.url, "Fran");
  const facPair = await call<PairResponse>(`/m/${id}/api/pair`, {
    body: {},
    cookie: fran.cookie,
  });
  check(
    facPair.data.role === "facilitator",
    "the invited officer opens the console as facilitator",
  );
  const franId = (
    await call<AccountInfo>("/api/accounts/me", { cookie: fran.cookie })
  ).data!.id;

  // An invite accepted by an account that already exists, with no new passkey.
  const deeInvite = await call<IssuedLink>(
    `/api/accounts/meetings/${id}/invites`,
    {
      body: { role: "facilitator" },
      cookie: chairCookie,
    },
  );
  await dee.page.goto(deeInvite.data.url);
  await dee.page.getByRole("button", { name: "Accept as Dee" }).click();
  await dee.page.waitForURL(/\/meetings$/);
  check(
    (await call(`/m/${id}/api/pair`, { body: {}, cookie: dee.cookie }))
      .status === 200,
    "a signed-in account accepts an invite",
  );
  await call(`/api/accounts/meetings/${id}/officers`, {
    method: "DELETE",
    body: { userId: dee.userId },
    cookie: chairCookie,
  });

  // A new device: the chair's link makes a passkey there for the same account.
  const deviceLink = await call<IssuedLink>("/api/accounts/me/device-link", {
    body: {},
    cookie: chairCookie,
  });
  const chairPhone = await register(deviceLink.data.url, null);
  check(
    chairPhone.userId === chairPerson.userId,
    "a device link adds a passkey to the same account",
  );

  // Members: by name while the meeting is open, or with a check-in link.
  const join = (name: string) =>
    call<JoinResponse>(`/m/${id}/api/join`, {
      body: { name, location: "room" },
    });
  const ana = (await join("Ana")).data;
  const ben = (await join("Ben")).data;
  const caiLink = await call<CheckinLinkResponse>(
    `/m/${id}/api/checkin-links`,
    {
      body: { name: "Cai", location: "room" },
      token: chairPair.data.token,
    },
  );
  check(
    caiLink.status === 200 && caiLink.data.url.includes("#checkin="),
    "the check-in desk adds Cai and gets their link",
  );
  const caiCode = new URLSearchParams(
    new URL(caiLink.data.url).hash.slice(1),
  ).get("checkin")!;
  const caiJoined = await call<JoinResponse>(`/m/${id}/api/checkin`, {
    body: { code: caiCode },
  });
  check(
    caiJoined.status === 200 &&
      caiJoined.data.participantId === caiLink.data.participantId,
    "Cai's phone opens the link and is Cai",
  );
  check(
    (await call(`/m/${id}/api/checkin`, { body: { code: caiCode } })).status ===
      403,
    "a check-in link works once",
  );
  const cai = caiJoined.data;
  check(
    (
      await call(`/m/${id}/api/checkin-links`, {
        body: { name: "X", location: "room" },
        token: ana.token,
      })
    ).status === 403,
    "members can't issue check-in links",
  );

  const chair = new Client("chair", id, chairPair.data.token);
  const fac = new Client("facilitator", id, facPair.data.token);
  const anaC = new Client("Ana", id, ana.token);
  const benC = new Client("Ben", id, ben.token);
  const caiC = new Client("Cai", id, cai.token);
  const display = new Client("display", id, null);
  for (const c of [chair, fac, anaC, benC, caiC, display]) await c.connect();
  check(
    chair.view?.viewer.kind === "officer",
    "the chair's socket is an officer",
  );
  check(anaC.view?.viewer.kind === "member", "Ana's socket is a member");
  check(
    display.view?.viewer.kind === "display",
    "no token is a read-only display",
  );

  await chair.ok({ type: "meeting.configure", config: { joining: "links" } });
  check(
    (await join("Eve")).status === 403,
    "a links-only meeting refuses the open join page",
  );

  // Credentials and check-in method.
  for (const p of [ana, ben, cai])
    await chair.ok({
      type: "participant.credential",
      id: p.participantId,
      voting: true,
    });
  await fac.ok({
    type: "participant.set_voting",
    id: cai.participantId,
    method: "hand",
    room: "Main room",
  });
  await chair.ok({ type: "meeting.start" });

  // A counted vote with a hand count, a recount and a correction.
  await chair.ok({
    type: "vote.open",
    question: "Adopt the agenda",
    threshold: "majority",
  });
  await anaC.until("sees the open vote", (v) => v.vote?.status === "open");
  const voteId = anaC.vote().id;
  await anaC.ok({ type: "vote.cast", voteId, choice: "yes" });
  await benC.ok({ type: "vote.cast", voteId, choice: "no" });
  const caiTry = await caiC.run({ type: "vote.cast", voteId, choice: "yes" });
  check(
    !caiTry.ok && /by hand/.test(caiTry.error ?? ""),
    "a hand voter can't also vote in the app",
  );
  const hand = (
    tally: { yes: number; no: number; abstain: number },
    supersedes: string | null,
    note = "",
  ): Command => ({
    type: "vote.hand_enter",
    voteId,
    room: "Main room",
    kind: "tally",
    tally,
    supersedes,
    note,
  });
  check(
    !(await fac.run(hand({ yes: 2, no: 0, abstain: 0 }, null))).ok,
    "a hand count over the room's hand voters is refused",
  );
  await fac.ok(hand({ yes: 0, no: 1, abstain: 0 }, null));
  const first = fac.vote().handCounts![0]!.id;
  check(
    !(await fac.run(hand({ yes: 1, no: 0, abstain: 0 }, first))).ok,
    "a recount needs a reason",
  );
  await fac.ok(
    hand({ yes: 1, no: 0, abstain: 0 }, first, "Misheard the first count"),
  );
  await display.until(
    "sees ballots in, not the tally",
    (v) => v.vote?.cast === 2 && v.vote.tally === null,
  );
  await chair.ok({ type: "vote.close", voteId });
  await display.until(
    "sees the result: 2 yes, 1 no, passed",
    (v) =>
      v.vote?.result?.total.yes === 2 &&
      v.vote.result.total.no === 1 &&
      v.vote.result.passed,
  );
  const fix = hand(
    { yes: 0, no: 1, abstain: 0 },
    chair.vote().handCounts!.at(-1)!.id,
    "Teller's sheet says no",
  );
  check(!(await fac.run(fix)).ok, "after close, a facilitator can't correct");
  await chair.ok(fix);
  await display.until(
    "sees the corrected result, failed, with the original on record",
    (v) =>
      v.vote?.result?.passed === false &&
      v.vote.revisions.length === 1 &&
      v.vote.announced?.passed === true,
  );

  // A secret vote.
  await chair.ok({ type: "display.set", changes: { voteId: null } });
  await chair.ok({
    type: "vote.open",
    question: "Elect the delegate",
    mode: "secret",
  });
  await anaC.until(
    "sees the secret vote",
    (v) => v.vote?.mode === "secret" && v.vote.status === "open",
  );
  const secretId = anaC.vote().id;
  await anaC.ok({ type: "vote.cast", voteId: secretId, choice: "yes" });
  check(
    !(await anaC.run({ type: "vote.cast", voteId: secretId, choice: "no" })).ok,
    "a secret ballot can't be changed",
  );
  await chair.until(
    "sees one cast, no running tally",
    (v) => v.vote?.cast === 1 && v.vote.tally === null,
  );
  anaC.close();
  await anaC.connect();
  check(
    anaC.view?.me?.voted === true && anaC.view.me.ballot === null,
    "after reconnecting, Ana sees she voted, not how",
  );
  await chair.ok({ type: "vote.close", voteId: secretId });
  await display.until(
    "sees the secret result",
    (v) => v.vote?.result?.app.yes === 1,
  );

  // The record.
  const record = await call<MeetingExport>(`/m/${id}/api/meetings/active/log`, {
    token: chairPair.data.token,
  });
  check(
    record.status === 200 && record.data.secretBallots.length === 1,
    "the chair downloads the record, secret choice apart",
  );
  const secretCast = record.data.events.find(
    (e) => e.type === "vote.secret_cast",
  );
  check(
    secretCast && !("choice" in secretCast),
    "the log says Ana voted, not how",
  );
  check(
    (
      await call(`/m/${id}/api/meetings/active/log`, {
        token: facPair.data.token,
      })
    ).status === 403,
    "a facilitator can't download it",
  );

  // Slide decks: uploaded as a bundle, files in R2, notes for officers only.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>';
  const bundle = packDeck(
    { title: "Smoke deck", fileName: "smoke.pptx", itemId: null },
    {
      format: DECK_FORMAT,
      compiler: "smoke",
      width: 9144000,
      height: 5143500,
      slides: [1, 2].map((n) => ({
        id: `slide${n}`,
        name: `Slide ${n}`,
        hidden: false,
        notes: n === 1 ? "A private note" : "",
        master: "m1",
        showMasterShapes: true,
        background: { color: "#FFFFFF" },
        layers: [{ kind: "static" as const, file: `layers/s${n}.svg` }],
        steps: n,
        triggers: [],
      })),
      masters: { m1: { layers: [] } },
      fonts: [],
      warnings: [],
    },
    new Map([
      ["layers/s1.svg", svg],
      ["layers/s2.svg", svg],
    ]),
    { name: "smoke.pptx", bytes: new Uint8Array([1, 2, 3]) },
  );
  const upload = await fetch(`${BASE}/m/${id}/api/decks`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/zip",
      authorization: `Bearer ${chairPair.data.token}`,
    },
    body: bundle as Uint8Array<ArrayBuffer>,
  });
  const { deckId } = (await upload.json()) as { deckId: string };
  check(upload.status === 200 && deckId, "an officer uploads a deck");
  await display.until("sees the deck", (v) => v.decks.length === 1);
  const deckJson = await fetch(`${BASE}/m/${id}/api/decks/${deckId}/deck.json`);
  const publicDeck = (await deckJson.json()) as { slides: { notes: string }[] };
  check(
    deckJson.status === 200 && publicDeck.slides[0]!.notes === "",
    "anyone gets deck.json, without notes",
  );
  check(
    (
      await fetch(`${BASE}/m/${id}/api/decks/${deckId}/layers/s1.svg`)
    ).headers.get("content-type") === "image/svg+xml",
    "anyone gets its layers, from R2",
  );
  check(
    (await fetch(`${BASE}/m/${id}/api/decks/${deckId}/notes`)).status === 403,
    "notes need an officer or the presenter",
  );
  const notes = await fetch(`${BASE}/m/${id}/api/decks/${deckId}/notes`, {
    headers: { authorization: `Bearer ${chairPair.data.token}` },
  });
  check(
    ((await notes.json()) as string[])[0] === "A private note",
    "the chair reads the notes",
  );
  check(
    (await fetch(`${BASE}/m/${id}/api/decks/${deckId}/source/smoke.pptx`))
      .status === 404,
    "the original file isn't served",
  );
  await chair.ok({ type: "presentation.start", deckId });
  await chair.ok({ type: "presentation.step", direction: "next" });
  await display.until(
    "follows the presentation",
    (v) => v.display.presentation?.step === 1,
  );
  await chair.ok({ type: "deck.remove", deckId });
  await display.until(
    "sees the deck go",
    (v) => v.decks.length === 0 && v.display.presentation === null,
  );
  await new Promise((r) => setTimeout(r, 500));
  check(
    (await fetch(`${BASE}/m/${id}/api/decks/${deckId}/deck.json`)).status ===
      404,
    "a removed deck's files are gone",
  );

  // Removing people.
  await call(`/api/accounts/meetings/${id}/officers`, {
    method: "DELETE",
    body: { userId: franId },
    cookie: chairCookie,
  });
  await fac.until(
    "is told they're no longer an officer",
    (v) => fac.revoked !== null && v.viewer.kind === "display",
  );
  fac.close();
  await fac.connect();
  check(fac.tokenRejected, "the old officer token no longer works");
  await chair.ok({ type: "participant.remove", id: ben.participantId });
  await benC.until("is told they were removed", () => benC.revoked !== null);
  benC.close();
  await benC.connect();
  check(benC.tokenRejected, "a removed member's token no longer works");

  // Practice: reset to run again, then make it the real meeting.
  check(
    chair.view?.meeting.practiceRun === 1,
    "a new meeting is practice run 1",
  );
  const deeLink = await call<CheckinLinkResponse>(
    `/m/${id}/api/checkin-links`,
    { body: { name: "Dee", location: "room" }, token: chairPair.data.token },
  );
  const deeCode = new URLSearchParams(
    new URL(deeLink.data.url).hash.slice(1),
  ).get("checkin")!;
  const agendaBefore = chair.view!.agenda.map((i) => i.id);
  await chair.ok({ type: "meeting.restart", real: false });
  await chair.until(
    "starts practice run 2 with the same agenda and nobody in it",
    (v) =>
      v.meeting.practiceRun === 2 &&
      v.meeting.phase === "not_started" &&
      v.officer!.participants.length === 0 &&
      JSON.stringify(v.agenda.map((i) => i.id)) ===
        JSON.stringify(agendaBefore),
  );
  await anaC.until("is told the practice run was reset", () =>
    Boolean(anaC.revoked?.includes("reset the practice run")),
  );
  anaC.close();
  await anaC.connect();
  check(
    anaC.tokenRejected,
    "a member's token from the last run no longer works",
  );
  check(
    (await call(`/m/${id}/api/checkin`, { body: { code: deeCode } })).status ===
      403,
    "a check-in link from the last run no longer works",
  );
  await chair.ok({ type: "meeting.restart", real: true });
  await display.until(
    "shows the real meeting",
    (v) => v.meeting.practiceRun === null,
  );
  const realRecord = await fetch(`${BASE}/m/${id}/api/meetings/active/log`, {
    headers: { authorization: `Bearer ${chairPair.data.token}` },
  });
  const recordTypes = ((await realRecord.json()) as MeetingExport).events.map(
    (e) => e.type,
  );
  check(
    JSON.stringify(recordTypes) ===
      JSON.stringify(["meeting.created", "meeting.restarted"]),
    "the real meeting's record holds only the real meeting",
  );

  for (const c of [chair, fac, anaC, benC, caiC, display]) c.close();
  console.log("\nAll checks passed.");
} catch (err) {
  console.error(err);
  await new Promise((r) => setTimeout(r, 1500)); // its logs trail the responses
  console.error(`
The dev server's last output:
${output.slice(-4000)}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopServer();
  // workerd lets go of its files a moment after it's killed. (Bun's rmSync
  // doesn't retry by itself.)
  for (let attempt = 1; ; attempt++) {
    try {
      rmSync(STATE, { recursive: true, force: true });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 40)
        throw err;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}
