// Browser glue: fonts from the web app's /fonts/ (see vite.ts) and the native DOMParser.
import type { CompileOptions } from "./compile.ts";

export function browserCompileOptions(base = "/"): CompileOptions {
  return {
    parseXml: (text) =>
      new DOMParser().parseFromString(text, "application/xml"),
    fonts: async (file) => {
      const res = await fetch(`${base}fonts/${encodeURIComponent(file)}`);
      if (!res.ok) throw new Error(`Font ${file}: HTTP ${res.status}`);
      return res.arrayBuffer();
    },
  };
}
