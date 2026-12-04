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
  await page.waitForSelector('#lib li.fold[data-fold="From my phone"]');

  // Moving it back to no folder in the app moves its directory back to the top level.
  await page.$eval('[data-tog="From my phone"]', e => e.click());
  await page.waitForSelector(`[data-mv="${row.id}"]`);
  await page.evaluate(id => { const s = document.querySelector(`[data-mv="${id}"]`); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); }, row.id);
  await page.waitForFunction(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    try { await lib.getDirectoryHandle('dropped-note'); return true; } catch { return false; }
  }, { timeout: 10000 });
});

await check('folders: list, hold-drag to move and reorder, rename while syncing', async () => {
  const tap = sel => page.waitForSelector(sel, { timeout: 5000 }).then(() => page.$eval(sel, e => e.click()));
  // Tall enough that the whole library is on screen, so drags don't need scrolling.
  await page.setViewport({ width: 900, height: 3000 });
  await page.evaluate(() => scrollTo(0, 0));
  const order = () => page.$$eval('#lib li.fold', l => l.map(x => x.dataset.fold));
  const center = async sel => { const r = await (await page.$(sel)).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  // Press, hold past the 350 ms, drag in steps, release.
  const holdDrag = async (from, to) => {
    const [x0, y0] = await center(from);
    await page.mouse.move(x0, y0); await page.mouse.down();
    await new Promise(r => setTimeout(r, 450));
    const [x1, y1] = await center(to);
    for (let k = 1; k <= 8; k++) await page.mouse.move(x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8);
    await page.mouse.up();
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
    await page.waitForSelector('#fname', { timeout: 5000 }).catch(async () => { throw new Error('new folder ' + name + ': fbar=' + await page.$eval('#fbar', f => f.outerHTML) + ' lib=' + await page.$eval('#lib', f => f.innerHTML.slice(0, 600))); });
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
  await page.waitForFunction(id => document.querySelector(`#lib li.fold[data-fold="Course A"] li.r[data-r="${id}"]`), { timeout: 5000 }, id)
    .catch(async () => { throw new Error('reading drag: ' + await page.$eval('#lib', l => [...l.querySelectorAll('li.fold')].map(f => f.dataset.fold + ':' + f.querySelectorAll('li.r').length).join(' '))); });
  assert.equal(await folderOf(id), 'Course A');
  assert.equal(await page.$eval('#reader', r => r.hidden), true, 'the drag opened the reading');
  // Course Z dragged above Course A.
  await holdDrag('#lib li.fold[data-fold="Course Z"] .fhead .fn', '#lib li.fold[data-fold="Course A"] .fhead .fn');
  await page.waitForFunction(() => { const o = [...document.querySelectorAll('#lib li.fold')].map(x => x.dataset.fold); return o.indexOf('Course Z') < o.indexOf('Course A'); });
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
  await page.$eval('#libnote', e => { e.textContent = ''; });
  await page.$eval('#libsync', e => e.click());
  await page.waitForFunction(() => /Synced/.test(document.getElementById('libnote').textContent));
  const dirs = await page.evaluate(async () => {
    const lib = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cheepify');
    const out = [];
    for await (const [n, h] of lib.entries()) if (h.kind === 'directory') { out.push(n); for await (const [m] of h.entries()) out.push(n + '/' + m); }
    return out.sort();
  });
  assert.ok(dirs.some(d => d.startsWith('Course B/')), JSON.stringify(dirs));
  assert.ok(!dirs.some(d => d.startsWith('Course A')), JSON.stringify(dirs));
  // Mark the reading complete: it disappears until Show completed is on.
  await tap(`#lib [data-done="${id}"]`);
  await page.waitForFunction(id => !document.querySelector(`#lib li.r[data-r="${id}"]`), {}, id);
  assert.match(await page.$eval('#showdonel', e => e.textContent), /Show completed \(1\)/);
  await page.$eval('#showdone', c => { c.checked = true; c.dispatchEvent(new Event('change')); });
  await page.waitForSelector(`#lib li.r.done[data-r="${id}"]`);
  await tap(`#lib [data-done="${id}"]`);
  await page.waitForFunction(id => document.querySelector(`#lib li.r[data-r="${id}"]:not(.done)`), {}, id);
  await page.$eval('#showdone', c => { c.checked = false; c.dispatchEvent(new Event('change')); });
  // Delete Course Z (two taps): it goes, nothing else changes.
  await tap('#lib [data-fdel="Course Z"]');
  await tap('#lib [data-fdel="Course Z"]');
  await page.waitForFunction(() => !document.querySelector('#lib li.fold[data-fold="Course Z"]'));
  assert.ok(await page.$('#lib li.fold[data-fold="Course B"]'));
});

await check('no page errors', async () => { assert.deepEqual(errors, []); });

await b.close();
server.close();
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall page checks passed');
