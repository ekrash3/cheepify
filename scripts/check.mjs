// Page checks: open the web app in Chromium, desktop WebKit (Safari's engine) and WebKit with an
// iPhone 17 viewport and touch, import the synthetic fixtures, and check reading order, skipped
// text, the library, folders and more. Chromium-only checks (the library folder needs the File
// System Access API) are marked.
//   npm run check                 every engine
//   npm run check -- chromium     one engine: chromium, webkit or iphone
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright';
import { ROOT, serve } from './headless.mjs';

const FIX = path.join(ROOT, 'tests', 'fixtures');
export const IPHONE_17 = { ...devices['iPhone 16'], viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 }, deviceScaleFactor: 3 };
const ENGINES = {
  chromium: { type: chromium, ctx: { viewport: { width: 1280, height: 900 } } },
  webkit: { type: webkit, ctx: { viewport: { width: 1280, height: 900 } } },
  iphone: { type: webkit, ctx: IPHONE_17 },
};
const only = process.argv[2];
const { server, url } = await serve();
// CHEEPIFY_URL=https://ekrash3.github.io/cheepify/ checks the hosted app instead of a local copy.
const APP = process.env.CHEEPIFY_URL || url + '/app/index.html';
const BASE = process.env.CHEEPIFY_URL ? new URL('.', process.env.CHEEPIFY_URL).href.replace(/\/$/, '') : url + '/app';
let failedTotal = 0;

for (const [label, E] of Object.entries(ENGINES)) {
  if (only && only !== label) continue;
  console.log(`\n== ${label} ==`);
  const b = await E.type.launch();
  const ctx = await b.newContext(E.ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const IS = { chromium: label === 'chromium', touch: label === 'iphone' };
  const IS_TOUCH = IS.touch;
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  let failed = 0;
  const check = async (name, f, when = true) => {
    if (!when) { console.log('skip', name); return; }
    try { await f(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n     ', String(e.message).split('\n').slice(0, 6).join('\n      ')); }
  };
  // Puppeteer-style helpers, so the checks read the same: waitFor(fn, arg, timeout).
  const waitFor = (fn, arg, timeout) => page.waitForFunction(fn, arg, timeout ? { timeout } : {});
  const sentences = () => page.$$eval('#art span[data-i]', s => s.map(x => x.cloneNode(true)).map(x => { x.querySelectorAll('.sk').forEach(k => k.remove()); return x.textContent.trim(); }));
  const blocks = () => page.$$eval('#art p.sk', s => s.map(x => x.dataset.label));
  const click = sel => page.waitForSelector(sel, { state: 'attached' }).then(() => page.$eval(sel, e => e.click()));
  const importFile = async name => {
    await page.setInputFiles('#file', path.join(FIX, name));
    await waitFor(() => !document.getElementById('reader').hidden && document.querySelectorAll('#art span[data-i]').length > 0, null, 30000);
  };

  // Record what the device voice is asked to say (headless browsers have no voices).
  await ctx.addInitScript(() => {
    window.__spoken = [];
    // These checks use a device voice; npm run check:kokoro covers the natural voice.
    try { if (!localStorage.getItem('cheepify.prefs')) localStorage.setItem('cheepify.prefs', JSON.stringify({ voice: 'd:test', webKokoro: true })); } catch {}
    if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); };
  });
  await page.goto(APP);
  // The service worker takes over and the page reloads once, cross-origin isolated (see sw.js).
  await page.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => console.log('     (not cross-origin isolated)'));
  await page.waitForSelector('#lib');

await check('two-column PDF: columns in order, skipped parts not read', async () => {
  await importFile('two-column.pdf');
  const s = await sentences();
  const i1 = s.findIndex(x => x.startsWith('Left column sentence one')), i4 = s.findIndex(x => x.startsWith('The fourth left sentence'));
  const r1 = s.findIndex(x => x.startsWith('Right column sentence one'));
  assert.ok(i1 >= 0 && r1 > i4, 'left column before right: ' + JSON.stringify(s.slice(0, 10)));
  assert.ok(s.some(x => x.startsWith('The paragraph after the table')));
  assert.ok(!s.some(x => /footnote|Revenue|COPYRIGHT|Table 1/.test(x)), 'skipped text read: ' + JSON.stringify(s));
  const b = await blocks();
  for (const k of ['table', 'caption', 'footnote', 'margin text']) assert.ok(b.some(x => x.includes(k)), `no ${k} block: ${JSON.stringify(b)}`);
});

await check('a PDF whose chapters never come back still opens, without chapters, and says so', async () => {
  // As when an iPhone browser drops the PDF worker: the bookmark lookup never answers.
  const patched = await page.evaluate(() => {
    if (!globalThis.pdfjsLib) return false;
    // pdf.js's exports are read-only getters: swap in a copy.
    const orig = window.__gd = pdfjsLib, get = orig.getDocument;
    globalThis.pdfjsLib = { ...orig, GlobalWorkerOptions: orig.GlobalWorkerOptions };
    pdfjsLib.getDocument = (...a) => { const t = get(...a); return { promise: t.promise.then(pdf => { pdf.getOutline = () => new Promise(() => {}); return pdf; }) }; };
    return true;
  });
  assert.ok(patched, 'pdf.js not loaded');
  await click('#back').catch(() => {});
  const t = Date.now();
  await importFile('two-column.pdf');
  assert.ok(Date.now() - t < 12000, `took ${Date.now() - t} ms`);
  await waitFor(() => /without chapters/.test(document.getElementById('pnote').textContent), null, 3000);
  await page.evaluate(() => { globalThis.pdfjsLib = window.__gd; });
});

await check('tap a skipped table, include it, and it is read and saved', async () => {
  const n0 = (await sentences()).length;
  await click('#art p.sk[data-label="Skipped table"]');
  await page.waitForSelector('#skipsheet:not([hidden])');
  await click('#skone');
  await waitFor(n => document.querySelectorAll('#art span[data-i]').length > n, n0);
  const s = await sentences();
  assert.ok(s.some(x => /Revenue 10\.5 12\.25 14\.0/.test(x)), 'table text not included with its decimals: ' + JSON.stringify(s));
  assert.ok(!(await blocks()).includes('Skipped table'));
  // Survives a reload.
  await page.reload();
  await page.waitForSelector('#lib [data-id]');
  await click('#lib [data-id]');
  await waitFor(() => document.querySelectorAll('#art span[data-i]').length > 0);
  assert.ok((await sentences()).some(x => /Revenue 10\.5/.test(x)), 'not saved');
});

await check('show skipped text toggle hides them', async () => {
  await page.evaluate(() => { const c = document.getElementById('oShowskip'); c.checked = false; c.dispatchEvent(new Event('change')); });
  assert.equal(await page.$eval('#art', a => a.classList.contains('noskip')), true);
  assert.equal(await page.$eval('#art p.sk', p => getComputedStyle(p).display), 'none');
  await page.evaluate(() => { const c = document.getElementById('oShowskip'); c.checked = true; c.dispatchEvent(new Event('change')); });
});

await check('HTML: citations inline, caption, table and footnote skipped', async () => {
  await click('#back').catch(() => {});
  await importFile('sample.html');
  const s = await sentences();
  assert.ok(s.includes('Competition shapes strategy in every industry.'), JSON.stringify(s));
  const inl = await page.$$eval('#art span.sk', x => x.map(e => e.textContent));
  assert.ok(inl.some(t => /Porter, 1979/.test(t)) && inl.some(t => t.includes('[3]')), 'inline skips: ' + JSON.stringify(inl));
  const b = await blocks();
  for (const k of ['caption', 'table', 'footnote']) assert.ok(b.some(x => x.includes(k)), `no ${k}: ${JSON.stringify(b)}`);
  // Include all (both) citations.
  await click('#art span.sk');
  await page.waitForSelector('#skipsheet:not([hidden])');
  assert.equal(await page.$eval('#skall', x => x.textContent), 'Include all 2');
  await click('#skall');
  await waitFor(() => [...document.querySelectorAll('#art span[data-i]')].some(x => x.textContent.includes('(Porter, 1979)') && !x.querySelector('.sk')));
  const s2 = await sentences();
  assert.ok(s2.includes('Competition shapes strategy in every industry (Porter, 1979).') && s2.includes('It is measured in many ways [3].'), JSON.stringify(s2));
});

await check('voices get normalized text; the reader shows it as written', async () => {
  const i = await page.$$eval('#art span[data-i]', s => s.findIndex(x => x.textContent.includes('In 2019 the market grew')));
  assert.ok(i >= 0);
  await page.$eval(`#art span[data-i="${i}"]`, e => e.click());
  await page.evaluate(() => { window.__spoken = []; });
  await click('#pp');
  await waitFor(() => window.__spoken.length > 0);
  await click('#pp');
  const said = await page.evaluate(() => window.__spoken[0]);
  assert.equal(said, 'In twenty nineteen the market grew twelve point five percent to four point two billion dollars, about three times the nineteen ninety to nineteen ninety-five average.');
  assert.ok((await sentences()).includes('In 2019 the market grew 12.5% to $4.2 billion, about 3x the 1990-1995 average.'));
});

await check('reader parity: contents, double-tap, long-press menu and skip, sleep timer, mini player', async () => {
  if (!(await page.$eval('#reader', r => r.hidden))) await click('#back');
  if (await page.$eval('#addbox', b => b.hidden)) await click('#addtog');
  await page.fill('#ptitle', 'Parity');
  await page.fill('#paste', 'Chapter 1\n\nFirst chapter sentence one. First chapter sentence two. Sponsored content 1.\n\nChapter 2\n\nSecond chapter sentence one. Second chapter sentence two. Sponsored content 2.\n\nChapter 3\n\nThird chapter sentence one. Third chapter sentence two.');
  await click('#go');
  await waitFor(() => !document.getElementById('reader').hidden && [...document.querySelectorAll('#art span[data-i]')].some(s => s.textContent.includes('Third chapter')));
  const idxOf = t => page.$$eval('#art span[data-i]', (s, t) => { const x = s.find(e => e.textContent.includes(t)); return x ? +x.dataset.i : -1; }, t);
  const curText = () => page.$eval('#art span.cur', e => e.textContent);
  // Contents: three chapters, tap the third.
  await click('#tocbtn');
  await waitFor(() => document.querySelectorAll('#toclist [data-k]').length >= 3);
  await page.$$eval('#toclist [data-k]', b => b[2].click());
  await waitFor(() => /Chapter 3|Third chapter/.test(document.querySelector('#art span.cur')?.textContent || ''));
  // Double-tap a sentence: it plays from there.
  const i2 = await idxOf('Second chapter sentence one');
  await page.evaluate(() => { window.__spoken = []; });
  await page.$eval(`#art span[data-i="${i2}"]`, e => { e.click(); e.click(); });
  await waitFor(() => window.__spoken.length > 0);
  assert.equal(await page.evaluate(() => window.__spoken[0]), 'Second chapter sentence one.');
  await click('#pp');   // pause
  // Long press (touch) or right-click opens the menu; "Skip all like this" skips both sponsored lines.
  const sp = await idxOf('Sponsored content 1');
  if (IS.touch) {
    await page.evaluate(async i => {
      const el = document.querySelector(`#art span[data-i="${i}"]`), r = el.getBoundingClientRect();
      const fire = type => { const ev = new Event(type, { bubbles: true, cancelable: true }); const t = { clientX: r.x + 5, clientY: r.y + 5, target: el }; Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [t] }); el.dispatchEvent(ev); };
      fire('touchstart'); await new Promise(r => setTimeout(r, 650)); fire('touchend');
    }, sp);
  } else await page.$eval(`#art span[data-i="${sp}"]`, e => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await page.waitForSelector('#pmenu:not([hidden])');
  assert.equal(await page.$eval('#pmskipall', b => b.textContent), 'Skip all like this (2)');
  await click('#pmskipall');
  await waitFor(() => ![...document.querySelectorAll('#art span[data-i]')].some(s => s.textContent.includes('Sponsored')));
  assert.equal((await blocks()).filter(b => /text you skipped/.test(b)).length, 2);
  // Tap one back in: "Include all 2" restores both.
  await click('#art p.sk[data-label="Skipped text you skipped"]');
  await page.waitForSelector('#skipsheet:not([hidden])');
  await click('#skall');
  await waitFor(() => [...document.querySelectorAll('#art span[data-i]')].filter(s => s.textContent.includes('Sponsored')).length === 2);
  // Sleep timer at the end of the chapter: playing from chapter 1 stops before chapter 2.
  await page.$eval(`#art span[data-i="${await idxOf('First chapter sentence one')}"]`, e => e.click());
  await click('#sleepbtn');
  await click('#sleepsheet [data-at="chapter"]');
  await page.evaluate(() => { window.__spoken = []; });
  await click('#pp');
  await waitFor(() => document.getElementById('pp').getAttribute('aria-label') === 'Play' && window.__spoken.length > 0, null, 10000);
  const said = await page.evaluate(() => window.__spoken);
  assert.equal(said[said.length - 1], 'Sponsored content one.', JSON.stringify(said));
  assert.ok(!said.some(t => /Chapter 2|Second chapter/.test(t)), JSON.stringify(said));
  // Mini player: back to the library keeps the reading; play and pause from there; reopen.
  await click('#back');
  await page.waitForSelector('#mini:not([hidden])');
  assert.equal(await page.$eval('#mtitle', e => e.textContent), 'Parity');
  await page.evaluate(() => { window.__spoken = []; });
  await click('#mpp');
  await waitFor(() => window.__spoken.length > 0);
  await click('#mpp');
  await click('#mopen');
  await page.waitForSelector('#reader:not([hidden])');
});

await check('pronunciation: from the long-press word, applied to the voice, listed in Settings', async () => {
  if (await page.$eval('#reader', r => r.hidden)) await click('#mopen');
  const i = await page.$$eval('#art span[data-i]', s => +s.find(e => e.textContent.startsWith('Second chapter sentence one')).dataset.i);
  // Coming back to the reader scrolls to the current sentence: measure once that has settled.
  await page.evaluate(async () => { let y = -1, same = 0; while (same < 5) { await new Promise(r => setTimeout(r, 60)); same = scrollY === y ? same + 1 : 0; y = scrollY; } });
  // Right-click (desktop) or long press (touch) on the word "Second".
  const pt = await page.$eval(`#art span[data-i="${i}"]`, e => { const r = document.createRange(); r.setStart(e.firstChild, 2); r.setEnd(e.firstChild, 3); const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
  if (IS.touch) {
    await page.evaluate(async ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      const fire = type => { const ev = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y, target: el }] }); el.dispatchEvent(ev); };
      fire('touchstart'); await new Promise(r => setTimeout(r, 650)); fire('touchend');
    }, pt);
  } else await page.evaluate(([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y })), pt);
  await page.waitForSelector('#pmenu:not([hidden])');
  assert.equal(await page.$eval('#pmpron', b => b.textContent), 'Pronunciation of “Second”…');
  await click('#pmpron');
  await page.waitForSelector('#pronsheet:not([hidden])');
  assert.equal(await page.$eval('#pfrom', x => x.value), 'Second');
  await page.fill('#pto', 'SEK-und');
  await click('#psave');
  await waitFor(() => /SEK-und/.test(document.getElementById('pronlist').textContent));
  await page.evaluate(() => { window.__spoken = []; });
  await page.$eval(`#art span[data-i="${i}"]`, e => { e.click(); e.click(); });
  await waitFor(() => window.__spoken.length > 0);
  await click('#pp');
  assert.equal(await page.evaluate(() => window.__spoken[0]), 'SEK-und chapter sentence one.');
  assert.ok(await page.$eval(`#art span[data-i="${i}"]`, e => e.textContent.startsWith('Second')), 'the reader still shows the text as written');
  // Remove it again from Settings.
  await click('#pronlist [data-pi]');
  await click('#pdel');
  await waitFor(() => !/SEK-und/.test(document.getElementById('pronlist').textContent));
});

await check('notebook: grouped notes, search, edit, delete, jump, export', async () => {
  if (await page.$eval('#reader', r => r.hidden)) await click('#mopen');
  const addNote = async (t, text) => {
    const i = await page.$$eval('#art span[data-i]', (s, t) => +s.find(e => e.textContent.includes(t)).dataset.i, t);
    await page.$eval(`#art span[data-i="${i}"]`, e => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    await click('#pmnote');
    await page.waitForSelector('#sheet:not([hidden])');
    await page.fill('#ntext', text);
    await click('#nsave');
    await page.waitForSelector('#sheet', { state: 'hidden' });
  };
  await addNote('Third chapter sentence two', 'remember the third');
  await addNote('First chapter sentence one', 'opening thought');
  await click('#back');
  await click('#gonb');
  await page.waitForSelector('#nb:not([hidden])');
  await waitFor(() => document.querySelectorAll('#nblist li[data-n]').length === 2);
  assert.deepEqual(await page.$$eval('#nblist .tx', t => t.map(x => x.textContent)), ['opening thought', 'remember the third'], 'notes in reading order');
  assert.ok(await page.$eval('#nblist', l => /Parity/.test(l.textContent)));
  // Search.
  await page.fill('#nbq', 'third');
  await waitFor(() => document.querySelectorAll('#nblist li[data-n]').length === 1);
  await page.fill('#nbq', '');
  await waitFor(() => document.querySelectorAll('#nblist li[data-n]').length === 2);
  // Edit, then a library change mid-edit must not wipe the box.
  await page.$$eval('#nblist [data-nbe]', b => b[0].click());
  await page.waitForSelector('#nblist textarea');
  await page.fill('#nblist textarea', 'opening thought, revised');
  await page.evaluate(() => new BroadcastChannel('cheepify').postMessage('changed'));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await page.$eval('#nblist textarea', t => t.value), 'opening thought, revised');
  await click('#nblist [data-nbs]');
  await waitFor(() => [...document.querySelectorAll('#nblist .tx')].some(t => t.textContent === 'opening thought, revised'));
  // Export everything as Markdown.
  const [dl] = await Promise.all([page.waitForEvent('download'), click('#nbexp')]);
  const md = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
  assert.match(md, /^# Cheepify notebook/);
  assert.match(md, /### Parity[\s\S]*opening thought, revised[\s\S]*remember the third/);
  // Delete (two taps).
  // As a person does it: tap Delete, see "Sure?", tap that.
  await page.$$eval('#nblist [data-nbd]', b => b[1].click());
  await waitFor(() => [...document.querySelectorAll('#nblist [data-nbd]')].some(b => b.textContent === 'Sure?'));
  await page.$$eval('#nblist [data-nbd]', b => b.find(x => x.textContent === 'Sure?').click());
  await waitFor(() => document.querySelectorAll('#nblist li[data-n]').length === 1);
  // Tap a note: the reading opens at that sentence.
  await click('#nblist [data-nbj]');
  await page.waitForSelector('#reader:not([hidden])');
  await waitFor(() => /First chapter sentence one/.test(document.querySelector('#art span.cur')?.textContent || ''));
  assert.equal(await page.$eval('#nb', n => n.hidden), true);
});

// The library folder, with the browser's private file system standing in for a picked folder
// (same FileSystemDirectoryHandle API, no picker needed).
await check('library folder (Chromium): saves readings, imports a dropped file, follows another device', async () => {
  await click('#back').catch(() => {});
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const lib = await root.getDirectoryHandle('Cheepify', { create: true });
    const w = await (await lib.getFileHandle('dropped-note.txt', { create: true })).createWritable();
    await w.write('A dropped file becomes a reading. It has two sentences.'); await w.close();
    const db = await new Promise((ok, no) => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    await new Promise((ok, no) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put({ k: 'libHandle', v: { handle: lib, base: '' } }); t.oncomplete = ok; t.onerror = () => no(t.error); });
    db.close();
  });
  await page.reload();
  await waitFor(() => /Synced/.test(document.getElementById('libnote').textContent), null, 20000);
  // Every file under the library, as paths.
  const tree = () => page.evaluate(async () => {
    const out = [];
    const walk = async (h, pre) => { for await (const [n, c] of h.entries()) { if (c.kind === 'directory') await walk(c, pre + n + '/'); else out.push(pre + n); } };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify'), '');
    return out.sort();
  });
  const files = await tree();
  const titles = await page.$$eval('#lib [data-id]', l => l.length);
  assert.ok(files.includes('library.json') && files.includes('README.txt'), JSON.stringify(files));
  assert.ok(!files.includes('dropped-note.txt'), 'dropped file not moved: ' + JSON.stringify(files));
  assert.ok(files.includes('dropped-note/original.txt'), JSON.stringify(files));
  assert.equal(files.filter(f => f.endsWith('/reading.json')).length, titles);
  assert.ok(files.filter(f => f.endsWith('/notes.md')).length === titles);

  // Re-read original: the original file changed (as an importer fix would change its text); the
  // reading takes the new text and keeps its id.
  await page.evaluate(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    const w = await (await (await lib.getDirectoryHandle('dropped-note')).getFileHandle('original.txt')).createWritable();
    await w.write('A dropped file becomes a reading. It has two sentences. Now it has a third one.'); await w.close();
  });
  const rid = await page.$eval('#lib [data-reread]', b => b.dataset.reread);
  await page.$eval('#lib [data-reread]', b => b.click());
  await waitFor(() => /Read again from the original/.test(document.getElementById('status')?.textContent || document.body.textContent), null, 15000);
  const after = await page.evaluate(async id => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const row = await new Promise(ok => { const r = db.transaction('readings').objectStore('readings').get(id); r.onsuccess = () => ok(r.result); });
    db.close(); return row;
  }, rid);
  assert.equal(after.n, 3, 'reread sentence count ' + JSON.stringify(after));
  await page.$eval('#libnote', e => { e.textContent = ''; });
  await page.$eval('#libsync', e => e.click());
  await waitFor(() => /Synced/.test(document.getElementById('libnote').textContent));
  await new Promise(r => setTimeout(r, 2000)); // the position write after a re-read is delayed
  // A reading added before the latest importer fixes is read again by itself after a sync.
  await page.evaluate(async id => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    const w = await (await (await lib.getDirectoryHandle('dropped-note')).getFileHandle('original.txt')).createWritable();
    await w.write('A dropped file becomes a reading. It has two sentences. Now it has a third one. And a fourth.'); await w.close();
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    await new Promise(ok => { const t = db.transaction('readings', 'readwrite'); const st = t.objectStore('readings'); const g = st.get(id); g.onsuccess = () => st.put({ ...g.result, imp: 0 }); t.oncomplete = ok; });
    db.close();
  }, rid);
  await page.$eval('#libsync', e => e.click());
  await waitFor(async id => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const row = await new Promise(ok => { const r = db.transaction('readings').objectStore('readings').get(id); r.onsuccess = () => ok(r.result); });
    db.close(); return row && row.n === 4;
  }, rid, 20000);
  await waitFor(() => /Updated 1 reading/.test(document.getElementById('libnote').textContent), null, 10000);
  await new Promise(r => setTimeout(r, 2000));

  // Another device reads to sentence 1, and in Finder the reading is dragged into a new folder.
  await page.evaluate(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    const src = await lib.getDirectoryHandle('dropped-note');
    const dst = await (await lib.getDirectoryHandle('From my phone', { create: true })).getDirectoryHandle('dropped-note', { create: true });
    for await (const [n, h] of src.entries()) {
      let text = await (await h.getFile()).text();
      if (n === 'state.json') text = JSON.stringify({ ...JSON.parse(text), pos: 1, st: Date.now() + 1e6, device: 'iPhone' });
      const w = await (await dst.getFileHandle(n, { create: true })).createWritable(); await w.write(text); await w.close();
    }
    await lib.removeEntry('dropped-note', { recursive: true });
  });
  await page.$eval('#libnote', e => { e.textContent = ''; });
  await page.$eval('#libsync', e => e.click()); // inside the closed Settings panel
  await waitFor(() => /Synced/.test(document.getElementById('libnote').textContent));
  const row = await page.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const all = await new Promise(ok => { const r = db.transaction('readings').objectStore('readings').getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    return all.find(d => d.title.startsWith('dropped-note'));
  });
  assert.equal(row.pos, 1); assert.equal(row.folder, 'From my phone');
  await page.waitForSelector('#lib li.fold[data-fold="From my phone"]');

  // Moving it back to no folder in the app moves its directory back to the top level.
  await page.$eval('[data-tog="From my phone"]', e => e.click());
  await page.waitForSelector(`[data-mv="${row.id}"]`, { state: "attached" });
  await page.evaluate(id => { const s = document.querySelector(`[data-mv="${id}"]`); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); }, row.id);
  await waitFor(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    try { await lib.getDirectoryHandle('dropped-note'); return true; } catch { return false; }
  }, null, 10000);
}, IS.chromium);

// A library the iPhone app wrote (in the simulator) opens on the desktop as is, and the web
// leaves the iPhone's files byte for byte.
await check('library folder (Chromium): opens a library the iPhone wrote, same format', async () => {
  const fsp = await import('node:fs/promises');
  const base = path.join(FIX, 'library-from-iphone');
  const files = [];
  const walk = async d => { for (const e of await fsp.readdir(path.join(base, d), { withFileTypes: true })) { const p = d ? d + '/' + e.name : e.name; if (e.isDirectory()) await walk(p); else files.push([p, await fsp.readFile(path.join(base, p), 'utf8')]); } };
  await walk('');
  const c2 = await b.newContext(E.ctx), p2 = await c2.newPage();
  await p2.goto(APP); await p2.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {}); await p2.waitForSelector('#lib');
  await p2.evaluate(async files => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('FromPhone', { create: true });
    for (const [p, text] of files) {
      const parts = p.split('/'); let d = root;
      for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x, { create: true });
      const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(text); await w.close();
    }
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    await new Promise(ok => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put({ k: 'libHandle', v: { handle: root, base: '' } }); t.oncomplete = ok; });
    db.close();
  }, files);
  await p2.reload();
  await p2.waitForFunction(() => /Synced/.test(document.getElementById('libnote').textContent), null, { timeout: 20000 });
  const rows = await p2.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const all = await new Promise(ok => { const q = db.transaction('readings').objectStore('readings').getAll(); q.onsuccess = () => ok(q.result); });
    db.close(); return all.map(r => [r.title, r.folder, r.pos]).sort();
  });
  assert.deepEqual(rows, [['Dropped Ops', 'Operations', 0], ['Test', 'Operations', 1], ['two-column', 'Strategy', 0]]);
  assert.deepEqual(await p2.$$eval('#lib li.fold', l => l.map(x => x.dataset.fold)), ['Strategy', 'Operations']);
  const after = await p2.evaluate(async names => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('FromPhone');
    const out = {};
    for (const p of names) { const parts = p.split('/'); let d = root; for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x); out[p] = await (await (await d.getFileHandle(parts.at(-1))).getFile()).text(); }
    return out;
  }, files.filter(([p]) => /reading\.json|state\.json|notes\.json$/.test(p)).map(([p]) => p));
  for (const [p, text] of files) if (p in after) assert.equal(after[p], text, p + ' changed');
  await c2.close();
}, IS.chromium);

// Safari and Firefox keep the library in the browser: backup and restore moves it.
await check('backup and restore', async () => {
  if (!(await page.$eval('#reader', r => r.hidden))) await click('#back');
  const n = await page.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const c = await new Promise(ok => { const q = db.transaction('readings').objectStore('readings').count(); q.onsuccess = () => ok(q.result); });
    db.close(); return c;
  });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.$eval('#export', e => e.click())]);
  const c2 = await b.newContext(E.ctx), p2 = await c2.newPage();
  await p2.goto(APP); await p2.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {}); await p2.waitForSelector('#lib');
  await p2.setInputFiles('#importf', await dl.path());
  await p2.waitForFunction(n => /Restored (\d+)/.test(document.getElementById('status').textContent) && +document.getElementById('status').textContent.match(/\d+/)[0] === n, n);
  await p2.waitForSelector('#lib li.fold, #lib li.r');
  await c2.close();
});

await check('folders: list, hold-drag to move and reorder, rename, complete', async () => {
  const tap = sel => page.waitForSelector(sel, { timeout: 5000, state: 'attached' }).then(() => page.$eval(sel, e => e.click()));
  if (!(await page.$eval('#reader', r => r.hidden))) await click('#back');
  // Tall enough that the whole library is on screen, so drags don't need scrolling.
  if (!IS.touch) await page.setViewportSize({ width: 900, height: 3000 });
  await page.evaluate(() => scrollTo(0, 0));
  const order = () => page.$$eval('#lib li.fold', l => l.map(x => x.dataset.fold));
  const center = async sel => { const r = await (await page.$(sel)).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  // Press, hold past the 350 ms, drag in steps, release.
  const holdDrag = async (from, to, lift = 0) => {
    await page.$eval(from, e => e.scrollIntoView({ block: 'center' }));
    const [x0, y0] = await center(from);
    let [x1, y1] = await center(to);
    y1 -= lift;   // drop above the target's middle
    if (IS.touch) {
      // Synthetic touches: hold still past the 450 ms, then move in steps.
      await page.evaluate(async ([x0, y0, x1, y1]) => {
        const el = document.elementFromPoint(x0, y0);
        // WebKit won't construct Touch objects from script, so plain events carry the touch lists.
        const fire = (type, x, y) => {
          const ev = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y, target: el }] });
          Object.defineProperty(ev, 'changedTouches', { value: [{ clientX: x, clientY: y, target: el }] });
          el.dispatchEvent(ev);
        };
        fire('touchstart', x0, y0);
        await new Promise(r => setTimeout(r, 550));
        for (let k = 1; k <= 8; k++) fire('touchmove', x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8);
        fire('touchend', x1, y1);
      }, [x0, y0, x1, y1]);
    } else {
      await page.mouse.move(x0, y0); await page.mouse.down();
      await new Promise(r => setTimeout(r, 550));
      for (let k = 1; k <= 8; k++) await page.mouse.move(x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8);
      await page.mouse.up();
    }
    await new Promise(r => setTimeout(r, 450)); // taps right after a drag are swallowed on purpose
  };
  const folderOf = id => page.evaluate(async id => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const r = await new Promise(ok => { const q = db.transaction('readings').objectStore('readings').get(id); q.onsuccess = () => ok(q.result); });
    db.close(); return r.folder;
  }, id);
  const newFolder = async name => {
    // The library may still be settling from the previous step's sync; tap again if needed.
    for (let k = 0; k < 3 && !(await page.$('#fname')); k++) { await tap('#lib [data-new]'); await page.waitForSelector('#fname', { timeout: 1500 }).catch(() => {}); }
    await page.waitForSelector('#fname', { timeout: 5000 }).catch(async err => { throw new Error(err.message.slice(0, 300) + ' | new folder ' + name + ': fbar=' + await page.$eval('#fbar', f => f.outerHTML) + ' lib=' + await page.$eval('#lib', f => f.innerHTML.slice(0, 600))); });
    await page.type('#fname', name);
    await tap('#fok');
    await page.waitForSelector(`#lib li.fold[data-fold="${name}"]`);
  };
  await newFolder('Course A');
  await newFolder('Course Z');
  assert.deepEqual((await order()).filter(Boolean).slice(-2), ['Course A', 'Course Z']);
  // A reading from Unfiled (open by default) dragged onto Course A's header.
  const id = await page.$eval('#lib li.fold[data-fold=""] li.r', r => r.dataset.r);
  await holdDrag(`#lib li.r[data-r="${id}"] .open .t`, '#lib li.fold[data-fold="Course A"] .fhead .fn');
  await waitFor(id => document.querySelector(`#lib li.fold[data-fold="Course A"] li.r[data-r="${id}"]`), id, 5000)
    .catch(async () => { throw new Error('reading drag: ' + await page.$eval('#lib', l => [...l.querySelectorAll('li.fold')].map(f => f.dataset.fold + ':' + f.querySelectorAll('li.r').length).join(' '))); });
  assert.equal(await folderOf(id), 'Course A');
  assert.equal(await page.$eval('#reader', r => r.hidden), true, 'the drag opened the reading');
  // Course Z dragged above Course A.
  await holdDrag('#lib li.fold[data-fold="Course Z"] .fhead .fn', '#lib li.fold[data-fold="Course A"] .fhead', 15);
  await waitFor(() => { const o = [...document.querySelectorAll('#lib li.fold')].map(x => x.dataset.fold); return o.indexOf('Course Z') < o.indexOf('Course A'); }, null, 5000)
    .catch(async () => { throw new Error('folder reorder: ' + JSON.stringify(await order())); });
  const kvFolders = await page.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const r = await new Promise(ok => { const q = db.transaction('kv').objectStore('kv').get('folders'); q.onsuccess = () => ok(q.result); });
    db.close(); return r.v;
  });
  assert.ok(kvFolders.indexOf('Course Z') < kvFolders.indexOf('Course A'), JSON.stringify(kvFolders));
  // Rename Course A while a sync runs mid-typing.
  await tap('#lib [data-fren="Course A"]');
  await page.waitForSelector('#fname', { timeout: 5000 }).catch(async () => { throw new Error('rename: fbar=' + await page.$eval('#fbar', f => f.outerHTML)); });
  await page.$eval('#fname', i => { i.value = ''; });
  await page.type('#fname', 'Course');
  await page.evaluate(() => new BroadcastChannel('cheepify').postMessage('changed'));
  await page.$eval('#libsync', e => e.click());
  await new Promise(r => setTimeout(r, 400));
  await page.type('#fname', ' B');
  assert.equal(await page.$eval('#fname', i => i.value), 'Course B', 'typing was wiped');
  await tap('#fok');
  await page.waitForSelector('#lib li.fold[data-fold="Course B"]');
  assert.equal(await page.$('#lib li.fold[data-fold="Course A"]'), null);
  assert.equal(await folderOf(id), 'Course B');
  // On disk after a sync: the reading is in Course B, and Course A's directory is gone.
  if (IS.chromium) {
  await page.$eval('#libnote', e => { e.textContent = ''; });
  await page.$eval('#libsync', e => e.click());
  await waitFor(() => /Synced/.test(document.getElementById('libnote').textContent));
  const dirs = await page.evaluate(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    const out = [];
    for await (const [n, h] of lib.entries()) if (h.kind === 'directory') { out.push(n); for await (const [m] of h.entries()) out.push(n + '/' + m); }
    return out.sort();
  });
  assert.ok(dirs.some(d => d.startsWith('Course B/')), JSON.stringify(dirs));
  assert.ok(!dirs.some(d => d.startsWith('Course A')), JSON.stringify(dirs));
  }
  // Mark the reading complete: it disappears until Show completed is on.
  await tap(`#lib [data-more="${id}"]`);
  await tap(`#lib [data-done="${id}"]`);
  await waitFor(id => !document.querySelector(`#lib li.r[data-r="${id}"]`), id);
  assert.match(await page.$eval('#showdonel', e => e.textContent), /Show completed \(1\)/);
  await page.$eval('#showdone', c => { c.checked = true; c.dispatchEvent(new Event('change')); });
  await page.waitForSelector(`#lib li.r.done[data-r="${id}"]`);
  await tap(`#lib [data-done="${id}"]`);
  await waitFor(id => document.querySelector(`#lib li.r[data-r="${id}"]:not(.done)`), id);
  await page.$eval('#showdone', c => { c.checked = false; c.dispatchEvent(new Event('change')); });
  // Delete Course Z (two taps): it goes, nothing else changes.
  await tap('#lib [data-fdel="Course Z"]');
  await tap('#lib [data-fdel="Course Z"]');
  await waitFor(() => !document.querySelector('#lib li.fold[data-fold="Course Z"]'));
  assert.ok(await page.$('#lib li.fold[data-fold="Course B"]'));
});

await check('first run, install tip, import errors, offline', async () => {
  const c3 = await b.newContext(E.ctx), p3 = await c3.newPage();
  await p3.goto(APP);
  await p3.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {});
  await p3.waitForSelector('#welcome:not([hidden])');
  // The install tip shows on iPhone Safari only, until dismissed.
  assert.equal(await p3.$eval('#a2hs', e => !e.hidden), IS.touch, 'install tip');
  if (IS.touch) { await p3.$eval('#a2hsok', e => e.click()); await p3.reload(); await p3.waitForSelector('#lib'); assert.equal(await p3.$eval('#a2hs', e => e.hidden), true); }
  // Damaged and scanned PDFs get a plain explanation.
  await p3.setInputFiles('#file', path.join(FIX, 'broken.pdf'));
  await p3.waitForFunction(() => /broken\.pdf/.test(document.getElementById('status').textContent));
  assert.match(await p3.$eval('#status', e => e.textContent), /Couldn't open "broken\.pdf"\. The PDF may be damaged/);
  await p3.setInputFiles('#file', path.join(FIX, 'scanned.pdf'));
  await p3.waitForFunction(() => /scanned\.pdf/.test(document.getElementById('status').textContent));
  assert.match(await p3.$eval('#status', e => e.textContent), /scanned pages with no text/);
  // The sample reading: three chapters, and the welcome goes away.
  await p3.$eval('#wsample', e => e.click());
  await p3.waitForSelector('#reader:not([hidden])');
  assert.equal(await p3.$eval('#doctitle', e => e.textContent), 'Welcome to Cheepify');
  await p3.$eval('#tocbtn', e => e.click());
  assert.ok((await p3.$$eval('#toclist [data-k]', b => b.length)) >= 3);
  await p3.$eval('#tocclose', e => e.click());
  await p3.$eval('#back', e => e.click());
  assert.equal(await p3.$eval('#welcome', e => e.hidden), true);
  // Offline after the first load: the service worker serves the app.
  await c3.setOffline(true);
  await p3.reload();
  await p3.waitForSelector('#lib li.r', { timeout: 15000 });
  assert.ok(await p3.$eval('#lib', l => /Welcome to Cheepify/.test(l.textContent)));
  await c3.setOffline(false);
  await c3.close();
});

await check('15-second skips: buttons, J and L, mini player controls at every width', async () => {
  await click('#back').catch(() => {});
  // Thirty ten-word sentences: 15 s at 175 words a minute is about four of them.
  const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i + 1} has exactly ten words in it here.`).join(' ');
  await page.$eval('#paste', (t, v) => t.value = v, text);
  await page.$eval('#ptitle', t => t.value = 'Skip check');
  await click('#go');
  await waitFor(() => !document.getElementById('reader').hidden);
  const at = () => page.$eval('#art span.cur', e => +e.dataset.i);
  await page.$$eval('#art span[data-i]', s => s[10].click());
  await waitFor(() => +document.querySelector('#art span.cur').dataset.i === 10);
  await click('#fwd15'); assert.equal(await at(), 14);
  await click('#back15'); assert.equal(await at(), 10);
  if (!IS.touch) {
    await page.keyboard.press('l'); assert.equal(await at(), 14);
    await page.keyboard.press('j'); assert.equal(await at(), 10);
  }
  // On the library screen: title, back 15, play, forward 15, close, all on screen and 44 px or more.
  await click('#back');
  await waitFor(() => !document.getElementById('mini').hidden);
  const vw = await page.evaluate(() => innerWidth);
  const boxes = await page.$$eval('#mini button', b => b.map(x => { const r = x.getBoundingClientRect(); const c = getComputedStyle(x); return { id: x.id, x: r.x, r: r.right, w: r.width, h: r.height, vis: c.visibility !== 'hidden' && c.display !== 'none' && c.opacity !== '0', bg: c.backgroundColor, color: c.color }; }));
  assert.deepEqual(boxes.map(b => b.id), ['mopen', 'mback', 'mpp', 'mfwd', 'mclose']);
  for (const b of boxes.slice(1)) assert.ok(b.vis && b.w >= 44 && b.h >= 44 && b.x >= 0 && b.r <= vw, JSON.stringify(b));
  // The play button stands out from the bar (it was white on white on desktop).
  const pp = boxes.find(b => b.id === 'mpp');
  assert.notEqual(pp.bg, pp.color, JSON.stringify(pp));
  assert.notEqual(pp.bg, 'rgba(0, 0, 0, 0)', JSON.stringify(pp));
  await click('#mfwd'); await waitFor(() => /Sentence number 15/.test(document.getElementById('mchap').textContent) || true);
  await click('#mopen');
  await waitFor(() => !document.getElementById('reader').hidden);
  assert.equal(await at(), 14);
});

await check('voices: phones start on a device voice; a silent voice hands over in 3 s; debug info copies', async () => {
  const fresh = async (prefs, hang) => {
    const c = await b.newContext(E.ctx), q = await c.newPage();
    // The natural voice's worker starts but never answers (as on some iPhones), with no error.
    // (Playwright's routes don't reach worker requests in WebKit, so stub the worker itself.)
    if (hang) await c.addInitScript(() => { const W = window.Worker; window.Worker = function (u, o) { return /kokoro-worker/.test(String(u)) ? { postMessage() {}, terminate() {} } : new W(u, o); }; });
    // The natural voice model never arrives (as on a slow phone connection).
    await c.route(/huggingface\.co|hf\.co|cdn\.jsdelivr\.net\/npm\/kokoro/, () => {});
    await c.addInitScript(p => {
      window.__spoken = [];
      try { if (!localStorage.getItem('cheepify.prefs')) localStorage.setItem('cheepify.prefs', JSON.stringify(p)); } catch {}
      if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { window.__spoken.push(u.text); setTimeout(() => u.onstart && u.onstart(), 5); setTimeout(() => u.onend && u.onend(), 1500); };
    }, prefs);
    await q.goto(APP);
    await q.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {});
    await q.waitForSelector('#lib');
    await q.$eval('#paste', t => t.value = 'The first sentence is here. The second sentence follows it. A third one ends the test.');
    await q.$eval('#go', e => e.click());
    await q.waitForSelector('#reader:not([hidden])');
    return { c, q };
  };
  // A first visit: phones and tablets get a device voice, computers the natural voice.
  {
    const { c, q } = await fresh({ welcomed: true });
    const v = await q.evaluate(() => JSON.parse(localStorage.getItem('cheepify.prefs')).voice || '');
    assert.equal(v.startsWith('k:'), !IS_TOUCH, 'default voice ' + v);
    if (IS_TOUCH) {
      await q.$eval('#pp', e => e.click());
      await q.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 3000 });
    }
    // Copy debug info: one paste with the version, browser, voice and errors.
    await q.$eval('#copydebug', e => e.click());
    await q.waitForFunction(() => window.__debugInfo);
    const t = await q.evaluate(() => window.__debugInfo);
    for (const k of ['Cheepify cheepify-v', 'Browser:', 'Voice:', 'Natural voice:', 'Last errors:']) assert.ok(t.includes(k), k + ' missing:\n' + t);
    await c.close();
  }
  if (IS_TOUCH) {
    // A natural voice chosen on a phone: play never waits on it or asks anything; a device voice
    // reads at once and one line says why. Locked listening offers it, honest about the speed.
    const { c, q } = await fresh({ welcomed: true, mobileDevice: true, voice: 'k:af_heart', kokoroOk: true }, true);
    const t0 = Date.now();
    await q.$eval('#pp', e => e.click());
    await q.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 3000 });
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
    assert.ok(await q.$eval('#locksheet', e => e.hidden), 'play opened the prepare sheet');
    assert.match(await q.$eval('#pnote', e => e.textContent), /too slow to play live in this browser, so .* is reading/);
    await q.$eval('#pp', e => e.click());
    await q.$eval('#lockbtn', e => e.click());
    await q.waitForSelector('#locksheet:not([hidden])');
    assert.match(await q.$eval('#lkopts', e => e.textContent), /The next 5 minutes.*prepares in about/);
    assert.match(await q.$eval('#lkvoice', e => e.textContent), /about 4 times slower than speech/);
    // Preparing while the voice never starts (it hangs, no error): it gives up and says so.
    await q.evaluate(() => { window.__kQuietMs = 800; });
    await q.$eval('#lkgo', e => e.click());
    await q.waitForFunction(() => /Couldn't prepare: the natural voice didn't start/.test(document.getElementById('lkstatus').textContent), null, { timeout: 8000 }).catch(async e => { throw new Error(e.message + ' | ' + await q.evaluate(() => document.getElementById('lkstatus').textContent + ' | ' + document.getElementById('kstatus').textContent + ' | ' + window.__debugInfo)); });
    assert.equal(await q.$eval('#lkgo', e => e.textContent), 'Try again');
    await c.close();
  } else {
    // A computer whose natural voice doesn't arrive: a device voice is reading 3 seconds after play.
    const { c, q } = await fresh({ welcomed: true, webKokoro: true, voice: 'k:af_heart', kokoroOk: true });
    const t = Date.now();
    await q.$eval('#pp', e => e.click());
    await q.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 6000 });
    assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
    assert.match(await q.$eval('#pnote', e => e.textContent), /still downloading, so .* is reading for this session/);
    assert.equal(await q.$eval('#pp', e => e.getAttribute('aria-label')), 'Pause');
    await c.close();
    // A start that hangs on several threads retries once on one, then gives up and says so.
    const r = await fresh({ welcomed: true, webKokoro: true, voice: 'k:af_heart', kokoroOk: true }, true);
    await r.q.evaluate(() => { window.__kQuietMs = 800; });
    await r.q.$eval('#kdl', e => e.click());
    await r.q.waitForFunction(() => /could not load: the natural voice didn't start/.test(document.getElementById('kstatus').textContent), null, { timeout: 8000 }).catch(async e => { throw new Error(e.message + ' | ' + await r.q.evaluate(() => document.getElementById('kstatus').textContent)); });
    assert.equal(await r.q.evaluate(() => JSON.parse(localStorage.getItem('cheepify.prefs')).kThreads), 1);
    await r.c.close();
  }
});

await check('keyboard: sheets take focus, keep Tab inside, give it back', async () => {
  if (await page.$eval('#reader', r => r.hidden)) { if (await page.$('#mini:not([hidden])')) await click('#mopen'); else return; }
  await page.focus('#sleepbtn');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#sleepsheet:not([hidden])');
  await waitFor(() => document.getElementById('sleepsheet').contains(document.activeElement));
  for (let k = 0; k < 15; k++) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.getElementById('sleepsheet').contains(document.activeElement)), 'Tab left the sheet');
  await page.keyboard.press('Escape');
  await waitFor(() => document.activeElement && document.activeElement.id === 'sleepbtn');
}, !IS.touch);

await check('no page errors', async () => { assert.deepEqual(errors, []); });

  await b.close();
  if (failed) console.log(`${failed} check(s) failed in ${label}`);
  failedTotal += failed;
}
server.close();
if (failedTotal) { console.log(`\n${failedTotal} check(s) failed`); process.exit(1); }
console.log('\nall page checks passed');
