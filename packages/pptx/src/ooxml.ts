// An OOXML package: the zip, its parts, and the relationships between them.
// XML parsing is injected: the browser's DOMParser, or xmldom in Bun.
import { strFromU8, unzipSync } from "fflate";

export type ParseXml = (text: string) => Document;

export const NS = {
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  p14: "http://schemas.microsoft.com/office/powerpoint/2010/main",
  p159: "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
  a14: "http://schemas.microsoft.com/office/drawing/2010/main",
  asvg: "http://schemas.microsoft.com/office/drawing/2016/SVG/main",
  dsp: "http://schemas.microsoft.com/office/drawing/2008/diagram",
  dgm: "http://schemas.openxmlformats.org/drawingml/2006/diagram",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
};

/** Extension namespaces whose mc:Choice branches we read (by their prefix in Requires). */
const understood = new Set(["p14", "p15", "p159", "a14", "a16", "asvg"]);

export interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

export class Package {
  private files: Record<string, Uint8Array>;
  private docs = new Map<string, Document>();
  private relCache = new Map<string, Map<string, Rel>>();

  constructor(
    bytes: Uint8Array,
    private parse: ParseXml,
  ) {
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

  xml(path: string): Element {
    let doc = this.docs.get(path);
    if (!doc) {
      doc = this.parse(strFromU8(this.bytes(path)));
      this.docs.set(path, doc);
    }
    return doc.documentElement;
  }

  /** The relationships of a part ('' for the package's own, in _rels/.rels). */
  rels(part: string): Map<string, Rel> {
    const cached = this.relCache.get(part);
    if (cached) return cached;
    const slash = part.lastIndexOf("/");
    const relsPath = `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
    const out = new Map<string, Rel>();
    if (this.has(relsPath)) {
      for (const r of children(this.xml(relsPath), "rel", "Relationship")) {
        const external = r.getAttribute("TargetMode") === "External";
        const target = r.getAttribute("Target") ?? "";
        out.set(r.getAttribute("Id") ?? "", {
          id: r.getAttribute("Id") ?? "",
          type: (r.getAttribute("Type") ?? "").replace(/^.*\//, ""),
          target: external ? target : resolve(part, target),
          external,
        });
      }
    }
    this.relCache.set(part, out);
    return out;
  }

  rel(part: string, id: string | null | undefined): Rel | undefined {
    return id ? this.rels(part).get(id) : undefined;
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
    else if (seg !== "." && seg !== "") parts.push(seg);
  }
  return parts.join("/");
}

/** Element children, with mc:AlternateContent replaced by the branch we understand. */
export function* elements(el: Element | undefined): Generator<Element> {
  if (!el) return;
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    if (e.namespaceURI === NS.mc && e.localName === "AlternateContent") {
      const branch = pickAlternate(e);
      if (branch) yield* elements(branch);
    } else yield e;
  }
}

function pickAlternate(ac: Element): Element | undefined {
  let fallback: Element | undefined;
  for (let n = ac.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    if (e.localName === "Choice") {
      const req = (e.getAttribute("Requires") ?? "")
        .split(/\s+/)
        .filter(Boolean);
      if (req.every((r) => understood.has(r))) return e;
    } else if (e.localName === "Fallback") fallback = e;
  }
  return fallback;
}

/** "s" stands for either shape namespace: PresentationML (p:) or a SmartArt drawing (dsp:). */
export type Prefix = keyof typeof NS | "s";

function is(e: Element, prefix: Prefix, name: string) {
  if (e.localName !== name) return false;
  if (prefix === "s")
    return e.namespaceURI === NS.p || e.namespaceURI === NS.dsp;
  return e.namespaceURI === NS[prefix];
}

export function children(
  el: Element | undefined,
  prefix: Prefix,
  name: string,
): Element[] {
  return [...elements(el)].filter((e) => is(e, prefix, name));
}

export function child(
  el: Element | undefined,
  prefix: Prefix,
  name: string,
): Element | undefined {
  for (const e of elements(el)) if (is(e, prefix, name)) return e;
  return undefined;
}

/** Follow a path of prefixed names: path(sp, "p:spPr", "a:xfrm"). */
export function path(
  el: Element | undefined,
  ...steps: string[]
): Element | undefined {
  for (const s of steps) {
    const colon = s.indexOf(":");
    el = child(el, s.slice(0, colon) as Prefix, s.slice(colon + 1));
    if (!el) return undefined;
  }
  return el;
}

export function attr(
  el: Element | undefined,
  name: string,
): string | undefined {
  const v = el?.getAttribute(name);
  return v == null || v === "" ? undefined : v;
}

export function num(el: Element | undefined, name: string): number | undefined {
  const v = attr(el, name);
  return v === undefined ? undefined : Number(v);
}

export function bool(
  el: Element | undefined,
  name: string,
): boolean | undefined {
  const v = attr(el, name);
  return v === undefined ? undefined : v === "1" || v === "true";
}

/** r:id / r:embed style attributes. */
export function rid(el: Element | undefined, name: string): string | undefined {
  const v = el?.getAttributeNS(NS.r, name);
  return v || undefined;
}
