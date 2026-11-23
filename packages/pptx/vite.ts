// Vite plugin for pages that compile decks in the browser: serves the compiler's fonts at
// /fonts/ in dev and copies them into the build, and keeps harfbuzzjs out of dependency
// pre-bundling (it loads its .wasm relative to its own module URL).
//
// Loaded by Vite under Node, so this file sticks to erasable TypeScript.
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const fontDir = fileURLToPath(new URL("./fonts/", import.meta.url));

function fontFiles(): string[] {
  const index = join(fontDir, "index.json");
  if (!existsSync(index))
    throw new Error(
      `The PPTX compiler's fonts aren't fetched (${index} is missing): run \`bun run fonts\``,
    );
  return (JSON.parse(readFileSync(index, "utf8")) as { file: string }[]).map(
    (f) => f.file,
  );
}

export function pptxCompiler(): Plugin {
  return {
    name: "pptx-compiler",
    config() {
      return { optimizeDeps: { exclude: ["harfbuzzjs"] } };
    },
    configureServer(server) {
      const files = new Set(fontFiles());
      server.middlewares.use("/fonts", (req, res, next) => {
        const name = decodeURIComponent(
          (req.url ?? "").replace(/^\//, "").split("?")[0]!,
        );
        if (!files.has(name)) return next();
        res.setHeader("Content-Type", "font/ttf");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        createReadStream(join(fontDir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const file of fontFiles())
        this.emitFile({
          type: "asset",
          fileName: `fonts/${file}`,
          source: readFileSync(join(fontDir, file)),
        });
    },
  };
}
