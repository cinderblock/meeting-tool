import { existsSync, statSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";

/**
 * The built web app, wherever it lives: a directory on disk when running from
 * source, or files embedded in the executable by `bun build --compile`.
 */
export interface WebAssets {
  /** The file at a URL path such as `/assets/index-abc.js`, if there is one. */
  get(path: string): Blob | null;
}

export function dirAssets(dir: string): WebAssets | null {
  const root = resolve(dir);
  if (!existsSync(join(root, "index.html"))) return null;
  return {
    get(path) {
      const file = normalize(join(root, path));
      if (!file.startsWith(root + sep)) return null;
      return existsSync(file) && statSync(file).isFile()
        ? Bun.file(file)
        : null;
    },
  };
}

/** `files` maps URL paths (`/index.html`) to embedded file paths. */
export function embeddedAssets(files: Record<string, string>): WebAssets {
  return {
    get: (path) =>
      Object.hasOwn(files, path)
        ? // Typed by the URL's extension: embedded names don't keep theirs.
          Bun.file(files[path]!, { type: Bun.file(path).type })
        : null,
  };
}
