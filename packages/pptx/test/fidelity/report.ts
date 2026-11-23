// The HTML report: one row per slide, worst first, with PowerPoint's render, ours and
// the diff side by side. Images sit next to index.html in the output directory.

export interface ReportRow {
  deck: string;
  slide: number;
  exact: number;
  tolerant: number;
  baseline?: { exact: number; tolerant: number };
  verdict: "worse" | "better" | "same" | "new";
  reference: string;
  ours: string;
  diff: string;
}

export function reportHtml(
  rows: ReportRow[],
  meta: { compiler: string; date: string; radius: number; margin: number },
): string {
  const sorted = [...rows].sort((a, b) => b.tolerant - a.tolerant);
  const mean = (k: "exact" | "tolerant") =>
    rows.length ? rows.reduce((s, r) => s + r[k], 0) / rows.length : 0;
  const pct = (n: number) => `${n.toFixed(2)}%`;
  const delta = (now: number, was?: number) =>
    was === undefined
      ? ""
      : ` <span class="d">(${now - was >= 0 ? "+" : ""}${(now - was).toFixed(2)})</span>`;
  const body = sorted
    .map(
      (r) => `<section class="${r.verdict}">
  <h2>${esc(r.deck)} slide ${r.slide} <span class="v">${r.verdict}</span></h2>
  <p>Tolerant ${pct(r.tolerant)}${delta(r.tolerant, r.baseline?.tolerant)} · exact ${pct(r.exact)}${delta(r.exact, r.baseline?.exact)}</p>
  <div class="row">
    <figure><img src="${r.reference}" loading="lazy" alt=""><figcaption>PowerPoint</figcaption></figure>
    <figure><img src="${r.ours}" loading="lazy" alt=""><figcaption>Ours</figcaption></figure>
    <figure><img src="${r.diff}" loading="lazy" alt=""><figcaption>Diff: red = no match within ${meta.radius} px, orange = shifted</figcaption></figure>
  </div>
</section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PPTX fidelity</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #1b1b1b; --muted: #666; --line: #ddd;
    --bad: #c62828; --good: #2e7d32; }
  @media (prefers-color-scheme: dark) { :root { --bg: #161616; --fg: #eee; --muted: #aaa;
    --line: #333; --bad: #ef5350; --good: #66bb6a; } }
  body { margin: 0 auto; padding: 16px; max-width: 1800px; background: var(--bg);
    color: var(--fg); font: 14px/1.4 system-ui, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 0; }
  section { border-top: 1px solid var(--line); padding: 12px 0; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 8px; }
  figure { margin: 0; }
  img { width: 100%; height: auto; display: block; border: 1px solid var(--line); }
  figcaption, .d, .meta { color: var(--muted); font-size: 12px; }
  .v { font-size: 12px; font-weight: normal; padding: 1px 6px; border-radius: 8px;
    border: 1px solid var(--line); }
  .worse .v { color: var(--bad); border-color: var(--bad); }
  .better .v { color: var(--good); border-color: var(--good); }
</style>
</head>
<body>
<h1>PPTX fidelity: ${rows.length} slides</h1>
<p class="meta">Compiler ${esc(meta.compiler)} · ${esc(meta.date)} · mean tolerant ${pct(mean("tolerant"))}, mean exact ${pct(mean("exact"))} · worse than baseline by more than ${meta.margin} points fails · worst first</p>
${body}
</body>
</html>
`;
}

function esc(s: string) {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}
