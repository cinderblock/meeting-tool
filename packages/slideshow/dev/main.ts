// Dev harness: compiles a test deck in the browser and plays it. Arrow keys / space step;
// window.player is there for scripted checks (see dev/drive.ts).
import { compilePptx } from "@meeting/pptx";
import { browserCompileOptions } from "@meeting/pptx/web";
import { Player } from "../src/index.ts";

const name = new URLSearchParams(location.search).get("deck") ?? "basics.pptx";
const bytes = new Uint8Array(await (await fetch(`/${name}`)).arrayBuffer());
const t0 = performance.now();
const { deck, files } = await compilePptx(bytes, browserCompileOptions());
const compileMs = Math.round(performance.now() - t0);
for (const w of deck.warnings) console.warn(w);

const pos = document.getElementById("pos")!;
const player = new Player({
  container: document.getElementById("stage")!,
  deck,
  files: async (path) => {
    const f = files.get(path);
    if (f === undefined) throw new Error(`no file ${path}`);
    return new Blob([f as BlobPart]);
  },
  onPosition: (p) => {
    pos.textContent = `slide ${p.slide + 1}/${deck.slides.length}, step ${p.step}/${deck.slides[p.slide]?.steps}`;
    (window as any).positions.push(p);
  },
  onEnd: () => (pos.textContent = "end"),
  debug: new URLSearchParams(location.search).has("debug"),
});
Object.assign(window, { player, deck, positions: [], compileMs });
document.getElementById("log")!.textContent = `compiled in ${compileMs} ms`;
addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === " ") player.next();
  if (e.key === "ArrowLeft") player.prev();
});
player.start();
