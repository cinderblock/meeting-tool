import * as v from "valibot";
import type { LayoutIssue, LayoutReport, Millis } from "@meeting/core";

/**
 * Text that doesn't fit, as reported by the clients that see it: the display
 * on the projector, phones of every size. Each client sends its current list
 * whenever it changes; identical reports from many clients collapse into one
 * with a count. Shown on the host console so a cropped name gets noticed
 * during the meeting rather than in a screenshot afterwards.
 */

const str = (max: number) => v.pipe(v.string(), v.maxLength(max));
const ReportSchema = v.object({
  page: str(100),
  viewport: str(20),
  issues: v.pipe(
    v.array(
      v.object({
        kind: v.picklist(["clipped", "spills", "page-scroll", "truncated"]),
        where: str(200),
        text: str(120),
        overBy: v.pipe(v.number(), v.finite()),
      }),
    ),
    v.maxLength(25),
  ),
});

const MIN_INTERVAL_MS = 2000;
const MAX_REPORTS = 50;

interface Entry {
  page: string;
  viewport: string;
  issues: LayoutIssue[];
  at: Millis;
  clients: Set<object>;
}

export class LayoutReports {
  private readonly byKey = new Map<string, Entry>();
  private readonly clientKey = new Map<object, string>();
  private readonly lastAt = new Map<object, Millis>();

  constructor(private readonly log: (line: string) => void = console.warn) {}

  /** Records a client's current issues, replacing what it sent before. */
  report(client: object, raw: unknown, now: Millis): boolean {
    if (now - (this.lastAt.get(client) ?? 0) < MIN_INTERVAL_MS) return false;
    const parsed = v.safeParse(ReportSchema, raw);
    if (!parsed.success) return false;
    this.lastAt.set(client, now);
    const { page, viewport, issues } = parsed.output;
    const key = JSON.stringify([
      page,
      viewport,
      issues.map((i) => [i.kind, i.where]),
    ]);
    if (this.clientKey.get(client) === key) {
      this.byKey.get(key)!.at = now;
      return true;
    }
    this.drop(client);
    if (issues.length === 0) return true;

    let entry = this.byKey.get(key);
    if (!entry) {
      entry = { page, viewport, issues, at: now, clients: new Set() };
      this.byKey.set(key, entry);
      for (const i of issues)
        this.log(
          `Layout: ${i.kind} on ${page} at ${viewport}: ${i.where} "${i.text}" (+${Math.round(i.overBy)}px)`,
        );
      this.prune();
    }
    entry.at = now;
    entry.clients.add(client);
    this.clientKey.set(client, key);
    return true;
  }

  /**
   * A client went away. Its report stays (the problem is still real), but it
   * no longer counts as a current viewer.
   */
  forget(client: object) {
    this.lastAt.delete(client);
    const key = this.clientKey.get(client);
    if (key) this.byKey.get(key)?.clients.delete(client);
    this.clientKey.delete(client);
  }

  list(): LayoutReport[] {
    return [...this.byKey.values()]
      .sort((a, b) => b.at - a.at)
      .map((e) => ({
        page: e.page,
        viewport: e.viewport,
        issues: e.issues,
        at: e.at,
        clients: e.clients.size,
      }));
  }

  clear() {
    this.byKey.clear();
    this.clientKey.clear();
  }

  private drop(client: object) {
    const key = this.clientKey.get(client);
    if (!key) return;
    const entry = this.byKey.get(key);
    entry?.clients.delete(client);
    // A client that now reports a fix clears its own entry if it was alone.
    if (entry && entry.clients.size === 0) this.byKey.delete(key);
    this.clientKey.delete(client);
  }

  private prune() {
    if (this.byKey.size <= MAX_REPORTS) return;
    const oldest = [...this.byKey.entries()].sort((a, b) => a[1].at - b[1].at);
    for (const [key] of oldest.slice(0, this.byKey.size - MAX_REPORTS))
      this.byKey.delete(key);
  }
}
