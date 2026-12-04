// Headless page checks: open the web app in headless Chrome, import the synthetic fixtures through
// the file picker, and check reading order, skipped text, including it, and that nothing errors.
//   npm run check
import path from 'node:path';
import assert from 'node:assert/strict';
import { ROOT, serve, browser } from './headless.mjs';

const FIX = path.join(ROOT, 'tests', 'fixtures');
const { server, url } = await serve();
const b = await browser();
const page = await b.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text()); });
let failed = 0;
const check = async (name, f) => {
  try { await f(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n     ', e.message.split('\n').slice(0, 6).join('\n      ')); }
};
const sentences = () => page.$$eval('#art span[data-i]', s => s.map(x => x.cloneNode(true)).map(x => { x.querySelectorAll('.sk').forEach(k => k.remove()); return x.textContent.trim(); }));
const blocks = () => page.$$eval('#art p.sk', s => s.map(x => x.dataset.label));
const importFile = async name => {
  const before = await page.$$eval('#lib [data-id]', l => l.length).catch(() => 0);
  const input = await page.$('#file');
  await input.uploadFile(path.join(FIX, name));
  await page.waitForFunction(() => !document.getElementById('reader').hidden && document.querySelectorAll('#art span[data-i]').length > 0, { timeout: 20000 });
  return before;
};

// Record what the device voice is asked to say (headless Chrome has no voices).
await page.evaluateOnNewDocument(() => {
  window.__spoken = [];
  if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); };
});
await page.goto(url + '/app/index.html');
await page.waitForSelector('#file', { hidden: true });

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

await check('tap a skipped table, include it, and it is read and saved', async () => {
  const n0 = (await sentences()).length;
  await page.click('#art p.sk[data-label="Skipped table"]');
  await page.waitForSelector('#skipsheet:not([hidden])');
  await page.click('#skone');
  await page.waitForFunction(n => document.querySelectorAll('#art span[data-i]').length > n, {}, n0);
  const s = await sentences();
  assert.ok(s.some(x => /Revenue 10\.5 12\.25 14\.0/.test(x)), 'table text not included with its decimals: ' + JSON.stringify(s));
  assert.ok(!(await blocks()).includes('Skipped table'));
  // Survives a reload.
  await page.reload();
  await page.waitForSelector('#lib [data-id]');
  await page.click('#lib [data-id]');
  await page.waitForFunction(() => document.querySelectorAll('#art span[data-i]').length > 0);
  assert.ok((await sentences()).some(x => /Revenue 10\.5/.test(x)), 'not saved');
});

await check('show skipped text toggle hides them', async () => {
  await page.evaluate(() => { const c = document.getElementById('oShowskip'); c.checked = false; c.dispatchEvent(new Event('change')); });
  assert.equal(await page.$eval('#art', a => a.classList.contains('noskip')), true);
  assert.equal(await page.$eval('#art p.sk', p => getComputedStyle(p).display), 'none');
  await page.evaluate(() => { const c = document.getElementById('oShowskip'); c.checked = true; c.dispatchEvent(new Event('change')); });
});

await check('HTML: citations inline, caption, table and footnote skipped', async () => {
  await page.click('#back').catch(() => {});
  await importFile('sample.html');
  const s = await sentences();
  assert.ok(s.includes('Competition shapes strategy in every industry.'), JSON.stringify(s));
  const inl = await page.$$eval('#art span.sk', x => x.map(e => e.textContent));
  assert.ok(inl.some(t => /Porter, 1979/.test(t)) && inl.some(t => t.includes('[3]')), 'inline skips: ' + JSON.stringify(inl));
  const b = await blocks();
  for (const k of ['caption', 'table', 'footnote']) assert.ok(b.some(x => x.includes(k)), `no ${k}: ${JSON.stringify(b)}`);
  // Include all (both) citations.
  await page.click('#art span.sk');
  await page.waitForSelector('#skipsheet:not([hidden])');
  assert.equal(await page.$eval('#skall', x => x.textContent), 'Include all 2');
  await page.click('#skall');
  await page.waitForFunction(() => [...document.querySelectorAll('#art span[data-i]')].some(x => x.textContent.includes('(Porter, 1979)') && !x.querySelector('.sk')));
  const s2 = await sentences();
  assert.ok(s2.includes('Competition shapes strategy in every industry (Porter, 1979).') && s2.includes('It is measured in many ways [3].'), JSON.stringify(s2));
});

await check('voices get normalized text; the reader shows it as written', async () => {
  const i = await page.$$eval('#art span[data-i]', s => s.findIndex(x => x.textContent.includes('In 2019 the market grew')));
  assert.ok(i >= 0);
  await page.$eval(`#art span[data-i="${i}"]`, e => e.click());
  await page.evaluate(() => { window.__spoken = []; });
  await page.click('#pp');
  await page.waitForFunction(() => window.__spoken.length > 0);
  await page.click('#pp');
  const said = await page.evaluate(() => window.__spoken[0]);
  assert.equal(said, 'In twenty nineteen the market grew twelve point five percent to four point two billion dollars, about three times the nineteen ninety to nineteen ninety-five average.');
  assert.ok((await sentences()).includes('In 2019 the market grew 12.5% to $4.2 billion, about 3x the 1990-1995 average.'));
});

// The library folder, with the browser's private file system standing in for a picked folder
// (same FileSystemDirectoryHandle API, no picker needed).
await check('library folder: saves readings, imports a dropped file, follows another device', async () => {
  await page.click('#back').catch(() => {});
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
  await page.waitForFunction(() => /Synced/.test(document.getElementById('libnote').textContent), { timeout: 20000 });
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
  await page.waitForFunction(() => /Synced/.test(document.getElementById('libnote').textContent));
  const row = await page.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('cheepify', 1); r.onsuccess = () => ok(r.result); });
    const all = await new Promise(ok => { const r = db.transaction('readings').objectStore('readings').getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    return all.find(d => d.title.startsWith('dropped-note'));
  });
  assert.equal(row.pos, 1); assert.equal(row.folder, 'From my phone');
  assert.ok(await page.$$eval('#chips .chip', c => c.some(x => x.textContent.startsWith('From my phone'))), 'folder chip missing');

  // Moving it back to no folder in the app moves its directory back to the top level.
  await page.evaluate(id => { const s = document.querySelector(`[data-mv="${id}"]`); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); }, row.id);
  await page.waitForFunction(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    try { await lib.getDirectoryHandle('dropped-note'); return true; } catch { return false; }
  }, { timeout: 10000 });
});

await check('folders: create, rename while syncing, and the library folder follows', async () => {
  const tap = sel => page.waitForSelector(sel, { timeout: 5000 }).then(() => page.$eval(sel, e => e.click())).catch(async e => { throw new Error(sel + ': ' + e.message + ' fbar=' + await page.$eval('#fbar', f => f.outerHTML) + ' chips=' + await page.$eval('#chips', f => f.textContent)); });
  const chip = t => page.$$eval('#chips .chip', (c, t) => c.some(x => x.textContent.startsWith(t)), t);
  await tap('#chips [data-new]');
  await page.waitForSelector('#fname', { timeout: 5000 }).catch(async e => { throw new Error('fname: fbar=' + await page.$eval('#fbar', f => f.outerHTML) + ' reader hidden=' + await page.$eval('#reader', r => r.hidden)); });
  await page.type('#fname', 'Course A');
  await tap('#fok');
  await page.waitForFunction(() => [...document.querySelectorAll('#chips .chip')].some(x => x.textContent.startsWith('Course A')));
  // Course A is selected and empty; show everything and move the dropped reading in.
  await tap('#chips [data-f="all"]');
  const id = await page.$eval('#lib [data-id]', b => b.dataset.id);
  await page.evaluate(id => { const s = document.querySelector(`[data-mv="${id}"]`); s.value = 'Course A'; s.dispatchEvent(new Event('change', { bubbles: true })); }, id);
  await tap('#chips [data-f="Course A"]');
  await tap('#fren');
  await page.waitForSelector('#fname', { timeout: 5000 }).catch(async e => { throw new Error('fname: fbar=' + await page.$eval('#fbar', f => f.outerHTML) + ' reader hidden=' + await page.$eval('#reader', r => r.hidden)); });
  await page.$eval('#fname', i => { i.value = ''; });
  await page.type('#fname', 'Course');
  // A sync or another tab changes the library mid-typing: the box must keep its text.
  await page.evaluate(() => new BroadcastChannel('cheepify').postMessage('changed'));
  await tap('#libsync');
  await new Promise(r => setTimeout(r, 400));
  await page.type('#fname', ' B');
  assert.equal(await page.$eval('#fname', i => i.value), 'Course B', 'typing was wiped');
  await tap('#fok');
  await page.waitForFunction(() => [...document.querySelectorAll('#chips .chip')].some(x => x.textContent.startsWith('Course B')));
  assert.ok(!(await chip('Course A')), 'old folder still listed');
  // After a sync, the reading sits in Course B on disk and the old directory is gone.
  await page.$eval('#libnote', e => { e.textContent = ''; });
  await tap('#libsync');
  await page.waitForFunction(() => /Synced/.test(document.getElementById('libnote').textContent));
  const dirs = await page.evaluate(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    const out = [];
    for await (const [n, h] of lib.entries()) if (h.kind === 'directory') { out.push(n); for await (const [m] of h.entries()) out.push(n + '/' + m); }
    return out.sort();
  });
  assert.ok(dirs.some(d => d.startsWith('Course B/')), JSON.stringify(dirs));
  assert.ok(!dirs.some(d => d.startsWith('Course A')), JSON.stringify(dirs));
  assert.ok(await chip('Course B') && !(await chip('Course A')), 'rename undone by the sync');
});

await check('no page errors', async () => { assert.deepEqual(errors, []); });

await b.close();
server.close();
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall page checks passed');
