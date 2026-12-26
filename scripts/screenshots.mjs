// Screenshots for the README and the Chrome Web Store, from synthetic readings only (the
// built-in sample, the test fixtures and made-up text), light mode.
//   npm run screenshots        -> docs/screenshots/*.png and docs/store/*.png
import path from 'node:path';
import fs from 'node:fs';
import { chromium, webkit, devices } from 'playwright';
import { ROOT, serve } from './headless.mjs';

const OUT = path.join(ROOT, 'docs', 'screenshots'), STORE = path.join(ROOT, 'docs', 'store');
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(STORE, { recursive: true });
const FIX = path.join(ROOT, 'tests', 'fixtures');
const { server, url } = await serve();

const SUPPLY = `Notes on Resilient Supply Chains

Chapter 1: Why buffers matter

A supply chain is only as calm as its least predictable link. When demand swings by 30% in a quarter, a plant that runs at 95% of capacity has nowhere to put the surge. Queues grow faster than intuition suggests: near full utilization, waiting time climbs steeply.

Chapter 2: Three kinds of slack

Inventory is the most visible buffer, but capacity and time are just as useful. A second supplier in another region costs more on an ordinary day and pays for itself in an unusual one.

Chapter 3: Measuring exposure

Map every part to its sources, then ask how long each could be replaced. The answer, measured in weeks, is the number that matters.`;

async function setup(page) {
  await page.addInitScript(() => { try { if (!localStorage.getItem('cheepify.prefs')) localStorage.setItem('cheepify.prefs', JSON.stringify({ voice: 'k:af_heart', webKokoro: true, welcomed: true, a2hs: true, rate: 1.25 })); } catch {} });
  await page.goto(url + '/app/index.html');
  await page.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {});
  await page.waitForSelector('#lib');
  const back = () => page.$eval('#back', e => e.click());
  const paste = async (title, text) => { await page.evaluate(() => { if (document.getElementById('addbox').hidden) document.getElementById('addtog').click(); }); await page.fill('#ptitle', title); await page.fill('#paste', text); await page.$eval('#go', e => e.click()); await page.waitForSelector('#reader:not([hidden])'); await back(); };
  const file = async name => { await page.setInputFiles('#file', path.join(FIX, name)); await page.waitForSelector('#reader:not([hidden])'); await back(); };
  // Folders, then readings filed into them.
  for (const f of ['Strategy', 'Operations']) {
    await page.$eval('#lib [data-new]', e => e.click()); await page.waitForSelector('#fname');
    await page.fill('#fname', f); await page.$eval('#fok', e => e.click()); await page.waitForSelector(`#lib li.fold[data-fold="${f}"]`);
  }
  await page.selectOption('#addto', 'Operations'); await paste('Notes on Resilient Supply Chains', SUPPLY);
  await page.selectOption('#addto', 'Strategy'); await file('two-column.pdf'); await file('sample.html');
  await page.selectOption('#addto', ''); await page.evaluate(() => document.getElementById('wsample').click()); await page.waitForSelector('#reader:not([hidden])'); await back();
  // Some progress and a note, so the library looks lived in.
  await page.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const all = await new Promise(ok => { const q = db.transaction('readings').objectStore('readings').getAll(); q.onsuccess = () => ok(q.result); });
    const t = db.transaction('readings', 'readwrite');
    all.forEach((r, k) => t.objectStore('readings').put({ ...r, pos: Math.floor(r.n * [0.62, 0.3, 0.05, 0.85][k % 4]) }));
    await new Promise(ok => { t.oncomplete = ok; });
    // Two notes on the supply-chain reading, for the Notebook.
    const r = all.find(x => x.title.includes('Supply Chains'));
    const text = await new Promise(ok => { const q = db.transaction('texts').objectStore('texts').get(r.id); q.onsuccess = () => ok(q.result.paras.flat()); });
    const t2 = db.transaction(['notes', 'readings'], 'readwrite');
    [['Queues grow faster', 'The utilization curve: keep slack before you need it.'], ['A second supplier', 'Dual sourcing as insurance. Compare with the case on Thursday.']].forEach(([q, note], k) => {
      const at = text.findIndex(x => x.includes(q));
      t2.objectStore('notes').put({ id: 'n' + k, readingId: r.id, at, quote: text[at], text: note, created: Date.now() - k * 86400000, t: Date.now() });
    });
    t2.objectStore('readings').put({ ...r, pos: Math.floor(r.n * 0.62), notes: 2 });
    await new Promise(ok => { t2.oncomplete = ok; }); db.close();
  });
  await page.reload(); await page.waitForSelector('#lib li.fold');
  // New folders start open, so the readings in them show.
}
const openReading = async (page, title, at) => {
  await page.$$eval('#lib .open', (b, t) => b.find(x => x.textContent.includes(t)).click(), title);
  await page.waitForSelector('#reader:not([hidden])');
  if (at) await page.$$eval('#art span[data-i]', (s, t) => s.find(x => x.textContent.includes(t)).click(), at);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(400);
};

// Desktop (Chromium)
{
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: 'light' }), page = await ctx.newPage();
  await setup(page);
  await page.$eval('.libhead', e => { e.scrollIntoView(); scrollBy(0, -24); });
  await page.screenshot({ path: path.join(OUT, 'desktop-library.png') });
  await openReading(page, 'two-column', 'Right column sentence two');
  await page.screenshot({ path: path.join(OUT, 'desktop-reader.png') });
  // A note, then the Notebook.
  await page.$$eval('#art span[data-i]', s => s.find(x => x.textContent.includes('The paragraph after the table')).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await page.$eval('#pmnote', e => e.click()); await page.fill('#ntext', 'Columns are read in order: left, then right.'); await page.$eval('#nsave', e => e.click());
  await page.$eval('#back', e => e.click()); await page.$eval('#gonb', e => e.click()); await page.waitForSelector('#nblist li');
  await page.screenshot({ path: path.join(OUT, 'desktop-notebook.png') });
  await b.close();
}

// iPhone (WebKit, iPhone 17 size)
{
  const b = await webkit.launch(), ctx = await b.newContext({ ...devices['iPhone 16'], viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, colorScheme: 'light' }), page = await ctx.newPage();
  await setup(page);
  await page.$eval('.libhead', e => { e.scrollIntoView(); scrollBy(0, -16); });
  await page.screenshot({ path: path.join(OUT, 'iphone-library.png') });
  await openReading(page, 'Welcome to Cheepify', 'Cheepify is made for articles');
  await page.screenshot({ path: path.join(OUT, 'iphone-reader.png') });
  await page.$eval('#lockbtn', e => e.click()); await page.waitForSelector('#locksheet:not([hidden])');
  await page.screenshot({ path: path.join(OUT, 'iphone-locked-listening.png') });
  await b.close();
}

// Chrome Web Store: 1280x800 screenshots (an article with Cheepify in the side panel) and a
// 440x280 promo tile.
{
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light' }), page = await ctx.newPage();
  await setup(page);
  // The app itself, 420 px wide (the extension's side panel width), next to an article, run as the
  // extension runs: extension APIs stubbed (so it shows the extension's own buttons and no web-only
  // features), and a typical Mac device voice, since the extension uses device voices.
  await ctx.addInitScript(() => {
    if (window === window.top) return;
    window.chrome = { runtime: { id: 'cheepify' }, storage: { session: { get: async () => ({}), remove: async () => {} }, onChanged: { addListener() {} } }, tabs: { query: async () => [] }, permissions: { request: async () => false } };
    const v = { name: 'Samantha (Enhanced)', lang: 'en-US', localService: true, default: true, voiceURI: 'Samantha' };
    try { speechSynthesis.getVoices = () => [v]; } catch {}
  });
  const frame = await ctx.newPage();
  for (const [name, mode] of [['store-1-reader.png', 'reader'], ['store-2-library.png', 'library'], ['store-3-notebook.png', 'notebook']]) {
    await frame.setContent(`<body style="margin:0;display:flex;height:800px;font:17px/1.65 Georgia,serif;background:#e9e9ec">
      <div style="flex:1;padding:52px 60px;background:#fff;overflow:hidden"><div style="font:600 13px system-ui;color:#888;letter-spacing:.06em">AN ARTICLE YOU'RE READING</div>
      <h1 style="font:700 36px/1.2 Georgia,serif;margin:10px 0 18px">Notes on Resilient Supply Chains</h1>
      <p>A supply chain is only as calm as its least predictable link. When demand swings by 30% in a quarter, a plant that runs at 95% of capacity has nowhere to put the surge.</p>
      <p>Queues grow faster than intuition suggests: near full utilization, waiting time climbs steeply.</p>
      <p>Inventory is the most visible buffer, but capacity and time are just as useful. A second supplier in another region costs more on an ordinary day and pays for itself in an unusual one.</p></div>
      <iframe src="${url}/app/index.html" style="width:420px;height:800px;border:0;border-left:1px solid #ccc;background:#fff"></iframe></body>`);
    const app = frame.frames().find(f => f.url().includes('/app/index.html'));
    await app.waitForSelector('#lib li.r');
    if (mode === 'reader') {
      await app.$$eval('#lib .open', b => b.find(x => x.textContent.includes('Supply Chains')).click());
      await app.waitForSelector('#reader:not([hidden])');
      await app.$$eval('#art span[data-i]', s => s.find(x => x.textContent.includes('Queues grow faster')).click());
    } else if (mode === 'library') await app.$eval('.libhead', e => { e.scrollIntoView(); scrollBy(0, -12); });
    else { await app.$eval('#gonb', e => e.click()); await app.waitForSelector('#nblist li'); }
    await frame.waitForTimeout(500);
    await frame.screenshot({ path: path.join(STORE, name) });
  }
  await frame.close();
  const tile = await ctx.newPage();
  await tile.setViewportSize({ width: 440, height: 280 });
  const icon = fs.readFileSync(path.join(ROOT, 'app', 'icons', 'icon-512.png')).toString('base64');
  await tile.setContent(`<body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;box-sizing:border-box;background:#17181a;color:#fff;font-family:system-ui,sans-serif">
    <img src="data:image/png;base64,${icon}" style="width:112px;height:112px;border-radius:24px">
    <div><div style="font:700 40px/1.1 Georgia,serif">Cheepify</div><div style="font-size:17px;line-height:1.35;margin-top:10px;color:#ddd">Free read-aloud for PDFs, Word, EPUBs and articles</div></div></body>`);
  await tile.screenshot({ path: path.join(STORE, 'promo-tile-440x280.png') });
  await b.close();
}
server.close();
console.log('wrote', fs.readdirSync(OUT).join(', '), '|', fs.readdirSync(STORE).join(', '));
