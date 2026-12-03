// Text cleanup and sentence splitting shared by every importer.

export const DEFAULT_CLEANUP = { cite: true, foot: true, url: true, head: true, refs: true };

export function clean(t, o) {
  t = t.replace(/­/g, '').replace(/[¹²³⁰-⁹]+/g, '');
  if (o.url) t = t.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, 'link');
  if (o.cite) {
    // (Author, 2019), (Smith & Lee, 2019a; Porter, 1985), (see Jones 2001, p. 4)
    t = t.replace(/\s?\((?=[^()]{0,160}\))[^()]*?\b(1[5-9]|20)\d{2}[a-z]?\b[^()]*?\)/g, '');
    // [12], [3, 4], [5-9]
    t = t.replace(/\s?\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '');
  }
  // Footnote numbers glued to a word or punctuation: "trade-offs.12"
  if (o.foot) t = t.replace(/([a-z’”"'.,;:)])(\d{1,3})(?=[\s,;.]|$)/g, '$1');
  return t.replace(/\s+([.,;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

export function finishParas(ps, o) {
  const out = [];
  for (const p of ps) {
    if (p === CHAPTER || isHead(p)) { out.push(p); continue; }
    if (o.refs && /^(references|bibliography|works cited|literature cited)\.?$/i.test(p.trim()) && out.length > 3) break;
    const c = clean(p, o);
    if (c && /[\p{L}\p{N}]/u.test(c)) out.push(c);
  }
  return out;
}

const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;

export function sentences(p) {
  const raw = seg
    ? [...seg.segment(p)].map(x => x.segment.trim())
    : (p.match(/[^.!?]+[.!?]+["”')\]]*|[^.!?]+$/g) || [p]).map(x => x.trim());
  const out = [];
  for (let x of raw.filter(Boolean)) {
    // Glue tiny fragments ("e.g. this") back onto the previous sentence.
    if (out.length && x.split(/\s+/).length < 3 && !/^[A-Z]/.test(x)) { out[out.length - 1] += ' ' + x; continue; }
    // Very long sentences are split so voices don't stall and highlighting stays useful.
    while (x.length > 300) {
      let k = x.lastIndexOf('; ', 260);
      if (k < 120) k = x.lastIndexOf(', ', 260);
      if (k < 120) k = x.indexOf(' ', 240);
      if (k < 0) break;
      out.push(x.slice(0, k + 1).trim());
      x = x.slice(k + 1).trim();
    }
    out.push(x);
  }
  return out;
}

export function textToParas(raw) {
  raw = raw.replace(/\r/g, '');
  const ps = /\n\s*\n/.test(raw) ? raw.split(/\n\s*\n/) : raw.split(/\n/);
  return ps.map(p => p.replace(/-\n(?=[a-z])/g, '').replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
}

// Paragraphs from HTML. h1 to h3 also get a heading marker (for the outline) unless
// `heads` is false. `anchors` (element ids) maps each id to the paragraph index it starts at,
// returned as the array's `anchors` property (used for EPUB tables of contents).
export function htmlParas(d, { heads = true, anchors = null } = {}) {
  if (typeof d === 'string') d = new DOMParser().parseFromString(d, 'text/html');
  d.querySelectorAll('script,style,nav,footer,aside,noscript,figure figcaption,form,button').forEach(e => e.remove());
  const els = [...d.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre')].filter(e => !e.querySelector('p,li'));
  const out = [], at = [];
  for (const e of els) {
    const t = e.textContent.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    at.push([e, out.length]);
    if (heads && /^H[1-3]$/.test(e.tagName) && t.length <= 160) out.push(head(t, +e.tagName[1]));
    out.push(t);
  }
  const ps = out.length ? out : textToParas(d.body ? d.body.textContent : '');
  if (anchors && anchors.size) {
    ps.anchors = new Map();
    for (const id of anchors) {
      const el = d.getElementById(id);
      if (!el) continue;
      // The first paragraph at or after the element.
      const hit = at.find(([e]) => e === el || el.contains(e) || (el.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING));
      ps.anchors.set(id, hit ? hit[1] : out.length);
    }
  }
  return ps;
}

// A heading marker: an entry for the outline, placed just before the paragraph it names.
export const head = (title, level = 1) => ({ head: String(title).replace(/\s+/g, ' ').trim().slice(0, 160), level });
export const isHead = p => !!p && typeof p === 'object' && 'head' in p;

// Importers put this paragraph where a new chapter starts (e.g. each EPUB section).
export const CHAPTER = '\u27e6chapter\u27e7';

// Turn cleaned paragraphs into the stored shape: an array of sentence arrays, the sentence
// index where each chapter starts, and the outline: [{ title, level, sentence }].
export function toReading(title, paras) {
  const p = [], chapters = [], marks = [];
  let n = 0, pendingChapter = false, pendingHeads = [];
  for (const para of paras) {
    if (para === CHAPTER) { pendingChapter = true; continue; }
    if (isHead(para)) { if (para.head) pendingHeads.push(para); continue; }
    const s = sentences(para);
    if (!s.length) continue;
    if (pendingChapter && n > 0) chapters.push(n);
    pendingChapter = false;
    for (const h of pendingHeads) marks.push({ title: h.head, level: h.level || 1, sentence: n });
    pendingHeads = [];
    p.push(s);
    n += s.length;
  }
  const flat = p.flat();
  return {
    title: (title || (flat[0] || 'Untitled').slice(0, 70)).slice(0, 140),
    paras: p,
    chapters,
    outline: marks.length ? tidyOutline(marks) : inferOutline(p, chapters),
    n: flat.length,
    words: flat.join(' ').split(/\s+/).filter(Boolean).length,
  };
}

// A short one-line paragraph with no closing punctuation reads like a heading.
export const isHeading = p => p.length === 1 && p[0].length <= 90 && p[0].split(/\s+/).length <= 14 && !/[.!?,;:]["\u201d')\]]?$/.test(p[0]);
const CHAPTER_WORD = /^(chapter|part|book|lecture|unit|module)\b|^[IVXLC]+\.?\s+\S|^\d{1,2}[.)]?\s+[A-Z]/i;

const NUMBERED_CHAPTER = /^(chapter|part|book)\s+([0-9]+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i;

// Levels as 1, 2, 3 (the shallowest used becomes 1), in reading order, one entry per title and place.
export function tidyOutline(list) {
  const levels = [...new Set(list.map(x => x.level || 1))].sort((a, b) => a - b);
  const seen = new Set(), out = [];
  for (const x of [...list].sort((a, b) => a.sentence - b.sentence)) {
    const k = x.sentence + '|' + x.title.toLowerCase();
    if (!x.title || seen.has(k)) continue;
    seen.add(k);
    out.push({ title: x.title, level: Math.min(3, levels.indexOf(x.level || 1) + 1), sentence: x.sentence });
  }
  return out;
}

// An outline from the text alone (plain text, pasted text, and readings saved before outlines):
// short unpunctuated lines read as headings, "Chapter 3" style lines as chapters, and
// importer chapter breaks (EPUB sections) as chapters.
export function inferOutline(paras, chapters = []) {
  const cands = [];
  let i = 0;
  for (const p of paras) {
    const t = p[0] || '';
    const chap = p.length === 1 && t.split(/\s+/).length <= 14 && (NUMBERED_CHAPTER.test(t) || (isHeading(p) && CHAPTER_WORD.test(t)));
    if (chap || isHeading(p)) cands.push({ title: t.replace(/[.:]$/, ''), chap, sentence: i });
    i += p.length;
  }
  // Lots of "headings" means lists or verse, not structure: keep only the chapter lines.
  const total = i;
  let heads = cands.length > Math.max(8, total / 6) ? cands.filter(c => c.chap) : cands;
  const hasChap = heads.some(c => c.chap) || chapters.length;
  const out = heads.map(c => ({ title: c.title, level: c.chap || !hasChap ? 1 : 2, sentence: c.sentence }));
  // Chapter breaks without a heading line of their own.
  const starts = chapters.length ? [0, ...chapters] : [];
  starts.forEach((s, k) => {
    if (out.some(o => o.sentence === s)) { out.filter(o => o.sentence === s).forEach(o => o.level = 1); return; }
    let j = 0, first = null;
    for (const p of paras) { if (j === s) { first = p; break; } j += p.length; }
    const t = first && first[0] && first[0].length <= 80 ? first[0].replace(/[.:]$/, '') : `Section ${k + 1}`;
    out.push({ title: t, level: 1, sentence: s });
  });
  return tidyOutline(out);
}

// Sentence indices where sections and chapters start, for the sleep timer and export.
// Chapters are the top level of the outline; sections are every entry.
export function structure(outline = []) {
  const top = Math.min(...outline.map(o => o.level), 9);
  const chapters = [...new Set(outline.filter(o => o.level === top).map(o => o.sentence))];
  const sections = [...new Set(outline.map(o => o.sentence))];
  return { sections, chapters };
}

// The outline entries in force at sentence i: the chapter (top level) and the deepest entry.
export function outlineAt(outline, i) {
  let chapter = null, current = null;
  const top = Math.min(...outline.map(o => o.level), 9);
  for (const o of outline) {
    if (o.sentence > i) break;
    current = o;
    if (o.level === top) chapter = o;
  }
  return { chapter, current };
}
