// File importers: PDF, Word, EPUB, HTML and plain text. Libraries are vendored
// so the same code runs in the web app and in the Chrome extension.
import { textToParas, htmlParas, finishParas, CHAPTER } from './text.js';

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

  // Rebuild paragraphs from line spacing and short last lines.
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
      if (i > 0) {
        const g = l[i - 1].y - l[i].y, prev = l[i - 1].s.trim();
        if (g > med * 1.45 || g < 0 || (/[.?!:"”]$/.test(prev) && prev.length < typ * 0.7)) push();
      }
      add(l[i].s);
    }
    if (/[.?!"”]$/.test(buf)) push();
  }
  push();
  return paras;
}

async function readEpub(file, status) {
  status('Opening EPUB…');
  await loadScript('jszip.min.js');
  const zip = await globalThis.JSZip.loadAsync(await file.arrayBuffer());
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const opfPath = xml(await zip.file('META-INF/container.xml').async('text')).getElementsByTagNameNS('*', 'rootfile')[0].getAttribute('full-path');
  const base = opfPath.includes('/') ? opfPath.replace(/[^/]+$/, '') : '';
  const opf = xml(await zip.file(opfPath).async('text'));
  const man = {};
  for (const it of opf.getElementsByTagNameNS('*', 'item')) man[it.getAttribute('id')] = it.getAttribute('href');
  const resolve = h => {
    const out = [];
    for (const p of (base + decodeURIComponent(h.split('#')[0])).split('/')) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
    return out.join('/');
  };
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map(r => man[r.getAttribute('idref')]).filter(Boolean);
  const paras = [];
  for (let i = 0; i < spine.length; i++) {
    status(`Reading section ${i + 1} of ${spine.length}…`);
    const f = zip.file(resolve(spine[i]));
    if (!f) continue;
    const ps = htmlParas(await f.async('text'));
    if (ps.length) paras.push(CHAPTER, ...ps);
  }
  return { paras, title: opf.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() };
}

async function readDocx(file, status) {
  status('Opening Word file…');
  await loadScript('mammoth.browser.min.js');
  const r = await globalThis.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return textToParas(r.value);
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
