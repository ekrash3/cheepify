// OCR cleanup before speaking, for scanned PDFs (the text layer a scanner's OCR wrote). Fixes
// what a listener would trip over:
// - list bullets OCR read as letters or symbols ("« serving few needs", "¢ Early leaders");
// - Roman numerals in section numbers ("|.", "ll.", "ill." for I., II., III.);
// - misread words ("fram", "compames", "svstem"): only when the word isn't a real word, and the
//   fix is a real word that the same document uses several times as often;
// - words hyphenated at the end of a column, rejoined when the joined word is a real word.
// The dictionary is a Bloom filter of English words (app/data/words.bin, scripts/build-words.mjs),
// loaded only when a scan is opened.

import { isSkip, isHead } from './text.js';

const fnv = (s, seed) => { let h = (0x811c9dc5 ^ seed) >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
const spots = (w, m, k) => { const a = fnv(w, 0), b = fnv(w, 0x9e3779b9) | 1; return Array.from({ length: k }, (_, i) => ((a + Math.imul(i, b)) >>> 0) % m); };
export function bloomParams(n, p) { const m = Math.ceil(-n * Math.log(p) / Math.LN2 ** 2); return { m, k: Math.max(1, Math.round(m / n * Math.LN2)) }; }
export function bloomAdd(bits, m, k, w) { for (const i of spots(w, m, k)) bits[i >> 3] |= 1 << (i & 7); }

// A word test from the bytes of words.bin.
export function wordTest(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (new TextDecoder().decode(u8.subarray(0, 4)) !== 'CHW1') throw new Error('not a word list');
  const m = dv.getUint32(4, true), k = dv.getUint32(8, true), bits = u8.subarray(12);
  const has = w => spots(w, m, k).every(i => bits[i >> 3] & (1 << (i & 7)));
  // The list has base forms only: try the word without common endings too.
  const ENDINGS = [['s', ''], ['es', ''], ['ies', 'y'], ['ied', 'y'], ['ier', 'y'], ['iest', 'y'], ['ily', 'y'], ['ed', ''], ['ed', 'e'], ['d', ''],
    ['ing', ''], ['ing', 'e'], ['er', ''], ['er', 'e'], ['ers', ''], ['ers', 'e'], ['est', ''], ['ly', ''], ['ment', ''], ['ments', ''], ['ness', ''], ['al', ''], ['ally', '']];
  return w => {
    w = w.toLowerCase();
    if (has(w)) return true;
    for (const [end, put] of ENDINGS) {
      if (w.length - end.length < 2 || !w.endsWith(end)) continue;
      const stem = w.slice(0, -end.length) + put;
      if (has(stem)) return true;
      // stopped -> stop, bigger -> big
      if (!put && /(.)\1$/.test(stem) && has(stem.slice(0, -1))) return true;
    }
    return false;
  };
}

let loading = null;
// The word test, fetched once; null if the list can't be loaded (then words aren't changed).
export function loadWords() {
  loading = loading || fetch(new URL('../data/words.bin', import.meta.url)).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))).then(wordTest).catch(() => null);
  return loading;
}

// Rare real words that are almost always OCR errors in modern prose.
const JUNK = new Set(['fram', 'haw', 'tbe', 'tlie', 'wbich', 'wliich', 'bave', 'tbat', 'witb', 'wlien', 'tben', 'frorn', 'rnore', 'rnay']);
// Everyday words the old dictionary lacks (it has base forms only).
const COMMON = new Set(['has', 'hasn', 'isn', 'wasn', 'aren', 'weren', 'don', 'doesn', 'didn', 'won', 'wouldn', 'couldn', 'shouldn', 'haven', 'hadn', 'can', 'cannot', 'online', 'email', 'website', 'internet']);
// "price- and quality-based": a hyphen left hanging before these is meant.
const HANGING = new Set(['and', 'or', 'nor', 'to', 'as', 'versus']);
// Letters OCR confuses with each other.
const SUBS = [['rn', 'm'], ['m', 'rn'], ['cl', 'd'], ['ni', 'm'], ['m', 'ni'], ['li', 'h'], ['vv', 'w'], ['v', 'y'], ['t', 'i'], ['ii', 'u'], ['a', 'o'],
  ['o', 'a'], ['e', 'c'], ['c', 'e'], ['l', 'i'], ['i', 'l'], ['f', 't'], ['é', 'e'], ['á', 'a'], ['ó', 'o'], ['í', 'i'], ['ú', 'u']];
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
// "ofa" -> "of a": a short word run into the article.
const RUN_IN = new Set(['of', 'it', 'is', 'to', 'in', 'as', 'at', 'on', 'by', 'for', 'with', 'from', 'that', 'was', 'has', 'be']);

// Names (capitalized words) only get letter-for-letter fixes, never a letter more or less.
function candidates(w, name) {
  const out = new Set();
  for (const [a, b] of SUBS) for (let i = w.indexOf(a); i >= 0; i = w.indexOf(a, i + 1)) out.add(w.slice(0, i) + b + w.slice(i + a.length));
  if (w.length >= 6 && !name) {
    for (let i = 0; i <= w.length; i++) for (const c of LETTERS) out.add(w.slice(0, i) + c + w.slice(i)); // a lost letter
    for (let i = 0; i < w.length; i++) out.add(w.slice(0, i) + w.slice(i + 1)); // an extra one
  }
  if (w.length >= 7) for (let i = 0; i < w.length; i++) for (const c of LETTERS) out.add(w.slice(0, i) + c + w.slice(i + 1));
  out.delete(w);
  return out;
}
// "manager" and "managers" are both right: never swap one form of a word for another.
const inflected = (a, b) => { const [s, l] = a.length < b.length ? [a, b] : [b, a]; return l.startsWith(s) && /^(s|es|d|ed|ing|r|er|ers|ly|y|al)$/.test(l.slice(s.length)); };
// Keeps the original's capitals, unless the capital was the misread letter ("Jrontier").
const withCase = (orig, w) => orig.length > 1 && orig === orig.toUpperCase() ? w.toUpperCase()
  : /^\p{Lu}/u.test(orig) && w[0] === orig[0].toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w;

// A fixer for one document: `texts` is all its text, for word counts.
export function ocrFixer(texts, isWord) {
  const freq = new Map();
  for (const t of texts) for (const w of t.toLowerCase().match(/\p{L}+/gu) || []) freq.set(w, (freq.get(w) || 0) + 1);
  const f = w => freq.get(w) || 0;
  const real = w => !!isWord && !JUNK.has(w) && (COMMON.has(w) || isWord(w));
  const memo = new Map();
  const fixWord = (w, name = false) => {
    if (!isWord || w.length < 3) return null;
    const key = w + (name ? '^' : '');
    if (memo.has(key)) return memo.get(key);
    let best = null;
    if (!real(w)) {
      const m = /^(\p{L}+)a$/u.exec(w);
      if (m && RUN_IN.has(m[1])) best = { c: m[1] + ' a', n: Infinity };
      const n = Math.max(1, f(w));
      if (!best) for (const c of candidates(w, name)) {
        const k = f(c);
        if (k >= 3 && k >= n * 4 && (real(c) || k >= 8) && !inflected(w, c) && (!best || k > best.n)) best = { c, n: k };
      }
    }
    memo.set(key, best && best.c);
    return best && best.c;
  };
  // A line-end hyphen is usually a word broken in two; it stays when both halves are words of
  // their own and the joined word isn't ("full-service", "lower-cost").
  const joinable = (a, b) => {
    const j = (a + b).toLowerCase();
    return real(j) || f(j) > 0 || !isWord || !!fixWord(j) || !(a.length >= 3 && b.length >= 4 && real(a.toLowerCase()) && real(b.toLowerCase()));
  };
  const fix = t => {
    if (!t) return t;
    // Hyphenated across lines ("ef-" + "fectiveness"; the PDF reader marks the join with U+2060).
    t = t.replace(/(\p{L}+)-⁠(\p{L}+)/gu, (m, a, b) => joinable(a, b) ? a + b : a + '-' + b);
    t = t.replace(/(\p{L}{2,})- (\p{Ll}{2,})/gu, (m, a, b) => HANGING.has(b) ? m : joinable(a, b) ? a + b : a + '-' + b);
    // Bullets: dropped at the start, a pause between items.
    t = t.replace(/^\s*(?:[«»¢•·▪■►*]|[eo](?=\s+\p{Lu}))\s+/u, '');
    t = t.replace(/\s+(?:[«»¢•·▪■►]|\*(?=\s+\p{Ll}))\s+/gu, '; ').replace(/([.;:!?])\s+[eo¢*]\s+(?=\p{Lu}\p{Ll})/gu, '$1 ');
    // Section numbers in Roman numerals: "|." "ll." "Ill." "lV."
    t = t.replace(/^(\||[lI|]{2}|[lIi|]{3}|[lI|][V]|V[lI|]{1,3})\.(?=\s+\p{Lu})/u, m => m.replace(/[l|i]/g, 'I'));
    // A word split by a space ("attrac tive", "manage ment").
    t = t.replace(/(?<![\p{L}-])(\p{L}{2,}) (?=(\p{Ll}{2,})(?![\p{L}-]))/gu, (m, a, b) => {
      const j = (a + b).toLowerCase();
      // Both pieces nonsense and together a word, or one piece nonsense and the joined word used
      // elsewhere in the document.
      const ra = real(a.toLowerCase()), rb = real(b), name = /^\p{Lu}/u.test(a);
      const ok = j.length >= 6 && ((!ra && !rb && real(j)) || ((!ra || !rb) && !name && f(j) >= 2));
      return isWord && ok && !HANGING.has(b) ? a : m; // (b stays where it is)
    });
    // Words; not ones with an apostrophe ("wouldn't").
    return t.replace(/\p{L}+(?:['’]\p{L}+)*/gu, w => {
      if (/['’]/.test(w)) return w;
      const c = fixWord(w.toLowerCase(), /^\p{Lu}\p{Ll}/u.test(w));
      return c ? withCase(w, c) : w;
    });
  };
  return { fix, fixWord };
}

// Cleans a scan's paragraphs (text, skipped blocks and headings).
export function ocrCleanup(paras, isWord) {
  const all = paras.map(p => typeof p === 'string' ? p : isSkip(p) ? p.text : isHead(p) ? p.head : '').filter(Boolean);
  const { fix } = ocrFixer(all, isWord);
  const out = paras.map(p => typeof p === 'string' ? fix(p) : isSkip(p) ? { ...p, text: fix(p.text) } : isHead(p) ? { ...p, head: fix(p.head) } : p);
  // A drop cap the OCR never saw: the first paragraph of a section starts mid-word ("ome
  // companies are…"). Put back the one capital that makes a real word.
  const freq = new Map();
  for (const t of all) for (const w of t.toLowerCase().match(/\p{L}+/gu) || []) freq.set(w, (freq.get(w) || 0) + 1);
  // Judged by this document's own words: big word lists hold odd words like "ome".
  const used = w => freq.get(w) || 0;
  let opening = true;
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    if (isHead(p) || (p && typeof p === 'object' && !isSkip(p) && !isHead(p))) { opening = true; continue; }
    if (typeof p !== 'string') continue;
    if (opening) out[i] = dropCap(p, w => used(w) >= 2, w => used(w) >= 3) || p;
    // A heading set as a line of its own ("1 INTRODUCTION") opens a section too.
    opening = p.length <= 90 && p.split(/\s+/).length <= 12 && !/[.!?,;:]["”’)]?$/.test(p.trim());
  }
  return out;
}

// `real(w)`: the fragment is a word in its own right; `common(w)`: the whole word is well used.
export function dropCap(t, real, common = real) {
  const m = /^(\p{Ll}{1,12})(?=[\s,.;:’'])/u.exec(t);
  if (!m || real(m[1]) || !isWordStartFragment(m[1])) return null;
  const hits = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter(c => common((c + m[1]).toLowerCase()));
  return hits.length === 1 ? hits[0] + t : null;
}
const isWordStartFragment = w => w.length >= 2 || w === 'n' || w === 't';
