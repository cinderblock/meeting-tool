// Reading an OOXML package: the zip, its parts, and the relationships between them.
// The DOM API is the browser's (xmldom in Bun), so this runs unchanged in a browser.
import { DOMParser, type Document, type Element } from "@xmldom/xmldom";
import { unzipSync, strFromU8 } from "fflate";

export const NS = {
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
};

/** Namespaces this reader understands, for picking mc:AlternateContent branches. */
const understood = new Set(["p14", "p15", "p159", "a14", "a16"]);

export interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

export class Package {
  private files: Record<string, Uint8Array>;
  private docs = new Map<string, Document>();

  constructor(bytes: Uint8Array) {
    this.files = unzipSync(bytes);
  }

  has(path: string): boolean {
    return path in this.files;
  }

  bytes(path: string): Uint8Array {
    const f = this.files[path];
    if (!f) throw new Error(`Missing part ${path}`);
    return f;
  }

  xml(path: string): Document {
    let doc = this.docs.get(path);
    if (!doc) {
      doc = new DOMParser().parseFromString(
        strFromU8(this.bytes(path)),
        "application/xml",
      );
      this.docs.set(path, doc);
    }
    return doc;
  }

  rels(part: string): Map<string, Rel> {
    const slash = part.lastIndexOf("/");
    const relsPath = `${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`;
    const out = new Map<string, Rel>();
    if (!this.has(relsPath)) return out;
    for (const r of children(
      this.xml(relsPath).documentElement!,
      NS.rel,
      "Relationship",
    )) {
      const external = r.getAttribute("TargetMode") === "External";
      const target = r.getAttribute("Target")!;
      out.set(r.getAttribute("Id")!, {
        id: r.getAttribute("Id")!,
        type: r.getAttribute("Type")!.replace(/^.*\//, ""),
        target: external ? target : resolve(part, target),
        external,
      });
    }
    return out;
  }

  relOfType(part: string, type: string): Rel | undefined {
    for (const r of this.rels(part).values()) if (r.type === type) return r;
    return undefined;
  }
}

function resolve(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = from.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Element children, with mc:AlternateContent resolved to the branch we understand. */
export function* elements(el: Element): Generator<Element> {
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    if (e.namespaceURI === NS.mc && e.localName === "AlternateContent") {
      yield* elements(pickAlternate(e));
    } else yield e;
  }
}

function pickAlternate(ac: Element): Element {
  let fallback: Element | undefined;
  for (let n = ac.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    if (e.localName === "Choice") {
      const req = (e.getAttribute("Requires") ?? "").split(/\s+/);
      if (req.every((r) => understood.has(r))) return e;
    } else if (e.localName === "Fallback") fallback = e;
  }
  if (!fallback) throw new Error("mc:AlternateContent with no usable branch");
  return fallback;
}

export function children(el: Element, ns: string, name: string): Element[] {
  return [...elements(el)].filter(
    (e) => e.namespaceURI === ns && e.localName === name,
  );
}

export function child(
  el: Element | undefined,
  ns: string,
  name: string,
): Element | undefined {
  if (!el) return undefined;
  for (const e of elements(el))
    if (e.namespaceURI === ns && e.localName === name) return e;
  return undefined;
}

/** Follow a path of p:/a: local names, e.g. path(sp, 'p:spPr', 'a:xfrm'). */
export function path(
  el: Element | undefined,
  ...steps: string[]
): Element | undefined {
  for (const s of steps) {
    const [prefix, name] = s.split(":") as [keyof typeof NS, string];
    el = child(el, NS[prefix], name);
  }
  return el;
}

export function num(el: Element | undefined, attr: string): number | undefined {
  const v = el?.getAttribute(attr);
  return v == null || v === "" ? undefined : Number(v);
}

export type { Element };
