// File importers: PDF, Word, EPUB, HTML and plain text. Libraries are vendored
// so the same code runs in the web app and in the Chrome extension.
import { textToParas, htmlParas, finishParas, CHAPTER, head, skip } from './text.js';
import { fromPdfItem, layoutPage, classifyLines, fragments, stripLineNumbers } from './pdf-layout.js';
import { blockLayout, isOcrText } from './pdf-blocks.js';
import { ocrCleanup, loadWords } from './ocr-fix.js';

// Text recognition for pages that are only a picture: async canvas => [{ s, x, y, w, h }] in
// fractions of the page from its top left. The iPhone app sets it (Apple's, on the phone).
let recognize = null;
export const setRecognizer = f => { recognize = f; };
export const canRecognize = () => !!recognize;

const OCR_PX = 2200; // long side of the picture sent to the recognizer
async function ocrItems(page) {
  const [x0, y0, x1, y1] = page.view, W = x1 - x0, H = y1 - y0;
  const viewport = page.getViewport({ scale: OCR_PX / Math.max(W, H) });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
  const canvasContext = c.getContext('2d');
  canvasContext.fillStyle = '#fff'; canvasContext.fillRect(0, 0, c.width, c.height);
  try {
    await page.render({ canvasContext, viewport }).promise;
    return ocrToItems(await recognize(c), W, H);
  } finally { c.width = c.height = 0; } // iPhones free canvas memory late otherwise
}
// Recognized lines as layout items: the box holds ascenders and descenders, so the type size is
// about four fifths of it and the baseline sits a fifth above its bottom.
export function ocrToItems(lines, W, H) {
  return lines.filter(l => l.s && l.s.trim()).map(l => ({ s: l.s, x: l.x * W, y: H * (1 - l.y - l.h * 0.8), w: l.w * W, h: l.h * H * 0.8, rot: l.h * H > l.w * W * 1.5 && l.s.length > 3, font: 'ocr' }));
}

const loaded = {};
export function loadScript(name) {
  const src = new URL('../vendor/' + name, import.meta.url).href;
  return loaded[src] || (loaded[src] = new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => no(new Error('Could not load ' + name));
    document.head.appendChild(s);
  }));
}

// A PDF worker call that never answers (iPhone browsers can drop the worker when memory runs
// low) must not hang the import: give up after `ms`.
const LATE = Symbol('late');
const within = (p, ms) => { let t; return Promise.race([p, new Promise(ok => { t = setTimeout(() => ok(LATE), ms); })]).finally(() => clearTimeout(t)); };
const STUCK = () => new Error('The PDF stopped responding (the browser may be short of memory). Close other tabs and try again, or split the PDF.');
// How long chapter-finding may take before the reading opens without chapters.
export const CHAPTER_MS = 4000;

// Every page's lines in reading order, with `kind` set on the ones to skip, plus each page's
// margin text and size. Shared by readPdf and the corpus review tool (scripts/review.mjs).
export async function pdfPages(pdf, status = () => {}) {
  const pages = [], extras = [], raw = [];
  let ocr = 0, real = 0;
  for (let n = 1; n <= pdf.numPages; n++) {
    status(`Reading page ${n} of ${pdf.numPages}…`);
    const page = await within(pdf.getPage(n), 30000);
    if (page === LATE) throw STUCK();
    const tc = await within(page.getTextContent(), 30000);
    if (tc === LATE) throw STUCK();
    let items = tc.items.filter(it => 'str' in it).map(it => fromPdfItem(it, tc.styles));
    if (items.some(i => i.s.trim())) { if (isOcrText(tc.styles)) ocr++; else real++; }
    else if (recognize) {
      status(`Recognizing the text on page ${n} of ${pdf.numPages}…`);
      items = await ocrItems(page);
      if (items.length) ocr++;
    }
    const { lines, margin, linenums } = layoutPage(items, { width: page.view[2] - page.view[0] });
    pages.push(lines);
    raw.push(items);
    extras.push({ margin, linenums, view: page.view });
  }
  if (!pages.some(l => l.length)) throw new Error(recognize ? 'No readable text was found on these pages.' : 'This PDF is a scan with no text in it. The iPhone app can read these; here, run it through text recognition (OCR) first.');
  // A scan with an OCR text layer: lay it out by blocks (pdf-blocks.js), which knows sidebars,
  // pull quotes, exhibits, covers and ad pages from geometry alone.
  if (ocr > real) {
    const { pages: lines } = blockLayout(raw.map(items => fragments(stripLineNumbers(items).items.filter(i => !i.rot))));
    return { pages: lines, extras, blocks: true };
  }

  // Running headers, footers and page numbers that repeat across pages. Candidates are the two
  // highest and two lowest lines on the page (by position: a footer can sit at the bottom of the
  // left column, mid-way through the reading order). Compared by letters only, so OCR noise and
  // changing page numbers or dates still match.
  const norm = s => { const k = s.toLowerCase().replace(/[^a-z]/g, ''); return k.length >= 4 ? k : s.trim().toLowerCase().replace(/\d+/g, '#'); };
  const cnt = {};
  const edge = l => { const ys = l.map(x => x.y).sort((a, b) => b - a); const hi = ys[Math.min(1, ys.length - 1)], lo = ys[Math.max(0, ys.length - 2)]; return x => x.y >= hi || x.y <= lo; };
  const edges = pages.map(edge);
  pages.forEach((l, i) => new Set(l.filter(edges[i]).map(x => norm(x.s))).forEach(k => cnt[k] = (cnt[k] || 0) + 1));
  const lim = Math.max(2, pages.length * 0.4);
  pages.forEach((l, i) => l.forEach(x => {
    if (!edges[i](x)) return;
    const k = norm(x.s);
    if (/^(page\s*)?[#ivxlc]+(\s*of\s*#)?$/.test(k) || cnt[k] >= lim) x.kind = 'header';
  }));
  // Footnotes, captions, tables, equations and figure text.
  classifyLines(pages);

  return { pages, extras };
}

async function readPdf(file, o, status) {
  status('Opening PDF…');
  await loadScript('pdf.min.js');
  const lib = globalThis.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;
  const pdf = await lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false, // CVE-2024-4367: a crafted font could run code in this pdf.js version
  }).promise;
  return readPages(pdf, o, status);
}

// A photo or screenshot, read as a one-page scan.
async function readImage(file, o, status) {
  if (!recognize) throw new Error('Reading text from pictures works in the iPhone app.');
  status('Reading the picture…');
  const img = await createImageBitmap(file);
  const view = [0, 0, 612, 612 * img.height / img.width];
  const page = {
    view, getTextContent: async () => ({ items: [], styles: {} }),
    getViewport: ({ scale }) => ({ width: view[2] * scale, height: view[3] * scale }),
    render: ({ canvasContext: c, viewport: v }) => ({ promise: Promise.resolve(c.drawImage(img, 0, 0, v.width, v.height)) }),
  };
  return readPages({ numPages: 1, getPage: async () => page, getOutline: async () => null, getMetadata: async () => ({ info: {} }) }, o, status);
}

async function readPages(pdf, o, status) {
  const { pages, extras, blocks } = await pdfPages(pdf, status);

  // Headings: the PDF's own outline (bookmarks) when it has one, otherwise lines set larger than the body.
  // Never blocks opening: the bookmarks get CHAPTER_MS, then the reading opens with font-size
  // headings, or none.
  status('Finding chapters…');
  let note = '';
  const marked = [];
  // Scans laid out by blocks already have their headings (and the Summary chapter).
  const got = blocks ? true : await within(pdfOutlineMarks(pdf, pages, marked).catch(() => false), CHAPTER_MS);
  if (got === LATE) {
    for (const x of marked) { delete x.marks; delete x.solo; } // half-done bookmarks: drop them
    marked.length = 0;
    note = 'Opened without chapters: finding them took too long.';
  }
  if (got !== true) { try { fontSizeMarks(pages); } catch { note = note || 'Opened without chapters.'; } }

  // Rebuild paragraphs from line spacing and short last lines. Heading lines stand alone.
  // Skipped lines become skip blocks; one that interrupts a paragraph (a footnote at the foot of
  // a column, a figure mid-paragraph) waits until that paragraph ends.
  let paras = [];
  let buf = '', pend = [], grp = null;
  const ended = () => /[.?!"”]$/.test(buf.trim());
  const push = () => { if (buf.trim()) paras.push(buf.trim()); buf = ''; if (pend.length) { paras.push(...pend); pend = []; } };
  const emit = sk => { if (!sk.text) return; if (buf.trim() && !ended()) pend.push(sk); else { push(); paras.push(sk); } };
  // Sidebars (asides) wait for the end of their section: the next heading, or the end.
  let asides = [];
  const flushGrp = () => { if (grp) { const sk = skip(grp.kind, grp.parts.join(' ')); if (grp.kind === 'aside') asides.push(sk); else emit(sk); } grp = null; };
  const flushAsides = () => { if (asides.length) { push(); paras.push(...asides); asides = []; } };
  const add = s => {
    s = s.trim();
    if (!buf) { buf = s; return; }
    if (/[a-z]-$/.test(buf) && /^[a-z]/.test(s)) buf = blocks ? buf + '\u2060' + s : buf.slice(0, -1) + s; else buf += ' ' + s;
  };
  pages.forEach((l, pi) => {
    emit(skip('margin', extras[pi].margin));
    emit(skip('linenum', extras[pi].linenums));
    const body = l.filter(x => !x.kind);
    const gaps = [];
    for (let i = 1; i < body.length; i++) { const g = body[i - 1].y - body[i].y; if (g > 0 && !body[i].top) gaps.push(g); }
    gaps.sort((a, b) => a - b);
    const med = gaps[gaps.length >> 1] || 14;
    const lens = body.map(x => x.s.trim().length).sort((a, b) => a - b);
    const typ = lens[Math.floor(lens.length * 0.75)] || 60;
    for (let i = 0; i < l.length; i++) {
      const x = l[i];
      if (x.kind) {
        if (!grp || grp.kind !== x.kind || x.capStart || (x.top && x.kind !== 'aside' && grp.block !== x.block)) { flushGrp(); grp = { kind: x.kind, parts: [], block: x.block }; }
        grp.parts.push(x.s.trim());
        continue;
      }
      flushGrp();
      const p = l[i - 1];
      if (x.marks) { push(); flushAsides(); if (x.chapter) paras.push(CHAPTER); paras.push(...x.marks); }
      else if (buf && !x.cont) {
        // The top of a column, a page or the text after a skipped block continues the paragraph
        // unless the last line ended one.
        if (!p || x.top || p.kind) { if (ended()) push(); }
        else {
          const g = p.y - x.y, prev = p.s.trim();
          if (g > med * 1.45 || g < 0 || (/[.?!:"”]$/.test(prev) && prev.length < typ * 0.7)) push();
        }
      }
      add(x.s);
      if (x.solo && !(l[i + 1] && l[i + 1].cont)) push();
    }
    flushGrp();
    if (ended()) push();
  });
  push();
  flushAsides();
  // A scan: fix what OCR misread (ocr-fix.js), and decide the line-end hyphens marked above.
  if (blocks) { status('Cleaning up the scan…'); paras = ocrCleanup(paras, await loadWords()); }
  let title = '';
  try { const m = await within(pdf.getMetadata(), 2000); if (m !== LATE) title = (m.info && m.info.Title || '').trim(); } catch {}
  return { paras, note, title };
}

const normTitle = x => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The PDF's bookmarks, mapped to the line where each starts (by title on that page, else by the
// destination's height, else the top of the page). Returns false when there are none.
export async function pdfOutlineMarks(pdf, pages, marked = []) {
  let outline = null;
  try { outline = await pdf.getOutline(); } catch {}
  if (!outline || !outline.length) return false;
  const flat = [];
  const walk = (items, lv) => { for (const it of items) { if (lv <= 3 && it.title) flat.push({ it, lv }); if (it.items && it.items.length) walk(it.items, lv + 1); } };
  walk(outline, 1);
  let n = 0;
  for (const { it, lv } of flat) {
    try {
      let dest = it.dest;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest)) continue;
      let pi = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
      while (pi < pages.length && !pages[pi].length) pi++;
      const l = pages[pi];
      if (!l || !l.length) continue;
      const kind = dest[1] && dest[1].name;
      const top = kind === 'XYZ' ? dest[3] : /^FitB?H$/.test(kind || '') ? dest[2] : null;
      const want = normTitle(it.title);
      let line = want.length >= 3 && l.find(x => { if (x.kind) return false; const k = normTitle(x.s); return k.length >= 3 && (k.startsWith(want.slice(0, 24)) || want.startsWith(k)); });
      const byTitle = !!line;
      if (!line && typeof top === 'number') line = l.find(x => !x.kind && x.y <= top + 2);
      line = line || l.find(x => !x.kind) || l[0];
      (line.marks = line.marks || []).push(head(it.title, lv));
      marked.push(line);
      if (byTitle && line.s.trim().length <= it.title.length * 1.3 + 6) line.solo = true;
      n++;
    } catch {}
  }
  return n > 0;
}

// No bookmarks: lines in a larger font than the body text are headings (the largest size is level 1).
export function fontSizeMarks(pages) {
  const key = h => Math.round(h * 2) / 2;
  const chars = new Map();
  let total = 0;
  for (const l of pages) for (const x of l) { if (x.kind) continue; const k = key(x.h); chars.set(k, (chars.get(k) || 0) + x.s.length); total++; }
  let body = 0, most = -1;
  for (const [k, c] of chars) if (c > most) { most = c; body = k; }
  // A heading is set larger and doesn't run the full width of the text (OCR often measures
  // ordinary body lines a size or two large).
  const widths = pages.flat().filter(x => !x.kind).map(x => x.end - x.x).sort((a, b) => a - b);
  const full = widths[Math.floor(widths.length * 0.75)] || 1e9;
  const big = x => !x.kind && x.h >= body * 1.18 && x.s.trim().length <= 120 && /\p{L}/u.test(x.s) && (x.end - x.x < full * 0.85 || x.h >= body * 1.5);
  const groups = [];
  for (const l of pages) {
    for (let i = 0; i < l.length; i++) {
      if (!big(l[i])) continue;
      const g = [l[i]];
      while (i + 1 < l.length && big(l[i + 1]) && Math.abs(l[i + 1].h - l[i].h) < 0.6 && g.length < 4) g.push(l[++i]);
      groups.push(g);
    }
  }
  // Many big lines means mixed type (a magazine, slides), not structure.
  if (!groups.length || groups.length > Math.max(40, total * 0.15)) return;
  const sizes = [...new Set(groups.map(g => key(g[0].h)))].sort((a, b) => b - a);
  for (const g of groups) {
    const title = g.map(x => x.s.trim()).join(' ');
    g[0].marks = [head(title, Math.min(3, sizes.indexOf(key(g[0].h)) + 1))];
    g.forEach((x, k) => { x.solo = true; if (k) x.cont = true; });
  }
}

// EPUB table of contents: EPUB 3 nav document, else the EPUB 2 NCX. [{ file, frag, title, level }]
function epubToc(opf, items, opfBase, xml, html, zipText) {
  const navItem = items.find(x => /\bnav\b/.test(x.props || ''));
  const spineToc = opf.getElementsByTagNameNS('*', 'spine')[0]?.getAttribute('toc');
  const ncxItem = items.find(x => x.id === spineToc) || items.find(x => x.type === 'application/x-dtbncx+xml');
  return (async () => {
    const out = [];
    const split = (dir, href) => { const [f, frag] = href.split('#'); return { file: resolvePath(dir, f), frag: frag ? decodeURIComponent(frag) : '' }; };
    if (navItem) {
      const path = resolvePath(opfBase, navItem.href), dir = path.replace(/[^/]*$/, '');
      const text = await zipText(path);
      if (text) {
        let d = xml(text);
        if (d.getElementsByTagName('parsererror').length) d = html(text);
        const navs = [...d.getElementsByTagName('*')].filter(e => e.localName === 'nav');
        const nav = navs.find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || navs[0];
        const kids = (e, name) => [...e.children].filter(c => c.localName === name);
        const walk = (ol, lv) => {
          for (const li of kids(ol, 'li')) {
            const a = kids(li, 'a')[0] || li.getElementsByTagName('a')[0];
            const t = (a || kids(li, 'span')[0] || li).textContent.replace(/\s+/g, ' ').trim();
            if (a && a.getAttribute('href') && t) out.push({ ...split(dir, a.getAttribute('href')), title: t, level: lv });
            for (const sub of kids(li, 'ol')) walk(sub, lv + 1);
          }
        };
        if (nav) for (const ol of kids(nav, 'ol')) walk(ol, 1);
      }
    }
    if (!out.length && ncxItem) {
      const path = resolvePath(opfBase, ncxItem.href), dir = path.replace(/[^/]*$/, '');
      const text = await zipText(path);
      if (text) {
        const d = xml(text);
        const kids = (e, name) => [...e.children].filter(c => c.localName === name);
        const walk = (el, lv) => {
          for (const np of kids(el, 'navPoint')) {
            const label = np.getElementsByTagNameNS('*', 'text')[0]?.textContent.replace(/\s+/g, ' ').trim();
            const src = kids(np, 'content')[0]?.getAttribute('src');
            if (label && src) out.push({ ...split(dir, src), title: label, level: lv });
            walk(np, lv + 1);
          }
        };
        const map = d.getElementsByTagNameNS('*', 'navMap')[0];
        if (map) walk(map, 1);
      }
    }
    return out.filter(x => x.level <= 3);
  })();
}

function resolvePath(dir, h) {
  const out = [];
  for (const p of (dir + decodeURIComponent(h.split('#')[0])).split('/')) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
}

async function readEpub(file, status) {
  status('Opening EPUB…');
  await loadScript('jszip.min.js');
  const zip = await globalThis.JSZip.loadAsync(await file.arrayBuffer());
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const opfPath = xml(await zip.file('META-INF/container.xml').async('text')).getElementsByTagNameNS('*', 'rootfile')[0].getAttribute('full-path');
  const base = opfPath.includes('/') ? opfPath.replace(/[^/]+$/, '') : '';
  const opf = xml(await zip.file(opfPath).async('text'));
  const man = {}, items = [];
  for (const it of opf.getElementsByTagNameNS('*', 'item')) {
    const x = { id: it.getAttribute('id'), href: it.getAttribute('href'), props: it.getAttribute('properties'), type: it.getAttribute('media-type') };
    man[x.id] = x.href; items.push(x);
  }
  const resolve = h => resolvePath(base, h);
  const zipText = async path => { const f = zip.file(path); return f ? f.async('text') : null; };
  const html = s => new DOMParser().parseFromString(s, 'text/html');
  let toc = [];
  try { toc = await epubToc(opf, items, base, xml, html, zipText); } catch {}
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map(r => man[r.getAttribute('idref')]).filter(Boolean);
  const paras = [];
  for (let i = 0; i < spine.length; i++) {
    status(`Reading section ${i + 1} of ${spine.length}…`);
    const path = resolve(spine[i]);
    const f = zip.file(path);
    if (!f) continue;
    // With a table of contents its entries are the outline; without one, the h1 to h3 headings are.
    const mine = toc.filter(t => t.file === path);
    const ps = htmlParas(await f.async('text'), { heads: !toc.length, anchors: new Set(mine.map(t => t.frag).filter(Boolean)) });
    const at = mine.map(t => ({ t, k: t.frag && ps.anchors && ps.anchors.has(t.frag) ? ps.anchors.get(t.frag) : 0 }));
    const out = [];
    for (let k = 0; k <= ps.length; k++) {
      for (const m of at) if (m.k === k) out.push(head(m.t.title, m.t.level));
      if (k < ps.length) out.push(ps[k]);
    }
    if (ps.length) paras.push(CHAPTER, ...out);
  }
  return { paras, title: opf.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() };
}

async function readDocx(file, status) {
  status('Opening Word file…');
  await loadScript('mammoth.browser.min.js');
  // As HTML, so Word's heading styles become the outline.
  const r = await globalThis.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const ps = htmlParas(r.value);
  return ps.some(p => typeof p === 'string') ? ps : textToParas((await globalThis.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value);
}

// A web page's article (Readability, else the whole page). Returns { title, paras } with cleanup applied.
export async function readPage(html, url, o, title = '') {
  await loadScript('Readability.js');
  const d = new DOMParser().parseFromString(html, 'text/html');
  if (url) { const base = d.createElement('base'); base.href = url; d.head && d.head.prepend(base); }
  let art = null;
  try { art = new globalThis.Readability(d.cloneNode(true)).parse(); } catch {}
  const ps = art && art.content ? htmlParas(art.content) : htmlParas(d);
  return { title: (art && art.title) || title || d.title || '', paras: finishParas(ps, o) };
}

// Returns { title, paras } with cleanup already applied.
export async function readFile(file, o, status = () => {}) {
  let title = file.name.replace(/\.[^.]+$/, ''), paras, note = '', docTitle = '';
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') ({ paras, note, title: docTitle } = await readPdf(file, o, status));
  else if (/^image\//.test(file.type) || /\.(jpe?g|png|heic|webp|tiff?)$/i.test(file.name)) ({ paras, note } = await readImage(file, o, status));
  else if (/\.epub$/i.test(file.name)) { const r = await readEpub(file, status); paras = r.paras; if (r.title) title = r.title; }
  else if (/\.docx$/i.test(file.name)) paras = await readDocx(file, status);
  else if (/\.x?html?$/i.test(file.name)) paras = htmlParas(await file.text());
  else paras = textToParas(await file.text());
  // docTitle: the document's own title (PDF metadata), for files with a meaningless name.
  return { title, paras: finishParas(paras, o), note, docTitle };
}
