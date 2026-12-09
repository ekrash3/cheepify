// Dev aid: the blocks the scan layout (pdf-blocks.js) finds on PDF pages, with their measurements.
//   node scripts/dump-blocks.mjs <corpus file substring> [page ...]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, serve, browser } from './headless.mjs';
const CORPUS = path.resolve(process.env.CHEEPIFY_CORPUS || path.join(ROOT, '..', 'local', 'cheepify-corpus'));
const IN = path.join(CORPUS, 'inputs');
const [want, ...pgs] = process.argv.slice(2);
const f = fs.readdirSync(IN).find(x => x.includes(want) && x.endsWith('.pdf'));
const { server, url } = await serve(IN);
const b = await browser();
const page = await b.newPage();
await page.goto(url + '/tests/harness.html');
await page.waitForFunction('window.harnessReady');
const r = await page.evaluate(async u => {
  const { loadScript } = await import('/app/js/importers.js');
  const L = await import('/app/js/pdf-layout.js'), K = await import('/app/js/pdf-blocks.js');
  await loadScript('pdf.min.js');
  const lib = globalThis.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = '/app/vendor/pdf.worker.min.js';
  const pdf = await lib.getDocument({ data: new Uint8Array(await (await fetch(u)).arrayBuffer()) }).promise;
  const fr = [];
  for (let n = 1; n <= pdf.numPages; n++) { const p = await pdf.getPage(n), tc = await p.getTextContent(); fr.push(L.fragments(L.stripLineNumbers(tc.items.filter(i => 'str' in i).map(i => L.fromPdfItem(i, tc.styles))).items.filter(i => !i.rot))); }
  const { pages, stats } = K.blockLayout(fr);
  // Block summaries from the labeled lines.
  return { stats, pages: pages.map(ls => { const m = new Map(); for (const x of ls) { if (!m.has(x.block)) m.set(x.block, { label: x.label, lines: [] }); m.get(x.block).lines.push(x); } return [...m.values()]; }) };
}, `${url}/corpus/${encodeURIComponent(f)}`);
console.log('body', JSON.stringify(r.stats));
r.pages.forEach((bs, i) => {
  if (pgs.length && !pgs.includes(String(i + 1))) return;
  console.log(`--- page ${i + 1}`);
  for (const B of bs) {
    const x0 = Math.min(...B.lines.map(l => l.x)), x1 = Math.max(...B.lines.map(l => l.end)), hs = B.lines.map(l => l.h).sort((a, b) => a - b);
    console.log(`${B.label.padEnd(13)} x ${x0.toFixed(0).padStart(4)}-${x1.toFixed(0).padEnd(4)} w ${(x1 - x0).toFixed(0).padStart(3)} h ${hs[hs.length >> 1]} y ${B.lines[0].y.toFixed(0).padStart(4)} n ${String(B.lines.length).padStart(2)} | ${B.lines[0].s.slice(0, 60)}`);
  }
});
await b.close(); server.close();
