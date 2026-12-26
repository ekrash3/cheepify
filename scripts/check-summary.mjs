// The iPhone summary, end to end in the page, with a stand-in for the phone's plugin and model:
// the button, the lengths, progress, two voices handed to the player, saving, cancel, refusals.
//   node scripts/check-summary.mjs [--shot dir]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import * as pw from 'playwright';
const shot = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : '';
const root = path.resolve('app'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/json' };
const srv = http.createServer((q, r) => {
  const f = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(0);
await new Promise(ok => srv.once('listening', ok));
const b = await (process.env.ENGINE === 'chromium' ? pw.chromium : pw.webkit).launch();
const page = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })).newPage();
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.addInitScript(() => {
  const T = window.__t = { loads: [], asks: 0, ended: 0, mode: 'ok', delay: 5, status: { available: true, fixable: false, reason: '' } };
  const speech = {
    addListener: async () => ({ remove() {} }),
    voices: async () => ({ voices: [{ id: 'kokoro:af_heart', name: 'Heart', lang: 'en-US', quality: 3, backend: 'kokoro' }], kokoro: { status: 'ready' } }),
    load: async o => { T.loads.push(o); }, state: async () => ({}), takeInbox: async () => ({ items: [] }), libInfo: async () => ({}),
    summaryStatus: async () => T.status, summaryEnd: async () => { T.ended++; },
    summarize: async q => {
      T.asks++; await new Promise(r => setTimeout(r, T.delay));
      if (T.mode === 'refuse2' && /Section 2/.test(q.prompt)) throw Object.assign(new Error('declined'), { code: 'REFUSED' });
      if (T.mode === 'busy' && T.asks === 1) throw Object.assign(new Error('busy'), { code: 'BUSY' });
      const line = 'Firms win by being cheaper or by being different.', n = Math.round(q.words / 9), out = [];
      for (let i = 0; i < n; i += 3) out.push(`${out.length % 2 ? 'B' : 'A'}: ${Array(Math.min(3, n - i)).fill(line).join(' ')}`);
      return { text: out.join('\n') };
    },
  };
  const any = o => new Proxy(o, { get: (t, k) => k in t ? t[k] : k === 'then' ? undefined : async () => ({}) });
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', registerPlugin: n => any(n === 'CheepifySpeech' ? speech : { addListener: async () => ({ remove() {} }) }) };
});
await page.goto(`http://localhost:${srv.address().port}/`);
const add = async () => {
  await page.evaluate(async () => {
    const store = await import('./js/store.js'), { toReading, head } = await import('./js/text.js');
    const ps = [];
    for (let s = 1; s <= 5; s++) { ps.push(head('Section ' + s), 'Section ' + s); for (let i = 0; i < 24; i++) ps.push(`Point ${i} of part ${s} says that firms compete on cost and on difference in many markets. It matters a great deal to managers who must choose.`); }
    const r = toReading('Strategy', ps);
    await store.addReading({ id: 'rr1', title: 'Strategy', folder: '', n: r.n, words: r.words, chapters: r.chapters, outline: r.outline, pos: 0, notes: 0, updated: Date.now(), source: 'file', imp: 99 }, r.paras, r.skips);
  });
  await page.reload();
};
await add();
const open = t => page.getByText(t, { exact: true }).first().click();
await open('Strategy');
await page.waitForSelector('#sumbtn:not([hidden])');
if (shot) await page.screenshot({ path: shot + '/reader.png' });
await page.click('#sumbtn');
assert.deepEqual(await page.$$eval('#sumlens button', x => x.map(b => b.textContent)), ['5 min', '10 min']);
await page.click('#sumlens [data-min="5"]');
if (shot) await page.screenshot({ path: shot + '/sheet.png' });
// Cancel saves nothing.
await page.evaluate(() => { __t.delay = 200; });
await page.click('#sumgo');
await page.waitForFunction(() => /part/.test(document.querySelector('#sumstatus').textContent));
if (shot) await page.screenshot({ path: shot + '/working.png' });
await page.click('#sumcancel');
await page.waitForFunction(() => /Nothing was saved/.test(document.querySelector('#sumstatus').textContent));
// A busy model is asked again; one refused section is left out and said so.
await page.evaluate(() => { __t.delay = 5; __t.asks = 0; __t.mode = 'busy'; });
await page.click('#sumgo');
await page.waitForFunction(() => /summary\)/.test(document.querySelector('#doctitle').textContent));
const load = await page.evaluate(() => __t.loads.at(-1));
assert.ok(load.alt.length > 5 && load.alt.length < load.sentences.length, 'some sentences go to the second voice');
assert.ok(!load.alt.includes(0) && /minute summary/.test(load.sentences[0]), 'the notice comes first, in the first voice: ' + load.sentences[0]);
assert.ok(await page.isHidden('#sumbtn'), 'no summary of a summary');
if (shot) await page.screenshot({ path: shot + '/summary.png' });
// Kept across a restart.
await page.reload(); await open('Strategy (5 min summary)');
await page.waitForFunction(() => window.__t.loads.length);
assert.deepEqual(await page.evaluate(() => __t.loads.at(-1).alt), load.alt, 'voices are saved with the reading');
await page.click('#back'); await open('Strategy');
await page.evaluate(() => { __t.mode = 'refuse2'; });
await page.waitForSelector('#sumbtn:not([hidden])'); await page.click('#sumbtn'); await page.click('#sumgo');
await page.waitForFunction(() => /left out/.test(document.querySelector('#pnote').textContent));
// Apple Intelligence off: the reason shows, and there is no button to press.
await page.click('#back'); await open('Strategy');
await page.evaluate(() => { __t.status = { available: false, fixable: true, reason: 'Turn on Apple Intelligence' }; });
await page.click('#sumbtn');
assert.ok(await page.isHidden('#sumgo') && /Turn on/.test(await page.textContent('#sumstatus')));
assert.deepEqual(errs, []);
console.log('Summary check passed (' + b.browserType().name() + ')');
await b.close(); srv.close();
