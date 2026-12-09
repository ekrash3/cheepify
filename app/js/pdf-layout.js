// PDF page layout: turns positioned text items into lines in reading order.
// Pure functions (no pdf.js, no DOM) so they can be unit-tested with synthetic pages.
//
// Item: { s, x, y, w, h, rot, font } in PDF units (y grows upwards).
// Line: { s, x, end, y, h, cells, top, font } where `top` marks the first line of a column or
// band (the paragraph may continue from the previous column), and `cells` counts runs of text
// separated by wide gaps (tables).

const SPACE = /^\s*$/;

// pdf.js text item -> layout item.
export function fromPdfItem(it, styles = {}) {
  const t = it.transform;
  const rot = Math.abs(t[1]) > 0.2 * Math.abs(t[0]) + 0.01;
  const h = rot ? Math.hypot(t[0], t[1]) : (Math.abs(t[3]) || it.height || 10);
  const family = (styles[it.fontName] && styles[it.fontName].fontFamily) || '';
  return { s: it.str, x: t[4], y: t[5], w: it.width || 0, h, rot, font: (it.fontName || '') + ' ' + family };
}

// Fragments: runs of items in content-stream order on one baseline with no wide gap.
export function fragments(items) {
  const out = [];
  let cur = null, lastSpace = false;
  const close = () => { if (cur && cur.s.trim()) out.push(cur); cur = null; };
  for (const it of items) {
    if (SPACE.test(it.s)) { lastSpace = true; continue; }
    const h = it.h || 10;
    if (cur) {
      const hh = Math.max(cur.h, h), gap = it.x - cur.end;
      if (Math.abs(it.y - cur.y) > hh * 0.5 || gap < -hh * 0.5 || gap > hh * 1.2) close();
    }
    if (!cur) { cur = { s: it.s, x: it.x, end: it.x + it.w, y: it.y, h, hs: [[h, it.s.length]], fonts: [it.font] }; lastSpace = false; continue; }
    if (lastSpace || /\s$/.test(cur.s) || /^\s/.test(it.s) || it.x - cur.end > Math.max(cur.h, h) * 0.12) cur.s += ' ';
    cur.s += it.s;
    cur.end = Math.max(cur.end, it.x + it.w);
    cur.hs.push([h, it.s.length]); cur.fonts.push(it.font);
    // The baseline of the line is the body text's, not a superscript's.
    if (h > cur.h) { cur.h = h; cur.y = it.y; }
    lastSpace = false;
  }
  close();
  for (const f of out) {
    // Font size by character count, so a footnote marker doesn't set the size.
    const by = new Map();
    for (const [h, n] of f.hs) by.set(Math.round(h * 2) / 2, (by.get(Math.round(h * 2) / 2) || 0) + n);
    f.h = [...by].sort((a, b) => b[1] - a[1])[0][0];
    f.s = f.s.replace(/\s+/g, ' ').trim();
    f.font = f.fonts.join('|'); delete f.fonts; delete f.hs;
  }
  return out;
}

// The x position of a gutter between two columns in [x0, x1], or null. Text-like fragments must
// sit on both sides, side by side vertically, and almost none may cross it.
export function findGutter(frags, x0, x1) {
  if (x1 === undefined) { x1 = x0; x0 = 0; }
  const text = frags.filter(f => f.s.length >= 12 && f.end - f.x > 40);
  if (text.length < 8) return null;
  const lo = x0 + (x1 - x0) * 0.25, hi = x0 + (x1 - x0) * 0.75;
  const cands = [...new Set(text.map(f => Math.round(f.end + 2)))].filter(g => g > lo && g < hi);
  let best = null;
  for (const g of cands) {
    const left = text.filter(f => f.end <= g), right = text.filter(f => f.x >= g + 4);
    const cross = text.filter(f => f.x < g && f.end > g + 4).length;
    if (left.length < 4 || right.length < 4 || cross > text.length * 0.15) continue;
    // Side by side: the columns overlap in height.
    const span = l => [Math.min(...l.map(f => f.y)), Math.max(...l.map(f => f.y))];
    const [la, lb] = span(left), [ra, rb] = span(right);
    const overlap = Math.min(lb, rb) - Math.max(la, ra);
    if (overlap < Math.min(lb - la, rb - ra) * 0.5) continue;
    const score = Math.min(left.length, right.length) - cross * 3;
    if (!best || score > best.score) best = { g, score };
  }
  return best ? best.g : null;
}

// Fragments on one baseline become one line; `cells` counts them.
function rows(frags) {
  const sorted = [...frags].sort((a, b) => b.y - a.y || a.x - b.x);
  const out = [];
  for (const f of sorted) {
    const r = out[out.length - 1];
    if (r && Math.abs(r.y - f.y) < Math.min(r.h, f.h) * 0.35) { r.parts.push(f); continue; }
    out.push({ y: f.y, h: f.h, parts: [f] });
  }
  return out.map(r => {
    const p = r.parts.sort((a, b) => a.x - b.x);
    const big = p.reduce((m, f) => f.s.length > m.s.length ? f : m, p[0]);
    return { s: p.map(f => f.s).join(' '), x: p[0].x, end: Math.max(...p.map(f => f.end)), y: r.y, h: big.h, cells: p.length, cellXs: p.map(f => f.x), font: p.map(f => f.font).join('|') };
  });
}

// One page: items -> { lines, margin, linenums } with lines in reading order. Rotated text (the
// sideways copyright line in a margin) comes back separately as `margin`.
export function layoutPage(items, page = {}) {
  const width = page.width || Math.max(612, ...items.map(i => i.x + i.w));
  const margin = items.filter(i => i.rot && !SPACE.test(i.s)).map(i => i.s.trim()).join(' ').replace(/\s+/g, ' ').trim();
  const ln = stripLineNumbers(items);
  const frags = fragments(ln.items.filter(i => !i.rot));
  let col = 0;
  const lines = arrange(frags, 0, width, 0, () => ++col);
  const columns = new Set(lines.filter(l => !l.wide).map(l => l.col)).size || 1;
  return { lines, margin, linenums: ln.text, columns };
}

// Lines in reading order for the fragments in [x0, x1]. Columns are found recursively (each side
// of a gutter may split again), up to four across. Each run of lines gets a column id (`col`), and
// the first line of each column or full-width row is marked `top`.
function arrange(frags, x0, x1, depth, nextCol) {
  const g = depth < 2 ? findGutter(frags, x0, x1) : null;
  if (g == null) {
    const lines = rows(frags), c = nextCol();
    if (lines[0]) lines[0].top = true;
    lines.forEach(l => l.col = c);
    return lines;
  }
  // Full-width fragments (titles, abstracts, wide figures) split the region into bands; each band
  // is read left column, then right column. Above or below the stretch where both columns have
  // text, rows with fragments on both sides (a table under the columns) are full width too;
  // things on one side only are the end of the longer column.
  const crosses = f => f.x < g && f.end > g + 4;
  const sideL = f => !crosses(f) && f.x < g, sideR = f => !crosses(f) && f.x >= g;
  const isText = f => f.s.length >= 12 && f.end - f.x > 40;
  const Lt = frags.filter(f => isText(f) && sideL(f)), Rt = frags.filter(f => isText(f) && sideR(f));
  const hs = frags.map(f => f.h).sort((a, b) => a - b), hT = hs[hs.length >> 1] || 10;
  const yLo = Math.max(Math.min(...Lt.map(f => f.y)), Math.min(...Rt.map(f => f.y))) - hT * 2;
  const yHi = Math.min(Math.max(...Lt.map(f => f.y)), Math.max(...Rt.map(f => f.y))) + hT * 2;
  const below = frags.filter(f => f.y < yLo && !crosses(f)), aboveCols = frags.filter(f => f.y > yHi && !crosses(f));
  // Side by side on the same baseline in two or more rows (a table), not just a footer line.
  const paired = list => new Set(list.filter(sideL).filter(a => list.some(b => sideR(b) && Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.4)).map(a => Math.round(a.y))).size >= 2;
  const fullBelow = paired(below), fullAbove = paired(aboveCols);
  const wide = f => crosses(f) || (fullBelow && f.y < yLo) || (fullAbove && f.y > yHi);
  const lines = [], spanCol = nextCol();
  let above = Infinity;
  const band = (top, bottom) => {
    [[sideL, x0, g], [sideR, g, x1]].forEach(([side, a, b]) => {
      const part = frags.filter(f => !wide(f) && side(f) && f.y < top && f.y >= bottom);
      if (!part.length) return;
      const ls = arrange(part, a, b, depth + 1, nextCol);
      if (ls[0]) ls[0].top = true;
      lines.push(...ls);
    });
  };
  for (const r of rows(frags.filter(wide))) {
    band(above, r.y + 0.01);
    r.top = true;
    r.wide = true;
    r.col = spanCol;
    lines.push(r);
    above = r.y;
  }
  band(above, -Infinity);
  return lines;
}

// ---------- What to skip (issue #11) ----------
// Each line can get a `kind`: footnote, caption, table, figure, equation, header. Lines with a
// kind are kept as skipped text (shown dimmed, not read aloud) rather than dropped.

// "Figure 3.2. Adoption", "Table 2: Five", "Exhibit 4" (but not "Exhibit 11 for an example").
const CAPTION = /^(figure|fig\.|table|exhibit|chart|graph|plate|illustration|map|appendix\s+exhibit)\s*([0-9]+(\.[0-9]+)*|[ivxlc]+\b|[A-Z]\b)[a-z]?[.:)]?\s*($|[\p{Lu}\d"“‘(])/iu;
const SOURCE_NOTE = /^(sources?|notes?)\s*:/i;
const MATH_CH = /[=+−±×÷∑∏∫√∞≤≥≠≈∂∇∆∈∉⊂⊆∪∩→←↔⇒⇔·∗′″^<>|Α-Ωα-ω]/g;
const MATH_FONT = /math|cmmi|cmsy|cmex|msbm|symbol|stix|cambria ?math/i;
const FOOT_START = /^(\d{1,3}|[*†‡§¶]+|[a-z])[\s.)’'‘]/;

export function bodySize(pages) {
  const chars = new Map();
  for (const l of pages) for (const x of l) { const k = Math.round(x.h * 2) / 2; chars.set(k, (chars.get(k) || 0) + x.s.length); }
  let body = 10, most = -1;
  for (const [k, c] of chars) if (c > most) { most = c; body = k; }
  return body;
}

const words = s => s.match(/\p{L}{2,}/gu) || [];
const tokens = s => s.split(/\s+/).filter(Boolean);
const numeric = t => /^[(\-–$€£]*[\d.,]+[%)]*$/.test(t) || /^\(?[\d.,]+\)?$/.test(t) || t === '-' || t === '–';

export function isTableLine(x) {
  const t = tokens(x.s);
  const nums = t.filter(numeric).length;
  return x.cells >= 3 || (nums >= 4 && nums >= t.length * 0.5);
}

const numericRow = x => { const t = tokens(x.s), n = t.filter(numeric).length; return n >= 3 && n >= t.length * 0.4; };

// Cell starts (other than the first) shared by most rows of the run, within 4 points.
function aligned(run) {
  const starts = run.map(x => (x.cellXs || []).slice(1));
  const all = starts.flat();
  if (!all.length) return false;
  let shared = 0;
  for (const x of new Set(all.map(v => Math.round(v / 4)))) {
    const rows = starts.filter(s => s.some(v => Math.abs(v / 4 - x) <= 1)).length;
    if (rows >= Math.max(2, run.length * 0.6)) shared++;
  }
  return shared >= 2;
}

export function isEquation(x) {
  const s = x.s;
  const ops = (s.match(MATH_CH) || []).length;
  const w = (s.match(/\p{L}{3,}/gu) || []).length;
  if (MATH_FONT.test(x.font || '') && w <= 3 && ops >= 1) return true;
  return ops >= 2 && /[=≤≥≈≠]/.test(s) && w <= 4 && s.length <= 160;
}

// Text that came out of a chart or picture: few real words for its length.
export function isGarbage(x) {
  const t = tokens(x.s);
  if (t.length < 4) return false;
  const real = t.filter(w => /^[\p{L}][\p{L}'’-]+[.,;:!?)"”]*$/u.test(w) && /[aeiouy]/i.test(w));
  return real.length + t.filter(numeric).length < t.length * 0.4;
}

// Sets `kind` on lines in place. `pages` is an array of line arrays in reading order.
export function classifyLines(pages) {
  const body = bodySize(pages);
  for (const l of pages) {
    if (!l.length) continue;
    const ys = l.map(x => x.y), top = Math.max(...ys), bottom = Math.min(...ys);
    // Footnotes: a run of small lines at the bottom of a column (or of the page), low on the
    // page, set off by a gap or starting with a note marker.
    for (const c of new Set(l.map(x => x.col || 0))) {
      const colLines = l.filter(x => (x.col || 0) === c).sort((p, q) => p.y - q.y); // bottom up
      let k = 0;
      while (k < colLines.length && colLines[k].kind) k++; // a page number below the notes
      const run = [];
      while (k < colLines.length && !colLines[k].kind && colLines[k].h <= body * 0.92) run.push(colLines[k++]);
      const above = colLines[k];
      // Not most of the column, and not a whole section set in small type under its heading.
      if (!run.length || !above || run.length > Math.max(3, colLines.length * 0.4) || above.h > body * 1.15) continue;
      run.reverse(); // reading order
      const hs = run.map(x => x.h).sort((p, q) => p - q);
      if (hs[hs.length >> 1] > body * 0.85 || tokens(run.map(x => x.s).join(' ')).length < 6) continue;
      const lowEnough = run[0].y < bottom + (top - bottom) * 0.45;
      const gap = above.y - run[0].y, typical = Math.max(body * 1.2, (above.h || body) * 1.25);
      if (lowEnough && (FOOT_START.test(run[0].s) || gap > typical * 1.6)) run.forEach(x => { if (!x.kind) x.kind = 'footnote'; });
    }
    // Captions, tables, equations and figure text.
    for (let i = 0; i < l.length; i++) {
      const x = l[i];
      if (x.kind) continue;
      // A caption starts a block: not the continuation of a sentence on the line before.
      const prev = l[i - 1];
      const fresh = !prev || prev.kind || x.top || /[.?!:"”)]$/.test(prev.s) || prev.y - x.y > body * 2.2;
      if (fresh && (CAPTION.test(x.s) || SOURCE_NOTE.test(x.s))) { x.kind = 'caption'; x.capStart = true; continue; }
      if (isEquation(x)) { x.kind = 'equation'; continue; }
      if (isGarbage(x)) { x.kind = 'figure'; continue; }
    }
    // Table rows come in runs. Rows of numbers count on their own; otherwise the cells must line
    // up down the run (justified prose has wide word gaps too, but they don't align).
    for (let i = 0; i < l.length; i++) {
      if (l[i].kind || !isTableLine(l[i])) continue;
      let j = i;
      while (j < l.length && !l[j].kind && isTableLine(l[j])) j++;
      // Split the run into stretches of number rows and of other rows: number rows are a table
      // when there are two or more; other rows only when their cells line up (with each other or
      // with the number rows next to them).
      const run = l.slice(i, j), parts = [];
      for (const x of run) { const n = numericRow(x), p = parts[parts.length - 1]; if (p && p.n === n) p.rows.push(x); else parts.push({ n, rows: [x] }); }
      const isTab = parts.map(p => p.n && p.rows.length >= 2);
      parts.forEach((p, k) => {
        if (p.n) { if (p.rows.length === 1 && (isTab[k - 1] || isTab[k + 1] || parts.length > 1)) isTab[k] = true; return; }
        const near = [parts[k - 1], parts[k + 1]].filter(q => q && q.n);
        isTab[k] = (p.rows.length >= 2 && aligned(p.rows)) || near.some(q => aligned([...q.rows, ...p.rows]) && aligned(p.rows.length >= 2 ? p.rows : [...q.rows.slice(-1), ...p.rows]));
      });
      parts.forEach((p, k) => { if (isTab[k]) p.rows.forEach(x => x.kind = 'table'); });
      i = j - 1;
    }
    // Small short lines in a run of three or more are chart labels.
    for (let i = 0; i < l.length; i++) {
      const lab = x => !x.kind && x.h <= body * 0.9 && tokens(x.s).length <= 4 && !/[.!?]$/.test(x.s);
      if (!lab(l[i])) continue;
      let j = i;
      while (j < l.length && lab(l[j])) j++;
      if (j - i >= 3) for (let k = i; k < j; k++) l[k].kind = 'figure';
      i = j - 1;
    }
    // A caption runs on to the lines that follow it until the paragraph ends.
    for (let i = 0; i < l.length; i++) {
      if (!l[i].capStart) continue;
      let j = i + 1;
      while (j < l.length && !l[j].kind && !l[j].top && /[^.!?:]$/.test(l[j - 1].s) && l[j - 1].y - l[j].y < body * 2.2 && j - i < 6) l[j++].kind = 'caption';
    }
  }
  return body;
}

// Line numbers in a margin: plain numbers outside the text block, at least five on the page,
// counting up down the page. Returns { items (without them), text (the numbers) }.
export function stripLineNumbers(items) {
  const text = items.filter(i => !i.rot && i.s.trim().length >= 12);
  if (text.length < 5) return { items, text: '' };
  const xs = text.map(i => i.x).sort((a, b) => a - b), ends = text.map(i => i.x + i.w).sort((a, b) => a - b);
  const left = xs[Math.floor(xs.length * 0.1)], right = ends[Math.floor(ends.length * 0.9)];
  const nums = items.filter(i => /^\s*\d{1,4}\s*$/.test(i.s) && (i.x + i.w < left - 2 || i.x > right + 2));
  if (nums.length < 5) return { items, text: '' };
  const byY = [...nums].sort((a, b) => b.y - a.y).map(i => +i.s.trim());
  let up = 0;
  for (let k = 1; k < byY.length; k++) if (byY[k] > byY[k - 1]) up++;
  if (up < (byY.length - 1) * 0.8) return { items, text: '' };
  const drop = new Set(nums);
  return { items: items.filter(i => !drop.has(i)), text: byY.join(' ') };
}

// ---------- Blocks (the corpus review tool; the block-based reader builds on this) ----------
// Lines in reading order -> blocks: runs of lines in one column with the same kind and line
// height and no wide gap. Each block gets a label from its lines (body, heading, header/footer,
// figure, caption, table, footnote, equation) and a bounding box in PDF units.
const KIND_LABEL = { header: 'header/footer', figure: 'figure', caption: 'caption', table: 'table', footnote: 'footnote', equation: 'equation' };
export const lineLabel = x => x.label || (x.marks ? 'heading' : KIND_LABEL[x.kind] || (x.kind ? x.kind : 'body'));
export function groupBlocks(lines) {
  const out = [];
  let b = null;
  for (const x of lines) {
    const label = lineLabel(x);
    const last = b && b.lines[b.lines.length - 1];
    const same = b && b.label === label && label !== 'heading' && !x.top && (x.block == null || x.block === b.block) && (x.col || 0) === (b.col || 0)
      && Math.abs(x.h - last.h) <= Math.max(last.h, x.h) * 0.15
      && last.y - x.y > 0 && last.y - x.y < Math.max(last.h, x.h) * 2
      && x.x < b.x1 && x.end > b.x0;
    if (!same) { b = { label, block: x.block, col: x.col || 0, lines: [], x0: x.x, x1: x.end, top: x.y + x.h, bottom: x.y }; out.push(b); }
    b.lines.push(x);
    b.x0 = Math.min(b.x0, x.x); b.x1 = Math.max(b.x1, x.end);
    b.top = Math.max(b.top, x.y + x.h); b.bottom = Math.min(b.bottom, x.y - x.h * 0.25);
  }
  return out.map(b => ({ label: b.label, col: b.col, x0: b.x0, x1: b.x1, top: b.top, bottom: b.bottom, h: b.lines[0].h, text: b.lines.map(l => l.s).join('\n'), lines: b.lines.map(l => ({ x: l.x, end: l.end, y: l.y, h: l.h, s: l.s })) }));
}
