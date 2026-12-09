// Dev aid: the raw positioned text items (and the lines the layout makes) of one PDF page.
//   node scripts/dump-page.mjs <corpus file substring> <page> [--lines]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, serve, browser } from './headless.mjs';
const CORPUS = path.resolve(process.env.CHEEPIFY_CORPUS || path.join(ROOT, '..', 'local', 'cheepify-corpus'));
const IN = path.join(CORPUS, 'inputs');
const [want, n] = process.argv.slice(2);
const f = fs.readdirSync(IN).find(x => x.includes(want) && x.endsWith('.pdf'));
const { server, url } = await serve(IN);
const b = await browser();
const page = await b.newPage();
await page.goto(url + '/tests/harness.html');
await page.waitForFunction('window.harnessReady');
const r = await page.evaluate(async (u, n) => {
  const { loadScript } = await import('/app/js/importers.js');
  const { fromPdfItem } = await import('/app/js/pdf-layout.js');
  await loadScript('pdf.min.js');
  const lib = globalThis.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = '/app/vendor/pdf.worker.min.js';
  const pdf = await lib.getDocument({ data: new Uint8Array(await (await fetch(u)).arrayBuffer()) }).promise;
  const p = await pdf.getPage(n), tc = await p.getTextContent();
  return { view: p.view, items: tc.items.filter(i => 'str' in i).map(i => fromPdfItem(i, tc.styles)) };
}, `${url}/corpus/${encodeURIComponent(f)}`, +n);
console.log('view', r.view.join(' '), 'items', r.items.length);
for (const i of r.items) console.log([i.x, i.x + i.w, i.y, i.h].map(v => v.toFixed(1).padStart(6)).join(' '), JSON.stringify(i.s));
await b.close(); server.close();
