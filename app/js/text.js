// Text cleanup and sentence splitting shared by every importer.

export const DEFAULT_CLEANUP = { cite: true, foot: true, url: true, head: true, refs: true, fnotes: true, caps: true, tables: true, linenums: true, math: true, readAsides: false };

// Skipped text: kept in the reading (shown dimmed, not read aloud) instead of deleted.
// Blocks are { skip: kind, text } items in the paragraph stream; inline bits (citations,
// footnote numbers) sit in a paragraph's text as INL placeholders, listed in its `inl`.
export const skip = (kind, text) => ({ skip: kind, text: String(text).replace(/\s+/g, ' ').trim() });
export const isSkip = p => !!p && typeof p === 'object' && 'skip' in p;
export const INL = '';
// The Cleanup option that controls each kind.
export const SKIP_OPTION = { cite: 'cite', footnum: 'foot', footnote: 'fnotes', caption: 'caps', figure: 'caps', table: 'tables', linenum: 'linenums', equation: 'math', header: 'head', margin: 'head', references: 'refs', pullquote: 'caps', front: 'head', back: 'refs' };
export const SKIP_LABEL = { manual: 'text you skipped', cite: 'citation', footnum: 'footnote number', footnote: 'footnote', caption: 'caption', figure: 'figure text', table: 'table', linenum: 'line numbers', equation: 'equation', header: 'header or footer', margin: 'margin text', references: 'references', aside: 'aside (sidebar)', pullquote: 'pull quote', front: 'cover or contents', back: 'back matter' };
// Asides (sidebar boxes) are skipped unless "Read asides" is on.
const skipOn = (kind, o) => kind === 'aside' ? !o.readAsides : o[SKIP_OPTION[kind] || kind] !== false;

// Cleans one paragraph. Inline skips go into `inl` (in order) and leave an INL placeholder.
export function clean(t, o, inl = null) {
  t = t.replace(/­/g, '').replace(INL, '');
  const cut = kind => m => { if (!inl) return ''; inl.push({ kind, text: m }); return INL; };
  // Superscript digits are footnote markers.
  t = t.replace(/[¹²³⁰-⁹]+/g, o.foot ? cut('footnum') : '');
  if (o.url) t = t.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, 'link');
  if (o.cite) {
    // (Author, 2019), (Smith & Lee, 2019a; Porter, 1985), (see Jones 2001, p. 4)
    t = t.replace(/\s?\((?=[^()]{0,160}\))[^()]*?\b(1[5-9]|20)\d{2}[a-z]?\b[^()]*?\)/g, cut('cite'));
    // [12], [3, 4], [5-9]
    t = t.replace(/\s?\[\d+(?:\s*[,–-]\s*\d+)*\]/g, cut('cite'));
  }
  // Footnote numbers glued to a word or to punctuation after a word: "trade-offs.12", "growth3 ".
  // Not decimals or thousands ("35.4", "1,234"), which have a digit before the punctuation.
  if (o.foot) t = t.replace(/(\p{Ll}[’”"'.,;)]?)(\d{1,3})(?=[\s,;]|\.(?!\d)|$)/gu, (m, a, n) => a + cut('footnum')(n));
  return t.replace(/\s+([.,;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

const REFS = /^(references|bibliography|works cited|literature cited|notes|endnotes)\.?$/i;
// A paragraph that reads like a bibliography entry.
const CITEISH = p => typeof p === 'string' && (/^\s*[↑^]/.test(p) || (p.match(/doi:|\bISBN\b|\bISSN\b|\bRetrieved\b|\bpp?\.\s*\d|\(\d{4}[a-z]?\)|\bVol\.|\bJournal\b|University Press|\bet al\.|\bArchived\b/g) || []).length >= 2);

export function finishParas(ps, o) {
  const out = [];
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (p === CHAPTER || isHead(p)) { out.push(p); continue; }
    if (isSkip(p)) {
      if (skipOn(p.skip, o)) { if (p.text) out.push(p); }
      else { const c = clean(p.text, o); if (c && /[\p{L}\p{N}]/u.test(c)) out.push(c); }
      continue;
    }
    // A references or notes section is skipped up to the next chapter (or the end).
    if (o.refs && typeof p === 'string' && REFS.test(p.trim()) && out.filter(x => typeof x === 'string').length > 3) {
      let j = i;
      const parts = [];
      while (j < ps.length && ps[j] !== CHAPTER) { const q = ps[j]; if (typeof q === 'string') parts.push(q); else if (isSkip(q)) parts.push(q.text); else if (isHead(q)) parts.push(q.head); j++; }
      out.push(skip('references', parts.join('\n')));
      i = j - 1;
      continue;
    }
    // A run of three or more bibliography entries in the second half, with no heading (web
    // pages often lose it), is a references section too.
    if (o.refs && CITEISH(p) && i > ps.length * 0.5) {
      let j = i, n = 0;
      const parts = [];
      while (j < ps.length && (CITEISH(ps[j]) || isHead(ps[j]))) { if (typeof ps[j] === 'string') { parts.push(ps[j]); n++; } j++; }
      if (n >= 3) { out.push(skip('references', parts.join('\n'))); i = j - 1; continue; }
    }
    const inl = [];
    const c = clean(p, o, inl);
    if (!c || !/[\p{L}\p{N}]/u.test(c.replaceAll(INL, ''))) continue;
    out.push(inl.length ? { text: c, inl } : c);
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
  // Notes, captions, tables and display equations are kept as skipped text; other furniture goes.
  const NOTE = '[epub\\:type~="footnote"],[epub\\:type~="endnote"],[epub\\:type~="rearnote"],[role="doc-footnote"],[role="doc-endnote"],.footnote,.footnotes';
  const kindOf = e => {
    if (e.matches(NOTE)) return 'footnote';
    if (e.tagName === 'TABLE') return 'table';
    if (e.tagName === 'FIGCAPTION') return 'caption';
    if (e.localName === 'math') return 'equation';
    return '';
  };
  let notes = [];
  try { notes = [...d.querySelectorAll(NOTE)]; } catch {}
  d.querySelectorAll('script,style,nav,footer,noscript,form,button').forEach(e => e.remove());
  d.querySelectorAll('aside').forEach(e => { if (!notes.includes(e)) e.remove(); });
  const blockMath = e => e.localName === 'math' && (e.getAttribute('display') === 'block' || !e.closest('p,li'));
  const all = [...d.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre,table,figcaption,math,aside')]
    .filter(e => e.localName !== 'math' || blockMath(e));
  const skipped = all.filter(e => kindOf(e) || notes.includes(e));
  const els = all.filter(e => kindOf(e) || notes.includes(e)
    ? !skipped.some(o => o !== e && o.contains(e))
    : !e.querySelector('p,li') && !skipped.some(o => o.contains(e)) && e.tagName !== 'ASIDE');
  const out = [], at = [];
  for (const e of els) {
    const t = e.textContent.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const k = kindOf(e) || (notes.includes(e) ? 'footnote' : '');
    if (k) { at.push([e, out.length]); out.push(skip(k, t)); continue; }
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
  const p = [], chapters = [], marks = [], skips = [];
  let n = 0, pendingChapter = false, pendingHeads = [];
  for (const para of paras) {
    if (para === CHAPTER) { pendingChapter = true; continue; }
    if (isHead(para)) { if (para.head) pendingHeads.push(para); continue; }
    if (isSkip(para)) { skips.push({ at: n, kind: para.skip, text: para.text }); continue; }
    let s = sentences(typeof para === 'string' ? para : para.text);
    if (para.inl) {
      // Placeholders become { at: sentence, off: character offset } inline skips.
      // Markers the splitter put at the start of a sentence belong to the end of the one before.
      for (let j = 1; j < s.length; j++) { const m = s[j].match(/^\ue000+/); if (m) { s[j - 1] += m[0]; s[j] = s[j].slice(m[0].length).trimStart(); } }
      let k = 0;
      s = s.map((x, j) => {
        let out = '';
        for (const ch of x) {
          if (ch === INL) { const it = para.inl[k++]; if (it) skips.push({ at: n + j, off: out.length, kind: it.kind, text: it.text }); }
          else out += ch;
        }
        const lead = out.length - out.trimStart().length;
        if (lead) for (const sk of skips) if (sk.at === n + j && sk.off != null) sk.off = Math.max(0, sk.off - lead);
        return out.trim();
      });
      // A sentence that was only a citation is dropped; its skips move to the next sentence.
      const keep = s.map(x => /[\p{L}\p{N}]/u.test(x));
      if (keep.some(k => !k)) {
        const map = []; let m = 0;
        keep.forEach((k, j) => { map[j] = n + m; if (k) m++; });
        for (const sk of skips) if (sk.at >= n && sk.off != null) { const j = sk.at - n; if (!keep[j]) sk.off = 0; sk.at = Math.min(map[j], n + m - 1); }
        s = s.filter((x, j) => keep[j]);
      }
    }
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
    skips,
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
    // A table or figure title, a table cell ("1", "Quality") or a run-in label isn't a section.
    const notHead = /^(table|figure|fig\.|exhibit|chart)\s*\d+[a-z]?\b/i.test(t) || !/\p{L}{2}/u.test(t);
    if (!notHead && (chap || isHeading(p))) cands.push({ title: t.replace(/[.:]$/, ''), chap, sentence: i });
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

// Put skipped text back into a reading (issue #12). `r` is { paras, skips, outline, chapters };
// `keys` are indices into r.skips. Returns the new { paras, skips, outline, chapters, n, words }
// plus `shift(i)`, which maps an old sentence index to its new one (for notes and positions).
export function includeSkips(r, keys) {
  let paras = r.paras.map(p => [...p]);
  let skips = r.skips.map((s, k) => ({ ...s, k }));
  let outline = (r.outline || []).map(o => ({ ...o }));
  let chapters = [...(r.chapters || [])];
  const shifts = [];
  // Last first, so earlier positions stay valid; within a sentence, inline before the blocks
  // that sit in front of it; among blocks at one place, the later one first.
  const order = keys.map(k => skips[k]).filter(Boolean)
    .sort((a, b) => b.at - a.at || (a.off == null) - (b.off == null) || b.k - a.k);
  for (const it of order) {
    const at = it.at;
    if (it.off != null) {
      // Inline: splice the text back into its sentence.
      let i = 0, pi = 0;
      while (pi < paras.length && i + paras[pi].length <= at) i += paras[pi++].length;
      if (pi >= paras.length) continue;
      const s = paras[pi][at - i];
      paras[pi][at - i] = (s.slice(0, it.off) + it.text + s.slice(it.off)).replace(/\s{2,}/g, ' ').trim();
      const lead = s.slice(0, it.off).length - s.slice(0, it.off).trimStart().length;
      for (const o of skips) if (o !== it && o.off != null && o.at === at && (o.off > it.off || (o.off === it.off && o.k > it.k))) o.off += it.text.length - lead;
      skips = skips.filter(o => o !== it);
      continue;
    }
    // A block: its text becomes paragraphs in front of the paragraph starting at `at`.
    const add = it.text.split(/\n+/).map(t => sentences(t.trim())).filter(p => p.length);
    const m = add.reduce((a, p) => a + p.length, 0);
    let i = 0, pi = 0;
    while (pi < paras.length && i < at) i += paras[pi++].length;
    paras.splice(pi, 0, ...add);
    for (const o of skips) {
      if (o === it) continue;
      if (o.at > at || (o.at === at && (o.off != null || o.k > it.k))) o.at += m;
    }
    skips = skips.filter(o => o !== it);
    // A heading at `at` moves with its sentence: the text goes in front of it, not into it.
    outline.forEach(o => { if (o.sentence >= at) o.sentence += m; });
    chapters = chapters.map(c => c >= at ? c + m : c);
    shifts.push(x => x >= at ? x + m : x);
  }
  const flat = paras.flat();
  return {
    paras, outline, chapters,
    skips: skips.map(({ k, ...s }) => s),
    n: flat.length,
    words: flat.join(' ').split(/\s+/).filter(Boolean).length,
    shift: i => shifts.reduce((x, f) => f(x), i),
  };
}

// The reverse of includeSkips: turn sentences into skipped text (the long-press menu's "Skip this"
// and "Skip all like this"). Each run of skipped sentences becomes one block before the sentence
// that follows it, so tapping it puts the text back. Positions shift down to match.
export function excludeSentences(r, idxs, kind = 'manual') {
  const drop = new Set(idxs);
  const flatOld = r.paras.flat();
  if (!drop.size || drop.size >= flatOld.length) return null;
  // Old index -> new index (a dropped sentence maps to the next kept one).
  const map = [];
  let n = 0;
  for (let i = 0; i < flatOld.length; i++) { map[i] = n; if (!drop.has(i)) n++; }
  map[flatOld.length] = n;
  const shift = i => map[Math.max(0, Math.min(i, flatOld.length))] ?? n;
  const paras = [], added = [];
  let i = 0, run = null;
  for (const p of r.paras) {
    const keep = [];
    for (const s of p) {
      if (drop.has(i)) { if (!run) { run = { at: map[i], kind, text: s }; added.push(run); } else run.text += ' ' + s; }
      else { run = null; keep.push(s); }
      i++;
    }
    if (keep.length) paras.push(keep);
    if (run) run.text += '\n';   // a paragraph break inside a skipped run
  }
  added.forEach(x => { x.text = x.text.replace(/\s*\n\s*$/, '').trim(); });
  const skips = [...r.skips.map(s => ({ ...s, at: shift(s.at) })), ...added].sort((a, b) => a.at - b.at || (a.off == null) - (b.off == null));
  const outline = (r.outline || []).filter(o => !drop.has(o.sentence)).map(o => ({ ...o, sentence: shift(o.sentence) }));
  const chapters = [...new Set((r.chapters || []).map(shift))].filter(c => c < n);
  const flat = paras.flat();
  return { paras, skips, outline, chapters, n: flat.length, words: flat.join(' ').split(/\s+/).filter(Boolean).length, shift: x => Math.min(shift(x), Math.max(0, n - 1)) };
}

// Sentences that look the same as sentence i: equal once numbers and spacing are ignored
// (running headers, "Page 3 of 40", repeated labels).
export function likeSentences(flat, i) {
  const key = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const k = key(flat[i]);
  return flat.map((t, j) => key(t) === k ? j : -1).filter(j => j >= 0);
}

// Skipping by time in sentence-based playback: the sentence that starts closest to `seconds`
// earlier (dir -1) or later (dir 1), estimated from word counts at 175 words a minute times
// `rate`, and never less than one sentence. `cum[i]` is the word count before sentence i.
export const WPM = 175;
export function skipTarget(cum, cur, dir, seconds = 15, rate = 1) {
  const n = cum.length - 1;   // sentences
  if (n <= 0) return 0;
  const want = seconds * WPM / 60 * rate;
  let best = Math.max(0, Math.min(n - 1, cur + dir)), bestErr = Infinity;
  for (let j = cur + dir; j >= 0 && j <= n - 1; j += dir) {
    const err = Math.abs(Math.abs(cum[j] - cum[cur]) - want);
    if (err < bestErr) { best = j; bestErr = err; } else if (Math.abs(cum[j] - cum[cur]) > want) break;
  }
  return best;
}
