import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pptxCompiler } from "@meeting/pptx/vite";
import { collaboraSlideshow } from "../vite.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  publicDir: fileURLToPath(new URL("../../pptx/test/decks", import.meta.url)),
  plugins: [collaboraSlideshow(), pptxCompiler()],
  server: { port: 7795, strictPort: true, fs: { allow: [repo] } },
});
