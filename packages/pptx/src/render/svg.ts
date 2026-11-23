// One SVG layer file: defs (gradients, clips, glyph outlines) and drawing, in EMU.
import type { Face } from "../text/fonts.ts";
import { glyphPath } from "../text/fonts.ts";

export class SvgDoc {
  private defs: string[] = [];
  private body: string[] = [];
  private n = 0;
  private glyphIds = new Map<string, string>();
  private faceIds = new Map<Face, number>();

  constructor(
    private width: number,
    private height: number,
  ) {}

  id(kind: string): string {
    return `${kind}${++this.n}`;
  }

  def(xml: string) {
    this.defs.push(xml);
  }

  add(xml: string) {
    if (xml) this.body.push(xml);
  }

  get empty(): boolean {
    return this.body.length === 0;
  }

  /** A glyph outline, defined once per layer, in font units with y up. */
  glyph(face: Face, gid: number): string {
    let f = this.faceIds.get(face.font as unknown as Face);
    if (f === undefined) {
      f = this.faceIds.size;
      this.faceIds.set(face.font as unknown as Face, f);
    }
    const key = `${f}:${gid}`;
    let id = this.glyphIds.get(key);
    if (!id) {
      id = `f${f}g${gid}`;
      this.glyphIds.set(key, id);
      this.defs.push(`<path id="${id}" d="${glyphPath(face, gid)}"/>`);
    }
    return id;
  }

  toString(): string {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.width} ${this.height}">` +
      (this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "") +
      this.body.join("") +
      `</svg>`
    );
  }
}

export function escapeXml(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}
