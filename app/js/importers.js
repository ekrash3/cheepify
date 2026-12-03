// File importers: PDF, Word, EPUB, HTML and plain text. Libraries are vendored
// so the same code runs in the web app and in the Chrome extension.
import { textToParas, htmlParas, finishParas, CHAPTER, head } from './text.js';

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

async function readPdf(file, o, status) {
  status('Opening PDF…');
  await loadScript('pdf.min.js');
  const lib = globalThis.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    status(`Reading page ${n} of ${pdf.numPages}…`);
    const tc = await (await pdf.getPage(n)).getTextContent();
    const lines = [];
    let cur = null;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
      if (!cur || Math.abs(y - cur.y) > h * 0.5) { if (cur && cur.s.trim()) lines.push(cur); cur = { s: '', y, h, end: x }; }
      if (cur.s && !/\s$/.test(cur.s) && !/^\s/.test(it.str) && x - cur.end > h * 0.15) cur.s += ' ';
      cur.s += it.str;
      cur.end = x + (it.width || 0);
      if (it.hasEOL) { if (cur.s.trim()) lines.push(cur); cur = null; }
    }
    if (cur && cur.s.trim()) lines.push(cur);
    pages.push(lines);
  }
  if (!pages.some(l => l.length)) throw new Error('This PDF has no text layer (it looks like a scan). Run it through OCR first.');

  // Drop running headers, footers and page numbers that repeat across pages.
  if (o.head) {
    const norm = s => s.trim().toLowerCase().replace(/\d+/g, '#');
    const cnt = {};
    for (const l of pages) new Set([...l.slice(0, 2), ...l.slice(-2)].map(x => norm(x.s))).forEach(k => cnt[k] = (cnt[k] || 0) + 1);
    const lim = Math.max(2, pages.length * 0.4);
    for (let i = 0; i < pages.length; i++) {
      const l = pages[i], n = l.length;
      pages[i] = l.filter((x, j) => {
        const k = norm(x.s);
        if (/^(page\s*)?[#ivxlc]+(\s*of\s*#)?$/.test(k)) return false;
        return !((j < 2 || j >= n - 2) && cnt[k] >= lim);
      });
    }
  }

  // Headings: the PDF's own outline (bookmarks) when it has one, otherwise lines set larger than the body.
  status('Finding chapters…');
  if (!(await pdfOutlineMarks(pdf, pages))) fontSizeMarks(pages);

  // Rebuild paragraphs from line spacing and short last lines. Heading lines stand alone.
  const paras = [];
  let buf = '';
  const push = () => { if (buf.trim()) paras.push(buf.trim()); buf = ''; };
  const add = s => {
    s = s.trim();
    if (!buf) { buf = s; return; }
    if (/[a-z]-$/.test(buf) && /^[a-z]/.test(s)) buf = buf.slice(0, -1) + s; else buf += ' ' + s;
  };
  for (const l of pages) {
    const gaps = [];
    for (let i = 1; i < l.length; i++) { const g = l[i - 1].y - l[i].y; if (g > 0) gaps.push(g); }
    gaps.sort((a, b) => a - b);
    const med = gaps[gaps.length >> 1] || 14;
    const lens = l.map(x => x.s.trim().length).sort((a, b) => a - b);
    const typ = lens[Math.floor(lens.length * 0.75)] || 60;
    for (let i = 0; i < l.length; i++) {
      const x = l[i];
      if (x.marks) { push(); paras.push(...x.marks); }
      else if (i > 0 && !x.cont) {
        const g = l[i - 1].y - x.y, prev = l[i - 1].s.trim();
        if (g > med * 1.45 || g < 0 || (/[.?!:"”]$/.test(prev) && prev.length < typ * 0.7)) push();
      }
      add(x.s);
      if (x.solo && !(l[i + 1] && l[i + 1].cont)) push();
    }
    if (/[.?!"”]$/.test(buf)) push();
  }
  push();
  return paras;
}

const normTitle = x => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The PDF's bookmarks, mapped to the line where each starts (by title on that page, else by the
// destination's height, else the top of the page). Returns false when there are none.
async function pdfOutlineMarks(pdf, pages) {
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
      let line = want.length >= 3 && l.find(x => { const k = normTitle(x.s); return k.length >= 3 && (k.startsWith(want.slice(0, 24)) || want.startsWith(k)); });
      const byTitle = !!line;
      if (!line && typeof top === 'number') line = l.find(x => x.y <= top + 2);
      line = line || l[0];
      (line.marks = line.marks || []).push(head(it.title, lv));
      if (byTitle && line.s.trim().length <= it.title.length * 1.3 + 6) line.solo = true;
      n++;
    } catch {}
  }
  return n > 0;
}

// No bookmarks: lines in a larger font than the body text are headings (the largest size is level 1).
function fontSizeMarks(pages) {
  const key = h => Math.round(h * 2) / 2;
  const chars = new Map();
  let total = 0;
  for (const l of pages) for (const x of l) { const k = key(x.h); chars.set(k, (chars.get(k) || 0) + x.s.length); total++; }
  let body = 0, most = -1;
  for (const [k, c] of chars) if (c > most) { most = c; body = k; }
  const big = x => x.h >= body * 1.18 && x.s.trim().length <= 120 && /\p{L}/u.test(x.s);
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

// Returns { title, paras } with cleanup already applied.
export async function readFile(file, o, status = () => {}) {
  let title = file.name.replace(/\.[^.]+$/, ''), paras;
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') paras = await readPdf(file, o, status);
  else if (/\.epub$/i.test(file.name)) { const r = await readEpub(file, status); paras = r.paras; if (r.title) title = r.title; }
  else if (/\.docx$/i.test(file.name)) paras = await readDocx(file, status);
  else if (/\.x?html?$/i.test(file.name)) paras = htmlParas(await file.text());
  else paras = textToParas(await file.text());
  return { title, paras: finishParas(paras, o) };
}
