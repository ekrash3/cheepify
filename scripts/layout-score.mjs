// Scores a PDF's layout against the ground truth the maintainer reviewed (corpus/expected/
// <name>.blocks.json, made with scripts/review.mjs). Each line the importer produced is matched to
// the truth block it sits in (by position), then:
//   wrongRead  words read aloud that should be skipped (cover, figures, sidebars, ads...)
//   wrongSkip  words skipped that should be read (body, headings, the summary)
//   labels     share of words whose label matches the truth exactly
//   order      share of the read lines that come in the truth's reading order (longest run in
//              order / all), across pages
export const READ = new Set(['body', 'heading', 'summary']);
const words = s => (s.match(/\S+/g) || []).length;

export function locate(blocks, l) {
  const cx = (l.x + l.end) / 2, cy = l.y + l.h * 0.35;
  let best = null, bd = Infinity;
  for (const b of blocks) {
    const [x0, top, x1, bottom] = b.box;
    const dx = cx < x0 ? x0 - cx : cx > x1 ? cx - x1 : 0, dy = cy > top ? cy - top : cy < bottom ? bottom - cy : 0;
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = b; }
  }
  return bd <= 12 ? best : null;
}

// pages: [[{ x, end, y, h, s, label }]] with lines in reading order. Returns the score and the
// mismatches (for the report).
export function scoreLayout(truth, pages) {
  const t = { words: 0, wrongRead: 0, wrongSkip: 0, labelOk: 0, unmatched: 0 };
  const errors = [], seq = [], confusion = {}, jumps = [];
  pages.forEach((lines, pi) => {
    const tp = truth.pages[pi];
    if (!tp) return;
    for (const l of lines) {
      const n = words(l.s);
      const b = locate(tp.blocks, l);
      if (!b) { t.unmatched += n; continue; }
      t.words += n;
      const want = b.label, got = l.label, wr = READ.has(want), gr = READ.has(got);
      if (want === got) t.labelOk += n;
      else { const k = `${want} -> ${got}`; confusion[k] = (confusion[k] || 0) + n; }
      if (gr && !wr) t.wrongRead += n;
      if (wr && !gr) t.wrongSkip += n;
      if (want !== got) errors.push({ page: pi + 1, block: b.id, want, got, s: l.s });
      if (gr && wr) {
        const key = (pi + 1) * 1e7 + b.order * 1e4 + Math.max(0, Math.min(9999, Math.round(10000 - l.y * 10)));
        if (seq.length && key < seq[seq.length - 1] && Math.floor(key / 1e7) <= Math.floor(seq[seq.length - 1] / 1e7)) jumps.push({ page: pi + 1, block: b.id, s: l.s });
        seq.push(key);
      }
    }
  });
  // Longest non-decreasing subsequence of the truth keys, in the importer's order.
  const tails = [];
  for (const v of seq) { let lo = 0, hi = tails.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tails[m] <= v) lo = m + 1; else hi = m; } tails[lo] = v; }
  return {
    words: t.words, wrongRead: t.wrongRead, wrongSkip: t.wrongSkip, unmatched: t.unmatched,
    labels: +(100 * t.labelOk / Math.max(1, t.words)).toFixed(1),
    order: +(100 * tails.length / Math.max(1, seq.length)).toFixed(1),
    confusion: Object.fromEntries(Object.entries(confusion).sort((a, b) => b[1] - a[1])),
    errors, jumps,
  };
}

export const summarize = s => `read-wrong ${String(s.wrongRead).padStart(5)} · skip-wrong ${String(s.wrongSkip).padStart(5)} · labels ${s.labels.toFixed(1).padStart(5)}% · order ${s.order.toFixed(1).padStart(5)}%`;
