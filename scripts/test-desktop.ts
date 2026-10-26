/**
 * Builds the desktop app (dev build) and runs its self-test: the real windows
 * on this computer's real screens, so it needs a desktop session. Windows will
 * flash up on each monitor for a few seconds.
 *
 *   bun run test:desktop
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DESKTOP = join(ROOT, "apps/desktop");

const sh = (cmd: string[], cwd: string) => {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) {
    console.error(`Failed: ${cmd.join(" ")}`);
    process.exit(r.exitCode ?? 1);
  }
};

sh(["bun", "run", "build"], ROOT);
sh(["bun", "x", "electrobun", "build", "--env=dev"], DESKTOP);

// build/dev-<os>-<arch>/<App>-dev[.app]/…/launcher[.exe]
const buildDir = join(DESKTOP, "build");
const out = readdirSync(buildDir).find((d) => d.startsWith("dev-"));
const app = out && readdirSync(join(buildDir, out))[0];
if (!out || !app) throw new Error(`No dev build in ${buildDir}`);
const launcher = [
  join(buildDir, out, app, "bin", "launcher.exe"),
  join(buildDir, out, app, "bin", "launcher"),
  join(buildDir, out, app, "Contents", "MacOS", "launcher"),
].find(existsSync);
if (!launcher) throw new Error(`No launcher in ${join(buildDir, out, app)}`);

console.log(`\nRunning ${launcher}`);
const proc = Bun.spawn([launcher], {
  env: { ...process.env, MEETING_SELF_TEST: "1" },
  stdout: "pipe",
  stderr: "inherit",
});
const timer = setTimeout(() => {
  console.error("Self-test timed out after 120 s.");
  proc.kill();
}, 120_000);

let output = "";
const decoder = new TextDecoder();
for await (const chunk of proc.stdout) {
  const text = decoder.decode(chunk);
  output += text;
  process.stdout.write(text);
}
const code = await proc.exited;
clearTimeout(timer);

const passed = output.includes("SELF-TEST PASSED");
if (!passed || code !== 0) {
  console.error(`\nDesktop self-test failed (exit code ${code}).`);
  process.exit(1);
}
console.log("\nDesktop self-test passed.");
