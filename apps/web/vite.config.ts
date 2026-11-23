import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { pptxCompiler } from "@meeting/pptx/vite";
import { collaboraSlideshow } from "@meeting/slideshow/vite";

// The server owns the API and WebSocket; in dev, Vite proxies to it.
const server = `http://localhost:${process.env.MEETING_PORT ?? 7790}`;

export default defineConfig({
  plugins: [react(), collaboraSlideshow(), pptxCompiler()],
  server: {
    port: 7791,
    strictPort: true,
    proxy: {
      "/api": server,
      "/ws": { target: server, ws: true },
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
