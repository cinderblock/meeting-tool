// Fetches the compiler's fonts (src/text/fontManifest.ts) into packages/pptx/fonts/,
// verifying each download's SHA-256. Files already fetched from the same source are kept.
// `bun run fonts` at the root. It runs under Node, not Bun: Bun's fetch fails the TLS
// handshake with github.com on at least one Windows machine (see ISSUES.md), and the
// release downloads redirect through it.
import { gunzipSync, unzipSync } from "fflate";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONT_FILES, type FontFile } from "../src/text/fontManifest.ts";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "fonts");
mkdirSync(dir, { recursive: true });

const downloads = new Map<string, Promise<Uint8Array>>();

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes as Uint8Array<ArrayBuffer>,
  );
  return Buffer.from(digest).toString("hex");
}

function download(url: string, expected: string): Promise<Uint8Array> {
  let p = downloads.get(url);
  if (!p) {
    p = (async () => {
      let res: Response | undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          res = await fetch(url);
          break;
        } catch (e) {
          if (attempt === 3) throw e;
          console.warn(`fonts: ${url}: ${e}; retrying`);
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const got = await sha256(bytes);
      if (got !== expected)
        throw new Error(`${url}: SHA-256 ${got}, expected ${expected}`);
      return bytes;
    })();
    downloads.set(url, p);
  }
  return p;
}

/** A ustar archive's member, uncompressed. */
function tarMember(tar: Uint8Array, name: string): Uint8Array | undefined {
  const text = new TextDecoder();
  for (let off = 0; off + 512 <= tar.length;) {
    const header = tar.subarray(off, off + 512);
    const entry = text.decode(header.subarray(0, 100)).replace(/\0.*$/s, "");
    if (!entry) return undefined;
    const prefix = text.decode(header.subarray(345, 500)).replace(/\0.*$/s, "");
    const size = parseInt(
      text.decode(header.subarray(124, 136)).replace(/\0.*$/s, "").trim(),
      8,
    );
    const full = prefix ? `${prefix}/${entry}` : entry;
    if (full === name) return tar.slice(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return undefined;
}

async function fetchFont(f: FontFile): Promise<"kept" | "fetched"> {
  const target = join(dir, f.file);
  const marker = `${target}.source`;
  const id = `${f.source.url}#${f.source.member ?? ""}@${f.source.sha256}`;
  if (
    existsSync(target) &&
    existsSync(marker) &&
    readFileSync(marker, "utf8") === id
  )
    return "kept";
  const bytes = await download(f.source.url, f.source.sha256);
  let data: Uint8Array | undefined = bytes;
  if (f.source.member) {
    if (f.source.url.endsWith(".zip")) data = unzipSync(bytes)[f.source.member];
    else data = tarMember(gunzipSync(bytes), f.source.member);
    if (!data) throw new Error(`${f.source.member} not in ${f.source.url}`);
  }
  writeFileSync(target, data);
  writeFileSync(marker, id);
  return "fetched";
}

const results = await Promise.all(FONT_FILES.map(fetchFont));
const fetched = results.filter((r) => r === "fetched").length;
writeFileSync(
  join(dir, "index.json"),
  JSON.stringify(
    FONT_FILES.map(({ file, family, weight, italic, variable }) => ({
      file,
      family,
      weight,
      italic,
      variable,
    })),
    null,
    2,
  ),
);
console.log(
  `fonts: ${fetched} fetched, ${results.length - fetched} already present (${dir})`,
);
