import { chmodSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import type { TunnelMode, TunnelStatus } from "@meeting/core";

/**
 * Runs cloudflared so the meeting has a public HTTPS address, and keeps it
 * running. It lives in the server rather than the desktop shell so the
 * dedicated box, which has no shell, gets exactly the same thing.
 *
 * Two modes:
 * - **quick**: a `trycloudflare.com` tunnel. No account, a new random address
 *   every start. Good for trying things out.
 * - **named**: a tunnel created in a Cloudflare account, run with its token,
 *   on a fixed hostname. The hostname's routing lives in the account (the
 *   dashboard or the ops repo), never here: this only runs the connector.
 *
 * cloudflared is downloaded from Cloudflare's GitHub releases and checked
 * against the SHA-256 digest GitHub publishes for the asset. Each version is
 * kept under its own file name, so updating never has to overwrite a binary
 * that's running.
 */

const RELEASES_API =
  "https://api.github.com/repos/cloudflare/cloudflared/releases/latest";
const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const CONNECTED =
  /Registered tunnel connection|Connection [0-9a-f-]+ registered/;
const LOG_LINES = 60;

export interface TunnelSettings {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

export interface TunnelOptions {
  /** Where managed cloudflared binaries are kept. */
  binDir: string;
  /** The local port cloudflared forwards to. */
  port: () => number;
  settings: TunnelSettings;
  /** Called whenever the status changes, so clients can be told. */
  onChange: () => void;
  /** Tests: a command to run instead of a cloudflared binary. */
  command?: string[];
  /** Tests: where to look up the latest release. */
  releasesApi?: string;
  /** Tests: skip the cloudflared on PATH. */
  ignorePath?: boolean;
}

interface Asset {
  name: string;
  browser_download_url: string;
  digest?: string | null;
}

/** The release asset for this machine. Windows on ARM runs the x64 build. */
export function assetName(
  platform = process.platform,
  arch = process.arch,
): string | null {
  const cpu =
    arch === "x64"
      ? "amd64"
      : arch === "arm64"
        ? "arm64"
        : arch === "arm"
          ? "arm"
          : null;
  if (!cpu) return null;
  if (platform === "win32") return "cloudflared-windows-amd64.exe";
  if (platform === "linux") return `cloudflared-linux-${cpu}`;
  if (platform === "darwin" && cpu !== "arm")
    return `cloudflared-darwin-${cpu}.tgz`;
  return null;
}

/** Hostnames only: no scheme, no path, no port. */
export function isHostname(s: string): boolean {
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(
    s,
  );
}

const exe = process.platform === "win32" ? ".exe" : "";

export class TunnelManager {
  private proc: Bun.Subprocess | null = null;
  private log: string[] = [];
  private state: TunnelStatus["state"] = "stopped";
  private url: string | null = null;
  private error: string | null = null;
  private binary: TunnelStatus["binary"] = null;
  private latest: string | null = null;
  private installing = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private stopping = false;

  constructor(private readonly o: TunnelOptions) {
    mkdirSync(o.binDir, { recursive: true });
  }

  get mode(): TunnelMode | "off" {
    const m = this.o.settings.get("tunnel.mode");
    return m === "quick" || m === "named" ? m : "off";
  }

  get hostname(): string | null {
    return this.o.settings.get("tunnel.hostname");
  }

  /** The public HTTPS base URL, once the tunnel is connected. */
  get publicUrl(): string | null {
    return this.state === "connected" ? this.url : null;
  }

  status(): TunnelStatus {
    return {
      binary: this.binary,
      latest: this.latest,
      installing: this.installing,
      mode: this.mode,
      state: this.state,
      url: this.url,
      hostname: this.hostname,
      hasToken: Boolean(this.o.settings.get("tunnel.token")),
      error: this.error,
      log: [...this.log],
    };
  }

  /** Finds cloudflared and starts the tunnel if it was on last time. */
  async init() {
    await this.detect();
    if (this.mode !== "off" && this.binary) this.spawn();
  }

  // ------------------------------------------------------------- binaries

  private managedBinaries(): string[] {
    return readdirSync(this.o.binDir)
      .filter((f) => /^cloudflared-\d[\w.]*(\.exe)?$/.test(f))
      .sort(compareVersionedNames)
      .map((f) => join(this.o.binDir, f));
  }

  private command(): string[] | null {
    if (this.o.command) return this.o.command;
    return this.binary ? [this.binary.path] : null;
  }

  /** Prefers the newest managed copy, then one already installed on the system. */
  async detect() {
    if (this.o.command) {
      this.binary = {
        path: this.o.command.join(" "),
        version: await this.version(this.o.command),
        managed: false,
      };
      return this.changed();
    }
    const managed = this.managedBinaries().at(-1);
    const system = this.o.ignorePath ? null : Bun.which("cloudflared");
    const path = managed ?? system;
    this.binary = path
      ? { path, version: await this.version([path]), managed: Boolean(managed) }
      : null;
    this.changed();
  }

  private async version(cmd: string[]): Promise<string | null> {
    try {
      const p = Bun.spawn([...cmd, "--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const out = await new Response(p.stdout).text();
      await p.exited;
      return out.match(/version (\S+)/)?.[1] ?? null;
    } catch {
      return null;
    }
  }

  async checkLatest(): Promise<string | null> {
    const release = await this.release();
    this.latest = release.tag;
    this.changed();
    return release.tag;
  }

  private async release(): Promise<{ tag: string; assets: Asset[] }> {
    const res = await fetch(this.o.releasesApi ?? RELEASES_API, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const data = (await res.json()) as { tag_name: string; assets: Asset[] };
    return { tag: data.tag_name, assets: data.assets };
  }

  /**
   * Downloads the latest cloudflared for this machine, verifies its digest,
   * and makes it the managed copy. Older managed copies are removed once
   * nothing is running them.
   */
  async install(): Promise<void> {
    if (this.installing) throw new Error("Already installing.");
    const name = assetName();
    if (!name)
      throw new Error(
        `No cloudflared build for ${process.platform}-${process.arch}.`,
      );
    this.installing = true;
    this.error = null;
    this.changed();
    const partial = join(this.o.binDir, `${name}.download`);
    try {
      const release = await this.release();
      this.latest = release.tag;
      const asset = release.assets.find((a) => a.name === name);
      if (!asset) throw new Error(`Release ${release.tag} has no ${name}.`);
      const expected = asset.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1];
      if (!expected)
        throw new Error(
          "GitHub didn't publish a SHA-256 digest for it; not installing an unverified binary.",
        );

      const res = await fetch(asset.browser_download_url, {
        signal: AbortSignal.timeout(5 * 60_000),
      });
      if (!res.ok || !res.body)
        throw new Error(`Download failed (${res.status}).`);
      const hasher = new Bun.CryptoHasher("sha256");
      const writer = Bun.file(partial).writer();
      for await (const chunk of res.body) {
        hasher.update(chunk);
        writer.write(chunk);
      }
      await writer.end();
      const actual = hasher.digest("hex");
      if (actual !== expected) {
        throw new Error(
          `Checksum mismatch: expected ${expected}, got ${actual}. Not installed.`,
        );
      }

      const target = join(this.o.binDir, `cloudflared-${release.tag}${exe}`);
      if (name.endsWith(".tgz")) {
        const dir = join(this.o.binDir, `extract-${release.tag}`);
        mkdirSync(dir, { recursive: true });
        const tar = Bun.spawn(["tar", "-xzf", partial, "-C", dir]);
        if ((await tar.exited) !== 0)
          throw new Error("Couldn't unpack the download.");
        await rename(join(dir, "cloudflared"), target);
        rmSync(dir, { recursive: true, force: true });
        rmSync(partial, { force: true });
      } else {
        await rename(partial, target);
      }
      if (process.platform !== "win32") chmodSync(target, 0o755);
      await this.detect();
      if (!this.proc) this.pruneOld();
    } catch (err) {
      this.error = (err as Error).message;
      throw err;
    } finally {
      rmSync(partial, { force: true });
      this.installing = false;
      this.changed();
    }
  }

  /** Removes managed copies other than the newest. */
  private pruneOld() {
    for (const path of this.managedBinaries().slice(0, -1)) {
      try {
        rmSync(path, { force: true });
      } catch {
        // Still in use (Windows locks running executables); next time.
      }
    }
  }

  // -------------------------------------------------------------- running

  configureNamed(token: string | null, hostname: string) {
    if (!isHostname(hostname)) throw new Error("That isn't a hostname.");
    this.o.settings.set("tunnel.hostname", hostname.toLowerCase());
    if (token !== null) this.o.settings.set("tunnel.token", token);
    if (this.mode === "named" && this.proc) this.restartNow();
    this.changed();
  }

  start(mode: TunnelMode) {
    if (!this.command()) throw new Error("Install cloudflared first.");
    if (mode === "named") {
      if (!this.o.settings.get("tunnel.token") || !this.hostname)
        throw new Error("Set the tunnel token and hostname first.");
    }
    this.o.settings.set("tunnel.mode", mode);
    this.failures = 0;
    this.restartNow();
  }

  stop() {
    this.o.settings.set("tunnel.mode", null);
    this.kill();
    this.state = "stopped";
    this.url = null;
    this.error = null;
    this.changed();
  }

  /** Stops the process without forgetting the mode: for server shutdown. */
  shutdown() {
    this.kill();
  }

  private restartNow() {
    this.kill();
    this.spawn();
  }

  private kill() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    if (this.proc) {
      this.stopping = true;
      this.proc.kill();
      this.proc = null;
    }
  }

  private spawn() {
    const cmd = this.command();
    const mode = this.mode;
    if (!cmd || mode === "off") return;
    const local = `http://127.0.0.1:${this.o.port()}`;
    const args =
      mode === "quick"
        ? ["tunnel", "--no-autoupdate", "--url", local]
        : ["tunnel", "--no-autoupdate", "run"];
    // The token goes in the environment, not argv, where any process list shows it.
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
    };
    if (mode === "named")
      env.TUNNEL_TOKEN = this.o.settings.get("tunnel.token") ?? "";

    this.stopping = false;
    this.state = "starting";
    this.url = mode === "named" ? `https://${this.hostname}` : null;
    this.error = null;
    this.line(`$ cloudflared ${args.join(" ")}`);
    const proc = Bun.spawn([...cmd, ...args], {
      env,
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    });
    this.proc = proc;
    this.changed();
    void this.read(proc, proc.stdout);
    void this.read(proc, proc.stderr);
    void proc.exited.then((code) => this.exited(proc, code));
  }

  private async read(proc: Bun.Subprocess, stream: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of stream) {
      buffered += decoder.decode(chunk, { stream: true });
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const l of lines) if (this.proc === proc) this.output(l);
    }
  }

  private output(text: string) {
    if (!text.trim()) return;
    this.line(text);
    const quick = this.mode === "quick" ? text.match(QUICK_URL) : null;
    if (quick) this.url = quick[0];
    if (CONNECTED.test(text) && this.url) {
      this.state = "connected";
      this.failures = 0;
      this.error = null;
    } else if (/\bERR\b/.test(text)) {
      this.error = text.replace(/^\S+\s+ERR\s+/, "");
    }
    this.changed();
  }

  private exited(proc: Bun.Subprocess, code: number) {
    if (this.proc !== proc) return;
    this.proc = null;
    if (this.stopping) return;
    this.line(`cloudflared exited (${code})`);
    this.state = "error";
    this.url = this.mode === "named" ? this.url : null;
    this.error ??= `cloudflared exited with code ${code}.`;
    this.failures++;
    if (this.mode !== "off") {
      const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.failures, 5));
      this.line(`Restarting in ${delay / 1000}s`);
      this.restartTimer = setTimeout(() => this.spawn(), delay);
    }
    this.changed();
  }

  private line(text: string) {
    this.log.push(text);
    if (this.log.length > LOG_LINES)
      this.log.splice(0, this.log.length - LOG_LINES);
  }

  private changed() {
    this.o.onChange();
  }
}

/** Orders `cloudflared-2026.10.3.exe` style names by version. */
function compareVersionedNames(a: string, b: string): number {
  const v = (s: string) =>
    (s.match(/cloudflared-([\d.]+)/)?.[1] ?? "0").split(".").map(Number);
  const [x, y] = [v(a), v(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
