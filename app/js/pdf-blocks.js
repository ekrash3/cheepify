// Block layout for scanned PDFs (an OCR text layer: every word positioned, no real fonts, so no
// font size or style to go on beyond a rough, jittery line height). Pure functions: positioned
// fragments in, lines in reading order out, each labeled.
//
// 1. Blocks: fragments stacked at a steady line pitch, overlapping in x, with about the same line
//    height, form a block (a column of a paragraph run, a sidebar column, a pull quote, a chart
//    label). Pieces of one justified line split by wide word gaps join their line.
// 2. The document's body: the most common column width and line height among multi-line blocks.
// 3. Each block gets a label: body, heading, summary, sidebar, pull quote, figure, caption, table,
//    footnote, header/footer, margin note, front matter, back matter.
// 4. Reading order: body and headings column by column within bands split by full-width
//    headings; everything else is placed after the body block it sits under, never inside it.
//
// Output lines: { s, x, end, y, h, label, kind, block, top, marks?, solo? } where `kind` is the
// skip kind for anything that isn't read (aside for sidebars, so they can move to the end of the
// section), `top` marks the first line of a body block (a paragraph may continue across it), and
// `marks` holds heading markers for the outline.
import { head } from './text.js';

const words = s => s.match(/\p{L}{2,}/gu) || [];
const tokens = s => s.split(/\s+/).filter(Boolean);
const median = a => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
const wordy = w => /^[\p{L}][\p{L}'’-]*[.,;:!?)"”]*$/u.test(w) && /[aeiouy]/i.test(w) && w.replace(/[^\p{L}]/gu, '').length >= 2;
const NUM = /^[(\-–$€£]*[\d.,]+[%)]*$/;

// The OCR text layer Tesseract-style tools write: one invisible "GlyphLessFont", reported by
// pdf.js with ascent 1 and no descent.
export function isOcrText(styles) {
  const v = Object.values(styles || {});
  return v.length > 0 && v.every(s => s.ascent === 1 && Math.abs(s.descent || 0) < 0.01);
}

// ---------- 1. blocks ----------
// Pieces of one line split at a wide gap (justified text, a run-in subhead) join up when the lines
// just above or below have text across the gap: a column gutter is empty above and below too.
export function joinRows(frags) {
  const rows = [];
  for (const f of [...frags].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(r.y - f.y) < Math.min(r.h, f.h) * 0.45) r.fs.push(f); else rows.push({ y: f.y, h: f.h, fs: [f] });
  }
  const covers = (r, x) => r && r.fs.some(f => f.x < x - 1 && f.end > x + 1);
  const out = [];
  rows.forEach((r, i) => {
    const fs = r.fs.sort((a, b) => a.x - b.x);
    const near = [rows[i - 1], rows[i + 1]].filter(o => o && Math.abs(o.y - r.y) < r.h * 4);
    const wide = [-3, -2, -1, 1, 2, 3].map(k => rows[i + k]).filter(o => o && Math.abs(o.y - r.y) < r.h * 6);
    // A gutter: a nearby line with text on both sides of x and nothing across it.
    // (Lines there end near the left piece's end and start near the right piece's start.)
    const gutter = (o, x, a, b) => !covers(o, x) && o.fs.some(g => g.end <= x && g.end >= a.end - a.h * 6) && o.fs.some(g => g.x >= x && g.x <= b.x + b.h * 1.5);
    let cur = null;
    for (const f of fs) {
      const hh = Math.max(f.h, cur ? cur.h : 0), gap = cur ? f.x - cur.end : Infinity;
      const mid = cur ? (cur.end + f.x) / 2 : 0;
      const join = cur && gap < hh * 4 && Math.abs(f.h - cur.h) <= 2 && !wide.some(o => gutter(o, mid, cur, f)) && (near.some(o => covers(o, mid)) || gap < hh * 2.5);
      if (join) { cur.s += ' ' + f.s; cur.end = Math.max(cur.end, f.end); cur.h = Math.max(cur.h, f.h); }
      else { cur = { ...f }; out.push(cur); }
    }
  });
  return out;
}

export function buildBlocks(frags) {
  const fr = joinRows(frags).sort((a, b) => b.y - a.y || a.x - b.x);
  const blocks = [];
  // Same line height, give or take OCR's jitter; within a steady line pitch more jitter is fine.
  const hOk = (B, h, dy) => Math.abs(h - B.medH) <= Math.max(1.6, B.medH * 0.16)
    || (dy && B.lines.length >= 2 && Math.abs(dy - (B.lines[B.lines.length - 2].y - B.lines[B.lines.length - 1].y)) <= 1.5 && Math.abs(h - B.medH) <= 3);
  const add = (B, f) => {
    const L = B.lines[B.lines.length - 1];
    if (L && Math.abs(L.y - f.y) < Math.max(L.h, f.h) * 0.4) { L.frags.push(f); L.end = Math.max(L.end, f.end); L.x = Math.min(L.x, f.x); }
    else B.lines.push({ y: f.y, h: f.h, x: f.x, end: f.end, frags: [f] });
    B.x0 = Math.min(B.x0, f.x); B.x1 = Math.max(B.x1, f.end);
    B.medH = median(B.lines.map(l => l.h));
  };
  for (const f of fr) {
    const w = f.end - f.x;
    let best = null, score = -Infinity;
    for (const B of blocks) {
      const L = B.lines[B.lines.length - 1], hh = Math.max(L.h, f.h);
      if (Math.abs(L.y - f.y) < hh * 0.4) {
        // The rest of a justified line, split at a wide word gap.
        if (B.lines.length > 1 && f.x >= L.end - 1 && f.x - L.end < hh * 4 && f.end <= B.x1 + hh * 1.5 && hOk(B, f.h)) { const s = 1000 - (f.x - L.end); if (s > score) { score = s; best = B; } }
        continue;
      }
      const dy = L.y - f.y;
      // Lines of a noisy scan: OCR line heights wander, but a full-width line right under another
      // with the same left edge and width is the same text.
      const twin = Math.abs(f.x - L.x) <= 4 && w >= 200 && Math.abs(w - (L.end - L.x)) <= w * 0.06 && dy >= 9 && dy <= 22 && Math.abs(f.h - B.medH) <= 5;
      if (dy < hh * 0.6 || dy > hh * 2.3 || !(hOk(B, f.h, dy) || twin)) continue;
      const bw = B.x1 - B.x0, ov = Math.min(f.end, B.x1) - Math.max(f.x, B.x0);
      if (ov < Math.min(w, bw) * 0.5 || f.x < B.x0 - hh * 1.5) continue;
      if (B.lines.length >= 2 && f.end > B.x1 + hh * 3) continue;
      // A line much wider than a one-line block above it (a heading over a column) starts anew.
      if (B.lines.length === 1 && w > bw * 1.6 && (bw < 120 || w > bw * 1.8)) continue;
      const s = -dy - Math.abs(f.x - B.x0) * 0.3;
      if (s > score) { score = s; best = B; }
    }
    if (best) add(best, f);
    else { const B = { lines: [], x0: f.x, x1: f.end, medH: f.h }; add(B, f); blocks.push(B); }
  }
  // A one-line block on the baseline of a longer block's line, just right of it and inside its
  // width, is the rest of that line (the first line of a justified block, split).
  for (let i = blocks.length - 1; i >= 0; i--) {
    const A = blocks[i];
    if (A.lines.length !== 1) continue;
    const f = A.lines[0];
    const B = blocks.find(B => B !== A && B.lines.length >= 2 && f.x >= B.x0 && f.end <= B.x1 + f.h * 1.5 && hOk(B, f.h)
      && B.lines.some(L => Math.abs(L.y - f.y) < Math.max(L.h, f.h) * 0.4 && f.x >= L.end - 1 && f.x - L.end < f.h * 4));
    if (!B) continue;
    const L = B.lines.find(L => Math.abs(L.y - f.y) < Math.max(L.h, f.h) * 0.4);
    L.frags.push(...f.frags); L.end = Math.max(L.end, f.end);
    blocks.splice(i, 1);
  }
  return blocks.map(finish);
}

function finish(B) {
  for (const L of B.lines) {
    L.frags.sort((a, b) => a.x - b.x);
    L.s = L.frags.map(f => f.s).join(' ').replace(/\s+/g, ' ').trim();
    L.cells = L.frags.length;
  }
  B.lines.sort((a, b) => b.y - a.y);
  const ls = B.lines;
  B.top = Math.max(...ls.map(l => l.y + l.h)); B.bottom = Math.min(...ls.map(l => l.y - l.h * 0.25));
  B.w = B.x1 - B.x0;
  B.pitch = ls.length > 1 ? median(ls.slice(1).map((l, i) => ls[i].y - l.y)) : 0;
  B.text = ls.map(l => l.s).join('\n');
  const t = tokens(B.text);
  B.nTok = t.length;
  B.wordShare = t.length ? t.filter(wordy).length / t.length : 0;
  B.numShare = t.length ? t.filter(x => NUM.test(x)).length / t.length : 0;
  B.tokPerLine = t.length / ls.length;
  return B;
}

// ---------- 2. the body ----------
// Body line height and column width: the most common among multi-line blocks of real words,
// weighted by characters.
export function bodyStats(pages) {
  const cand = pages.flat().filter(B => B.lines.length >= 3 && B.wordShare > 0.7);
  const tally = (key) => { const m = new Map(); for (const B of cand) { const k = key(B); m.set(k, (m.get(k) || 0) + B.text.length); } return [...m].sort((a, b) => b[1] - a[1]); };
  const h = tally(B => Math.round(B.medH))[0]?.[0] || 10;
  const near = cand.filter(B => Math.abs(B.medH - h) <= 1);
  const m = new Map();
  for (const B of near) { const k = Math.round(B.w / 6) * 6; m.set(k, (m.get(k) || 0) + B.text.length); }
  const w = [...m].sort((a, b) => b[1] - a[1])[0]?.[0] || 400;
  const pitch = median(near.filter(B => Math.abs(B.w - w) < w * 0.08).map(B => B.pitch).filter(Boolean)) || h * 1.3;
  // How much OCR line heights wander in body text (a few scans are very noisy).
  const ls = near.filter(B => Math.abs(B.w - w) < w * 0.08).flatMap(B => B.lines);
  const noise = ls.length ? ls.filter(l => Math.abs(l.h - h) >= 2).length / ls.length : 0;
  return { h, w, pitch, noise };
}

// ---------- 3. labels ----------
const CAPTION = /^(figure|fig\.|table|exhibit|chart|graph|plate|illustration|map|interactive illustration)\s*([0-9]+[a-z]?|[ivxlc]+\b|[A-Z]\b)/i;
const SOURCE = /^(sources?|notes?)\s*:|^(\S\s+)?interactive illustration\b/i;
const BACK = /^(\d+\s+)?(notes|endnotes|references|bibliography|key terms|further reading|suggested readings?|index|glossary|works cited)\.?$/i;
const FRONT = /\breprint\s*[\w#]*\d{4,}|included with this (full-text )?article|\btable of contents\b|^contents$|all rights reserved|copyright|©|\bisbn\b/im;
const CONTACT = /\b(to order|reprints?\b|subscriptions?|customer service|1[-–.]?800|fax|phone|e-?mail|www\.|\.com\b|\.org\b|harvard business (school )?publishing|permissions?)\b/gi;
const SUMMARY = /\bthe idea in (brief|practice)\b/i;
const ROMAN_HEAD = /^(?:[IVXL|l1]{1,4}|[il]{2,3}|\d+(?:\.\d+)*)\s*[.)]\s+\p{Lu}/u;
const NUM_HEAD = /^\d+(?:\.\d+)+\s+\S/;
const FOOT = /^(\d{1,2}|[*†‡§©¢»a-e])\s+\p{Lu}/u;
// The top of the lowest block that isn't a running footer.
const lowest = bs => Math.min(...bs.filter(B => !(B.edge && B.nTok <= 8)).map(B => B.top));

// Shingles of three words: how much of a block repeats text found elsewhere (pull quotes do).
const shingles = s => { const w = (s.toLowerCase().match(/\p{L}+/gu) || []); const out = new Set(); for (let i = 0; i + 2 < w.length; i++) out.add(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]); return out; };

export function labelBlocks(pages, stats) {
  const { h: bh, w: bw } = stats;
  const all = pages.flat();
  const n = pages.length;
  const isBodyShape = B => Math.abs(B.medH - bh) <= 1.2 && B.wordShare > 0.6;
  const bodyCols = B => isBodyShape(B) && B.lines.length >= 3 && Math.abs(B.w - bw) <= bw * 0.08;
  // Repeated header/footer text across pages (letters only, so page numbers don't matter).
  const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
  const edgeCount = new Map();
  pages.forEach(bs => {
    if (!bs.length) return;
    const top = Math.max(...bs.map(B => B.top)), bottom = Math.min(...bs.map(B => B.bottom));
    for (const B of bs) { B.edge = B.lines.length <= 2 && (B.top >= top - 30 || B.bottom <= bottom + 30); }
    new Set(bs.filter(B => B.edge).map(B => norm(B.text)).filter(k => k.length >= 4)).forEach(k => edgeCount.set(k, (edgeCount.get(k) || 0) + 1));
  });
  // Body text of the whole document, for spotting pull quotes.
  const bodyShingles = new Set(all.filter(bodyCols).flatMap(B => [...shingles(B.text)]));

  // Pages: front matter (a cover or contents page near the start), summary pages, back matter.
  const pageText = bs => bs.map(B => B.text).join('\n');
  const bodyWords = bs => bs.filter(bodyCols).reduce((s, B) => s + B.nTok, 0);
  const pageKind = pages.map((bs, i) => {
    const t = pageText(bs);
    const longWords = bs.filter(B => B.lines.length >= 4 && B.wordShare > 0.7).reduce((s, B) => s + B.nTok, 0);
    if (i < 3 && FRONT.test(t) && bodyWords(bs) < 250 && longWords < 150) return 'front';
    if (i < 3 && SUMMARY.test(t)) return 'summary';
    // An exhibit page: an "Exhibit N" title and next to no body text.
    if (bs.some(B => /^(exhibit|figure|table)\s*[\dIl|]+\b/i.test(B.lines[0].s)) && bodyWords(bs) < 120) return 'exhibit';
    if (i >= n * 0.6 && (t.match(CONTACT) || []).length >= 4 && bodyWords(bs) < 400) return 'back';
    return '';
  });
  // Case studies put their exhibits together at the end: once an exhibit page starts that run,
  // every later page with an "Exhibit N" title is an exhibit too, even one with long notes.
  const firstEx = pageKind.findIndex((k, i) => k === 'exhibit' && i >= n * 0.5);
  if (firstEx >= 0) for (let i = firstEx + 1; i < n; i++) if (!pageKind[i] && pages[i].some(B => /^(exhibit|figure|table)\s*[\dIl|]+\b/i.test(B.lines[0].s))) pageKind[i] = 'exhibit';
  // Once the back matter starts, the pages after it are back matter too.
  for (let i = 1; i < n; i++) if (pageKind[i - 1] === 'back' && !pageKind[i]) pageKind[i] = 'back';
  // The cover: the first page, when the next pages are front matter or a summary and it has no body.
  if (n > 2 && !pageKind[0] && bodyWords(pages[0]) < 120) pageKind[0] = 'front';

  pages.forEach((bs, pi) => {
    for (const B of bs) B.label = null;
    const pk = pageKind[pi];
    for (const B of bs) {
      const t = B.text, first = B.lines[0].s;
      if (pk === 'front') { B.label = 'front matter'; continue; }
      // Running headers, footers and page numbers.
      // A running header word (a logo, the case name) also shows up away from the edge on page one.
      if (B.nTok <= 2 && B.lines.length === 1 && edgeCount.get(norm(t)) >= 3 && !/[.!?\d]$/.test(t.trim()) && !/\d/.test(t)) { B.label = 'header/footer'; continue; }
      if (B.edge && ((edgeCount.get(norm(t)) >= 3 && B.medH < bh * 1.4) || /^(page\s*)?\d{1,4}$/i.test(t.trim()) || (B.nTok <= 8 && B.medH <= bh + 0.5 && !/[.!?]$/.test(t.trim()) && !bodyCols(B)))) { B.label = 'header/footer'; continue; }
      if (pk === 'back') { B.label = 'back matter'; continue; }
      if (pk === 'summary') { B.label = 'summary'; continue; }
      if (pk === 'exhibit') { B.label = CAPTION.test(first) || SOURCE.test(first) ? 'caption' : B.numShare >= 0.3 ? 'table' : 'figure'; continue; }
      if (pi < 2 && FRONT.test(t) && B.nTok < 80) { B.label = 'front matter'; continue; }
      if (CAPTION.test(first) && B.lines.length <= 4 && !bodyCols(B)) { B.label = 'caption'; continue; }
      if (SOURCE.test(first) && !bodyCols(B)) { B.label = 'caption'; continue; }
      // Big type: a heading, or a pull quote when it repeats the body.
      if (B.medH >= bh * 1.15 && B.lines.length <= 8 && B.wordShare > 0.5) {
        const sh = shingles(t);
        const rep = sh.size ? [...sh].filter(x => bodyShingles.has(x)).length / sh.size : 0;
        const headish = NUM_HEAD.test(first) || ROMAN_HEAD.test(first) || (B.lines.length === 1 && B.nTok <= 10);
        if (rep >= 0.5 && sh.size >= 3 && !headish) { B.label = 'pull quote'; continue; }
        if (B.lines.length <= 3 && B.nTok <= 16 && !/[.,;]$/.test(t.trim())) { B.label = 'heading'; continue; }
        if (B.lines.length <= 8) { B.label = 'pull quote'; continue; }
      }
      // Numbered headings ("2.1.1 Willingness to Pay", "1 INTRODUCTION"), short lines set apart.
      if (B.lines.length <= 2 && B.nTok <= 16 && (NUM_HEAD.test(first) || ROMAN_HEAD.test(first) || /^\d{1,2}\s+\p{Lu}{3,}/u.test(first)) && !/[.]$/.test(t.trim()) && B.medH >= bh - 1) { B.label = 'heading'; continue; }
      // Chart and diagram text: few tokens per line, few real words, or mostly numbers.
      if (B.numShare >= 0.5 && B.lines.length >= 2) { B.label = 'table'; continue; }
      if (B.wordShare < 0.5 || (B.tokPerLine < 2.6 && !bodyCols(B) && !(B.lines.length === 1 && B.nTok <= 12 && isBodyShape(B)))) { B.label = 'figure'; continue; }
      // A footnote: the lowest text on the page, set apart, starting with a note marker.
      if (B.lines.length <= 6 && FOOT.test(first) && B.top <= lowest(bs) + 2) { B.label = 'footnote'; continue; }
      if (bodyCols(B) || (isBodyShape(B) && B.w <= bw * 1.08 && B.w >= bw * 0.55)) { B.label = 'body'; continue; }
      // Smaller type in several lines: footnotes at the foot of the page, else a sidebar.
      if (B.medH < bh - 1 && B.lines.length >= 1) {
        const low = B.top < Math.min(...bs.map(x => x.top)) + 160;
        if (low && /^(\d{1,3}|[*†‡§])[\s.)]/.test(first) && B.lines.length <= 6) { B.label = 'footnote'; continue; }
        // The lowest text on the page, across the whole text width: notes, whatever OCR made of the marker.
        if (B.top <= lowest(bs) + 2 && B.w >= bw * 0.8 && B.lines.length <= 12) { B.label = 'footnote'; continue; }
        B.label = B.lines.length >= 3 ? 'sidebar' : 'caption';
        continue;
      }
      if (isBodyShape(B)) { B.label = B.lines.length <= 2 && B.nTok <= 14 && !/[.!?:;,]$/.test(t.trim()) && B.w < bw * 0.85 ? 'heading' : 'body'; continue; }
      B.label = B.lines.length >= 3 ? 'sidebar' : 'caption';
    }
    // Margin notes: outside the body columns (an author bio), short.
    const cols = bs.filter(B => B.label === "body" && B.lines.length >= 3);
    if (cols.length) {
      const lo = Math.min(...cols.map(B => B.x0)), hi = Math.max(...cols.map(B => B.x1));
      for (const B of bs) if (['sidebar', 'caption'].includes(B.label) && (B.x1 <= lo + 4 || B.x0 >= hi - 4) && B.lines.length <= 10 && !bs.some(o => o !== B && o.label === 'sidebar' && o.x0 > B.x1 && Math.abs(o.top - B.top) < 20)) B.label = 'margin note';
    }
    // Sidebar zones: a big title over smaller type. Everything under the title that starts within
    // its width, and the columns beside those on the same line, is the sidebar.
    for (const T of pk ? [] : bs) {
      if (T.medH < bh * 1.4 || T.lines.length > 3 || T.label === 'header/footer') continue;
      const under = bs.filter(o => o !== T && o.top <= T.bottom + 2 && T.bottom - o.top < bh * 4 && o.x0 >= T.x0 - 20 && o.x0 <= T.x1 && o.medH < bh - 0.5 && o.lines.length >= 3);
      if (!under.length) continue;
      const zone = new Set([T, ...under]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const o of bs) {
          if (zone.has(o) || o.top > T.bottom + 2 || o.label === 'header/footer') continue;
          const beside = [...zone].some(m => m !== T && Math.abs(m.top - o.top) <= 14 && Math.abs(m.medH - o.medH) <= 1.5);
          const below = [...zone].some(m => m !== T && o.top <= m.bottom + 2 && m.bottom - o.top < bh * 3 && o.x0 >= m.x0 - 12 && o.x0 <= m.x1 && !(o.medH >= bh - 0.5 && Math.abs(o.w - bw) <= bw * 0.05 && o.lines.length > 6));
          if (beside || below) { zone.add(o); grew = true; }
        }
      }
      for (const o of zone) if (!['figure', 'table'].includes(o.label)) o.label = 'sidebar';
    }
    // Boxed sidebars in single-column text: a centered title, then text inset from the column on
    // both sides.
    const bodyBs = bs.filter(B => B.label === "body" && B.lines.length >= 3);
    if (!pk && bodyBs.length) {
      const c0 = Math.min(...bodyBs.map(B => B.x0)), c1 = Math.max(...bodyBs.map(B => B.x1)), mid = (c0 + c1) / 2;
      const down = [...bs].filter(B => B.label !== 'header/footer').sort((a, b) => b.top - a.top);
      down.forEach((T, i) => {
        if (T.label !== "heading" || T.x0 < c0 + 30 || Math.abs((T.x0 + T.x1) / 2 - mid) > 25) return;
        const box = [];
        for (const o of down.slice(i + 1)) {
          if (o.x0 >= c0 + 12 && o.x1 <= c1 - 12 && o.label !== 'heading') box.push(o); else break;
        }
        if (box.reduce((n, o) => n + o.lines.length, 0) < 4) return;
        for (const o of [T, ...box]) o.label = 'sidebar';
      });
    }
    // Exhibit zones: a big title with chart labels under it. What's under the title is the
    // exhibit: its explanatory text is a caption, the rest figure.
    for (const T of pk ? [] : bs) {
      if (!['heading', 'caption', 'pull quote'].includes(T.label) || T.medH < bh * 1.25 || T.lines.length > 3) continue;
      const zone = bs.filter(o => o !== T && o.top <= T.bottom + 2 && o.x0 >= T.x0 - 40 && o.label !== 'header/footer' && o.label !== 'sidebar' && !(o.label === 'body' && o.lines.length > 12));
      if (zone.filter(o => o.label === 'figure').length < 3) continue;
      T.label = 'caption';
      for (const o of zone) o.label = o.lines.length >= 2 && o.wordShare > 0.75 && o.tokPerLine >= 5 ? 'caption' : 'figure';
    }
    // Lines of body text whose OCR height strays (a noisy scan): full column width, wordy, not
    // repeating other text, right above or below body text in the same column.
    for (const B of stats.noise > 0.12 ? bs : []) {
      if (!['pull quote', 'caption', 'figure', 'heading'].includes(B.label) || B.lines.length > 8 || B.wordShare < 0.7 || Math.abs(B.medH - bh) > 3) continue;
      // (Or a paragraph's short last line, left-aligned under body text.)
      const caps = (B.text.match(/\p{Lu}/gu) || []).length / Math.max(1, (B.text.match(/\p{L}/gu) || []).length);
      if (caps > 0.7) continue;
      const lastLine = B.label !== 'heading' && B.lines.length <= 2 && bs.some(o => o.label === 'body' && Math.abs(o.x0 - B.x0) <= 4 && o.bottom >= B.top - 2 && o.bottom - B.top < stats.pitch * 1.6);
      if ((!lastLine && B.w < bw * 0.92) || B.w > bw * 1.1 || CAPTION.test(B.lines[0].s) || SOURCE.test(B.lines[0].s)) continue;
      const sh = shingles(B.text);
      if (sh.size >= 3 && [...sh].filter(x => bodyShingles.has(x)).length / sh.size >= 0.5) continue;
      const gap = stats.pitch * 2.5;
      if (bs.some(o => o !== B && o.label === 'body' && Math.abs(o.x0 - B.x0) < 25 && ((o.top <= B.bottom + 2 && B.bottom - o.top < gap) || (B.top <= o.bottom + 2 && o.bottom - B.top < gap)))) B.label = 'body';
    }
    // A heading introduces text: something read (or a sidebar) just under it, in its columns, or it
    // is the title at the top of the page. Otherwise big text is a chart label.
    const heads = bs.filter(B => B.label === 'heading');
    const topY = Math.max(...bs.filter(o => o.label !== 'header/footer').map(o => o.top));
    const valid = new Set(heads.filter(B => B.top >= topY - 2 || NUM_HEAD.test(B.text) || ROMAN_HEAD.test(B.text) || /^\d+\s+\p{Lu}/u.test(B.text)));
    const over = (B, o) => o !== B && o.top <= B.bottom + 4 && B.bottom - o.top < bh * 6 && o.x0 < B.x1 && o.x1 > B.x0;
    for (let grew = true; grew;) {
      grew = false;
      for (const B of heads) if (!valid.has(B) && bs.some(o => over(B, o) && (['body', 'summary', 'sidebar'].includes(o.label) || valid.has(o)))) { valid.add(B); grew = true; }
    }
    for (const B of heads) if (!valid.has(B)) B.label = 'figure';
    for (const B of heads) {
      const tk = tokens(B.text);
      // OCR garbage (white text on a colored banner comes out as 'yaw Xe aU ei'): not read.
      if ((tk.length >= 3 && tk.filter(t => t.length <= 2).length / tk.length > 0.5) || (B.text.match(/\p{L}/gu) || []).length < 4) B.label = 'figure';
      // A quote's attribution ('— Reed Hastings') is part of the quote.
      else if (/^[—–-]\s*\p{Lu}/u.test(B.text)) B.label = 'body';
    }
    // Sidebar titles: a heading right above a sidebar, over the same columns.
    for (const B of bs) {
      if (B.label !== 'heading') continue;
      const under = bs.find(o => o.label === 'sidebar' && o.top <= B.bottom + 2 && B.bottom - o.top < bh * 4 && o.x0 >= B.x0 - 20 && o.x0 <= B.x1);
      if (under) B.label = 'sidebar';
    }
    // Captions next to a figure: short non-body blocks touching a figure.
    for (const B of bs) {
      if (B.label !== 'caption' && B.label !== 'sidebar') continue;
      if (B.lines.length > 8) continue;
      const near = bs.some(o => o.label === 'figure' && Math.min(Math.abs(o.top - B.bottom), Math.abs(B.top - o.bottom)) < bh * 3);
      if (near) B.label = 'caption';
    }
  });

  // The first page with body text: what sits above its title (logos, case numbers, authors'
  // names) is front matter.
  const firstBody = pages.findIndex(bs => bs.some(B => B.label === 'body'));
  if (firstBody >= 0) {
    const bs = pages[firstBody];
    const title = bs.filter(B => B.label === 'heading' && B.medH >= bh * 1.4).sort((a, b) => b.top - a.top)[0];
    if (title) for (const B of bs) if (B !== title && B.bottom > title.top - 2 && B.label !== 'header/footer') B.label = 'front matter';
  }
  // Back matter: from a "Notes", "References", "Key Terms" or "Index" heading in the second half
  // to the end, and the last pages' contact and ordering blocks.
  let back = false;
  pages.forEach((bs, pi) => {
    for (const B of order(bs, stats)) {
      if (!back && pi >= n * 0.5 && B.lines.length <= 2 && BACK.test(B.text.replace(/\s+/g, ' ').trim())) back = true;
      if (back && B.label !== 'header/footer') B.label = 'back matter';
      else if (pi >= n * 0.6 && B.label !== 'header/footer' && (B.text.match(CONTACT) || []).length >= 2 && B.nTok < 120) B.label = 'back matter';
    }
  });
  return pageKind;
}

// ---------- 4. reading order ----------
// All of a page's blocks in reading order: bands separated by blocks wider than a body column
// (a title, a full-width sidebar); within a band, columns left to right, each top to bottom.
export function order(bs, stats) {
  const wide = B => B.w > stats.w * 1.35;
  const sorted = [...bs].sort((a, b) => b.top - a.top);
  const out = [];
  let band = [];
  const flush = () => {
    // Columns: cluster by left edge, then read each top to bottom.
    const cols = [];
    for (const B of [...band].sort((a, b) => a.x0 - b.x0)) {
      const c = cols.find(c => B.x0 < c.x1 - 8 && B.x1 > c.x0 + 8 && Math.abs(B.x0 - c.x0) < stats.w * 0.5);
      if (c) { c.bs.push(B); c.x1 = Math.max(c.x1, B.x1); } else cols.push({ x0: B.x0, x1: B.x1, bs: [B] });
    }
    for (const c of cols.sort((a, b) => a.x0 - b.x0)) out.push(...c.bs.sort((a, b) => b.top - a.top));
    band = [];
  };
  for (const B of sorted) {
    if (wide(B) && B.lines.length <= 3 && !band.some(o => o.bottom < B.top && o.top > B.bottom)) { flush(); out.push(B); continue; }
    band.push(B);
  }
  flush();
  return out;
}

const READ = new Set(['body', 'heading', 'summary']);
const KIND = { 'header/footer': 'header', figure: 'figure', caption: 'caption', table: 'table', footnote: 'footnote', sidebar: 'aside', 'pull quote': 'pullquote', 'margin note': 'margin', 'front matter': 'front', 'back matter': 'back' };

// The whole pipeline: per page fragments -> per page lines in reading order, labeled.
export function blockLayout(pagesFrags) {
  const pages = pagesFrags.map(buildBlocks);
  const stats = bodyStats(pages);
  pages.forEach(bs => splitHeads(bs, stats));
  pages.forEach(bs => dropCaps(bs, stats));
  const kinds = labelBlocks(pages, stats);
  // The article's last lines can run onto a back-matter page: a leading block there that carries
  // on a sentence left open is body.
  kinds.forEach((k, i) => {
    if (k !== 'back' || !i || kinds[i - 1] === 'back') return;
    const prev = order(pages[i - 1], stats).filter(B => READ.has(B.label)).pop();
    const B = order(pages[i], stats).find(B => B.label === 'back matter' && !B.edge);
    if (prev && B && !/[.!?"”]$/.test(prev.lines[prev.lines.length - 1].s.trim()) && /^\p{Ll}/u.test(B.lines[0].s)) B.label = 'body';
  });
  let id = 0, summaryDone = false, afterSummary = false, prevHead = null;
  const out = pages.map(bs => {
    const ordered = order(bs, stats);
    // Read blocks in order; each other block goes right after the read block before it in the
    // page's natural order, so it never splits a body block.
    const lines = [];
    for (const B of ordered) {
      B.id = ++id;
      const kind = KIND[B.label];
      B.lines.forEach((L, k) => {
        const x = { s: L.s, x: L.x, end: L.end, y: L.y, h: L.h, cells: L.cells, label: B.label, block: B.id };
        if (kind) x.kind = kind;
        if (k === 0) x.top = true;
        lines.push(x);
      });
      const first = lines[lines.length - B.lines.length];
      if (B.label === 'summary' && !summaryDone) { summaryDone = true; first.marks = [head('Summary', 1)]; first.chapter = true; }
      else if (B.label === 'heading') {
        if (summaryDone && !afterSummary) first.chapter = true;
        const text = B.lines.map(l => l.s).join(' ');
        // A heading's second line found as its own block: one outline entry.
        if (prevHead && prevHead.page === bs && B.top >= prevHead.B.bottom - B.medH * 2.2 && B.top < prevHead.B.top - B.medH * 0.5 && !/[.:]$/.test(prevHead.mark.head)) prevHead.mark.head = head(prevHead.mark.head + ' ' + text).head;
        else first.marks = [head(text, B.medH >= stats.h * 1.6 ? 1 : 2)];
        prevHead = { B, page: bs, mark: first.marks ? first.marks[0] : prevHead.mark };
        B.lines.forEach((x, k) => { const l = lines[lines.length - B.lines.length + k]; l.solo = true; if (k) l.cont = true; });
      }
      if (B.label !== 'heading' && READ.has(B.label)) prevHead = null;
      if (READ.has(B.label) && B.label !== 'summary' && summaryDone) afterSummary = true;
    }
    return lines;
  });
  return { pages: out, stats };
}

// A section heading OCR'd onto the top of a body block ("I. Operational Effectiveness Is Not
// Strategy" then the body): split it off as its own one-line block.
function splitHeads(bs, stats) {
  for (let i = 0; i < bs.length; i++) {
    const B = bs[i];
    if (B.lines.length < 2) continue;
    const L = B.lines[0];
    if (!ROMAN_HEAD.test(L.s) && !NUM_HEAD.test(L.s)) continue;
    if (/[.,;:]$/.test(L.s) || tokens(L.s).length > 14) continue;
    // A heading that wraps: a short capitalized next line, the two together still heading-length.
    let n = 1;
    const L2 = B.lines[1];
    if (L2 && B.lines.length > 2 && /^\p{Lu}/u.test(L2.s) && !/[.,;:]$/.test(L2.s) && tokens(L2.s).length <= 5 && tokens(L.s + ' ' + L2.s).length <= 14 && (L2.end < B.x1 - (B.x1 - B.x0) * 0.25 || (L2.h >= L.h - 0.5 && L.h >= median(B.lines.slice(2).map(l => l.h)) + 0.8))) n = 2;
    const H = finish({ lines: B.lines.slice(0, n), x0: L.x, x1: Math.max(...B.lines.slice(0, n).map(l => l.end)), medH: L.h });
    const rest = finish({ lines: B.lines.slice(n), x0: B.x0, x1: B.x1, medH: median(B.lines.slice(n).map(l => l.h)) });
    rest.x0 = Math.min(...rest.lines.map(l => l.x)); rest.x1 = Math.max(...rest.lines.map(l => l.end)); finish(rest);
    bs.splice(i, 1, H, rest);
  }
}

// A drop cap: one big letter beside the first line of a body block that starts in lower case.
function dropCaps(bs, stats) {
  for (let i = bs.length - 1; i >= 0; i--) {
    const D = bs[i];
    if (D.lines.length !== 1 || !/^\p{Lu}$/u.test(D.text.trim()) || D.medH < stats.h * 1.8) continue;
    const B = bs.find(o => o !== D && o.lines.length >= 2 && o.x0 > D.x0 && o.x0 - D.x1 < stats.h * 2 && o.top <= D.top + stats.h && o.top >= D.bottom && /^\p{Ll}/u.test(o.lines[0].s));
    if (!B) continue;
    B.lines[0].s = D.text.trim() + B.lines[0].s;
    finish(B);
    bs.splice(i, 1);
  }
}
