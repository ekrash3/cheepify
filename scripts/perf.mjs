// Performance with a long reading: writes a synthetic 300-page two-column PDF (outside git, in
// ../local), imports it in Chromium and in WebKit at iPhone size, and times the import, opening
// the reader, a jump to the end and a highlight step.
//   npm run perf [-- pages]
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright';
import { ROOT, serve } from './headless.mjs';

const PAGES = +(process.argv[2] || 300);
const out = path.join(ROOT, '..', 'local', `cheepify-perf-${PAGES}.pdf`);
if (!fs.existsSync(out)) {
  const words = 'strategy market firm customer value cost price rival supplier buyer entry substitute product industry profit growth scale scope advantage position'.split(' ');
  let seed = 7; const rnd = n => (seed = (seed * 16807) % 2147483647) % n;
  const line = () => Array.from({ length: 7 + rnd(4) }, () => words[rnd(words.length)]).join(' ');
  const esc = s => s.replace(/[\\()]/g, c => '\\' + c);
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (let p = 0; p < PAGES; p++) {
    const ops = [];
    if (p % 20 === 0) ops.push(`BT /F1 16 Tf 1 0 0 1 60 740 Tm (${esc('Chapter ' + (p / 20 + 1))}) Tj ET`);
    for (let k = 0; k < 44; k++) for (const x of [60, 320]) {
      let t = line(); if (k % 3 === 2) t = t[0].toUpperCase() + t.slice(1) + '.';
      ops.push(`BT /F1 10 Tf 1 0 0 1 ${x} ${710 - k * 14} Tm (${esc(t)}) Tj ET`);
    }
    ops.push(`BT /F1 8 Tf 1 0 0 1 300 40 Tm (${p + 1}) Tj ET`);
    const content = ops.join('\n');
    objs.push(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${objs.length} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    kids.push(`${objs.length} 0 R`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${PAGES} >>`;
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, pdf);
}
console.log(`${PAGES} pages, ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
const { server, url } = await serve();
const IPHONE = { ...devices['iPhone 16'], viewport: { width: 402, height: 874 } };
for (const [label, type, ctxo] of [['chromium', chromium, {}], ['iphone', webkit, IPHONE]]) {
  const b = await type.launch(), p = await (await b.newContext(ctxo)).newPage();
  await p.addInitScript(() => { try { if (!localStorage.getItem('cheepify.prefs')) localStorage.setItem('cheepify.prefs', JSON.stringify({ voice: 'd:test', webKokoro: true, welcomed: true })); } catch {} });
  await p.goto(url + '/app/index.html');
  await p.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {});   // after the one-time reload
  await p.waitForSelector('#lib');
  let t = Date.now();
  await p.setInputFiles('#file', out);
  await p.waitForFunction(() => !document.getElementById('reader').hidden && document.querySelectorAll('#art span[data-i]').length > 0, null, { timeout: 10 * 60000 });
  const imp = (Date.now() - t) / 1000, n = await p.$$eval('#art span[data-i]', s => s.length);
  t = Date.now(); await p.$eval('#back', e => e.click()); await p.$eval('#lib .open', e => e.click()); await p.waitForSelector('#reader:not([hidden])');
  const open = (Date.now() - t) / 1000;
  const step = await p.evaluate(async () => { const t = performance.now(); for (let k = 0; k < 20; k++) document.getElementById('next').click(); await new Promise(r => requestAnimationFrame(r)); return (performance.now() - t) / 20; });
  t = Date.now(); await p.$eval('#seek', s => { s.value = s.max; s.dispatchEvent(new Event('change')); }); await p.waitForFunction(() => document.getElementById('pct').textContent === '100%');
  const end = (Date.now() - t) / 1000;
  console.log(`${label}: ${n} sentences · import ${imp.toFixed(1)} s · reopen ${open.toFixed(2)} s · next-sentence ${step.toFixed(1)} ms · jump to end ${end.toFixed(2)} s`);
  await b.close();
}
server.close();
