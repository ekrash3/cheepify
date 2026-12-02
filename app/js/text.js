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
    if (p === CHAPTER) { out.push(p); continue; }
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

export function htmlParas(d) {
  if (typeof d === 'string') d = new DOMParser().parseFromString(d, 'text/html');
  d.querySelectorAll('script,style,nav,footer,aside,noscript,figure figcaption,form,button').forEach(e => e.remove());
  const ps = [...d.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre')]
    .filter(e => !e.querySelector('p,li'))
    .map(e => e.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return ps.length ? ps : textToParas(d.body ? d.body.textContent : '');
}

// Importers put this paragraph where a new chapter starts (e.g. each EPUB section).
export const CHAPTER = '\u27e6chapter\u27e7';

// Turn cleaned paragraphs into the stored shape: an array of sentence arrays,
// plus the sentence index where each chapter starts.
export function toReading(title, paras) {
  const p = [], chapters = [];
  let n = 0, pendingChapter = false;
  for (const para of paras) {
    if (para === CHAPTER) { pendingChapter = true; continue; }
    const s = sentences(para);
    if (!s.length) continue;
    if (pendingChapter && n > 0) chapters.push(n);
    pendingChapter = false;
    p.push(s);
    n += s.length;
  }
  const flat = p.flat();
  return {
    title: (title || (flat[0] || 'Untitled').slice(0, 70)).slice(0, 140),
    paras: p,
    chapters,
    n: flat.length,
    words: flat.join(' ').split(/\s+/).filter(Boolean).length,
  };
}

// A short one-line paragraph with no closing punctuation reads like a heading.
export const isHeading = p => p.length === 1 && p[0].length <= 90 && p[0].split(/\s+/).length <= 14 && !/[.!?,;:]["\u201d')\]]?$/.test(p[0]);
const CHAPTER_WORD = /^(chapter|part|book|lecture|unit|module)\b|^[IVXLC]+\.?\s+\S|^\d{1,2}[.)]?\s+[A-Z]/i;

// Sentence indices where sections and chapters start, for the sleep timer and export.
export function structure(paras, chapters = []) {
  const heads = [], chapHeads = [];
  let i = 0;
  for (const p of paras) {
    if (i > 0 && isHeading(p)) { heads.push(i); if (CHAPTER_WORD.test(p[0])) chapHeads.push(i); }
    i += p.length;
  }
  const ch = chapters.length ? chapters : chapHeads.length ? chapHeads : heads;
  const sections = [...new Set([...heads, ...ch])].sort((a, b) => a - b);
  return { sections, chapters: ch };
}
