/**
 * Every build this machine can make, collected in `release/<version>/`:
 *
 * - the headless server binary for every platform (Bun cross-compiles);
 * - the desktop app's installer for this OS (Electrobun only builds natively);
 * - on Windows with WSL, the Linux x64 desktop installer too, built in a clone
 *   inside WSL so its toolchain doesn't collide with this checkout's;
 * - `SHA256SUMS` for all of it.
 *
 * A macOS or ARM desktop build needs a machine of that kind.
 *
 *   bun run release            # everything
 *   bun run release --no-wsl   # skip the Linux desktop build
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import desktopConfig from "../apps/desktop/electrobun.config.ts";

const ROOT = resolve(import.meta.dir, "..");
const ARTIFACTS = join(ROOT, "apps/desktop/artifacts");
const { values } = parseArgs({
  options: { "no-wsl": { type: "boolean", default: false } },
});

const run = (cmd: string[], cwd = ROOT) => {
  console.log(`\n$ ${cmd.join(" ")}`);
  const r = Bun.spawnSync(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) {
    console.error(`Failed: ${cmd.join(" ")}`);
    process.exit(r.exitCode ?? 1);
  }
};
const out = (cmd: string[]) =>
  Bun.spawnSync(cmd, { cwd: ROOT }).stdout.toString().trim();

if (out(["git", "status", "--porcelain"])) {
  console.error("Commit first: a release is built from a clean tree.");
  process.exit(2);
}
const commit = out(["git", "rev-parse", "--short", "HEAD"]);
const version = `${desktopConfig.app.version}-${commit}`;
const dest = join(ROOT, "release", version);
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });

// Headless server binaries.
run(["bun", "scripts/build-binary.ts", "--all"]);
for (const f of readdirSync(join(ROOT, "dist")))
  if (f.startsWith("meeting-server-") && !f.endsWith(".map"))
    copyFileSync(join(ROOT, "dist", f), join(dest, f));

// The desktop installer for this OS.
rmSync(ARTIFACTS, { recursive: true, force: true });
run(["bun", "run", "build:desktop"]);
collectDesktop(ARTIFACTS);

// The Linux desktop installer, from WSL.
if (process.platform === "win32" && !values["no-wsl"]) {
  if (Bun.spawnSync(["wsl.exe", "-e", "true"]).exitCode !== 0) {
    console.warn("No WSL: skipping the Linux desktop build.");
  } else {
    const wslRoot = out(["wsl.exe", "-e", "wslpath", "-a", ROOT]);
    const script = [
      "set -e",
      'export PATH="$HOME/.bun/bin:$PATH"',
      "command -v bun >/dev/null || { echo 'Install Bun in WSL first: curl -fsSL https://bun.sh/install | bash'; exit 1; }",
      "dir=$HOME/build/meeting-tool",
      `[ -d "$dir/.git" ] || git clone -q "${wslRoot}" "$dir"`,
      'cd "$dir"',
      `git fetch -q "${wslRoot}" HEAD && git checkout -q --detach FETCH_HEAD`,
      "bun install --frozen-lockfile",
      "rm -rf apps/desktop/artifacts",
      "bun run build:desktop",
      `out="${wslRoot}/apps/desktop/artifacts-linux"`,
      'rm -rf "$out" && cp -r apps/desktop/artifacts "$out"',
    ].join("\n");
    run(["wsl.exe", "-e", "bash", "-lc", script]);
    collectDesktop(join(ROOT, "apps/desktop/artifacts-linux"));
    rmSync(join(ROOT, "apps/desktop/artifacts-linux"), {
      recursive: true,
      force: true,
    });
  }
}

// Checksums, for checking a copy that came over a chat or a USB stick.
const sums: string[] = [];
for (const f of readdirSync(dest).sort()) {
  const path = join(dest, f);
  if (!(await Bun.file(path).exists())) continue; // a folder
  const hash = new Bun.CryptoHasher("sha256");
  hash.update(await Bun.file(path).arrayBuffer());
  sums.push(`${hash.digest("hex")}  ${f}`);
}
writeFileSync(join(dest, "SHA256SUMS"), sums.join("\n") + "\n");

console.log(`\nRelease ${version} in ${dest}:`);
for (const f of readdirSync(dest).sort()) console.log(`  ${f}`);

/**
 * Copies a desktop build's installer into the release, renamed with the
 * version. A Windows installer is also unpacked next to it, because its
 * `Setup.exe` only runs beside its `.installer` folder.
 */
function collectDesktop(from: string) {
  for (const f of readdirSync(from)) {
    // macOS: <os>-<arch>-SVDSAMeeting.dmg; the others end in -Setup.
    const m = f.match(/^(\w+-\w+)-SVDSAMeeting(?:-Setup(\.zip|\.tar\.gz)|(\.dmg))$/);
    if (!m) continue;
    const [, platform, setupExt, dmgExt] = m;
    const ext = (setupExt ?? dmgExt)!;
    const name = `SVDSAMeeting-Setup-${version}-${platform}`;
    copyFileSync(join(from, f), join(dest, `${name}${ext}`));
    if (ext === ".zip") {
      const dir = join(dest, name);
      mkdirSync(dir);
      const unzip =
        process.platform === "win32"
          ? [
              "powershell.exe",
              "-NoProfile",
              "-Command",
              `Expand-Archive -LiteralPath '${join(from, f)}' -DestinationPath '${dir}'`,
            ]
          : ["unzip", "-q", join(from, f), "-d", dir];
      run(unzip);
      if (!existsSync(join(dir, `${desktopConfig.app.name}-Setup.exe`)))
        throw new Error(`No Setup.exe in ${basename(dir)}`);
    }
  }
}
