// Vite plugin: builds `virtual:collabora-slideshow` from the vendored Collabora Online
// slideshow sources (vendor/collabora), the way Collabora ships them: script-mode
// TypeScript, each file transpiled on its own with TypeScript and concatenated in its Makefile.am order
// (vendor/collabora/ORDER). Nothing generated is committed.
//
// The one change to the sources is textual: `window.app` and `window.L` become `app` and
// `L`, which the module takes from its host (see src/host.ts) instead of the page's
// globals. The joined code runs inside a factory, so every display gets its own engine.
//
// Loaded by Vite under Node, so this file sticks to erasable TypeScript.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "vite";

const VIRTUAL = "virtual:collabora-slideshow";
const RESOLVED = "\0" + VIRTUAL;
const vendorDir = fileURLToPath(
  new URL("./vendor/collabora/", import.meta.url),
);

function glMatrixEntry(): string {
  return fileURLToPath(import.meta.resolve("gl-matrix"))
    .split("\\")
    .join("/");
}

export async function engineSource(): Promise<string> {
  const order = (await readFile(join(vendorDir, "ORDER"), "utf8"))
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith("#"));
  const parts: string[] = [];
  const names = new Set<string>();
  for (const rel of order) {
    const file = join(vendorDir, rel);
    const source = await readFile(file, "utf8");
    // TypeScript itself, with Collabora's options (browser/tsconfig.json): script mode,
    // and useDefineForClassFields off so fields declared without an initializer don't
    // shadow what a base constructor already set.
    const result = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.None,
        useDefineForClassFields: false,
        allowJs: true,
        removeComments: true,
      },
    });
    const code = result.outputText.replace(/\bwindow\.(app|L)\b/g, "$1");
    for (const m of code.matchAll(
      /^(?:class|function\*?|var|let|const)\s+([A-Za-z_$][\w$]*)/gm,
    ))
      names.add(m[1]!);
    parts.push(`// ---- ${rel}\n${code}`);
  }
  names.delete("SlideShow");

  const shaderDir = join(vendorDir, "slideshow", "shaders");
  const shaders: Record<string, string> = {};
  for (const f of (await readdir(shaderDir)).sort())
    shaders[f] = (await readFile(join(shaderDir, f), "utf8")).replace(
      /\r/g,
      "",
    );

  return [
    "// Generated from vendor/collabora by packages/slideshow/vite.ts. MPL-2.0 sources;",
    "// see vendor/collabora/UPSTREAM.md.",
    // Resolved here, from this package: the virtual module has no directory to resolve from.
    `import * as glMatrix from ${JSON.stringify(glMatrixEntry())};`,
    "export function createSlideShow(host) {",
    // `let`: core/TimerRegistry.ts runs `app = app || {}` (upstream: window.app).
    "let { app, L, _, cool, Hammer } = host;",
    "const SlideShow = {};",
    `const SlideshowShaders = ${JSON.stringify(shaders)};`,
    ...parts,
    `return { SlideShow, ${[...names].sort().join(", ")} };`,
    "}",
  ].join("\n");
}

export function collaboraSlideshow(): Plugin {
  return {
    name: "collabora-slideshow",
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : undefined;
    },
    async load(id) {
      if (id !== RESOLVED) return undefined;
      return engineSource();
    },
  };
}
