// The natural voice for real: downloads the Kokoro model (about 90 MB, once; browser profiles are
// kept in ../local/cheepify-pw so later runs use the cache), then checks Heart is the default,
// the first play downloads and plays, MP3 export, the metered-connection prompt, and measures
// Kokoro's real-time factor (seconds of work per second of audio).
//   npm run check:kokoro                 Chromium and WebKit (iPhone viewport)
//   npm run check:kokoro -- webkit       one engine
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright';
import { ROOT, serve } from './headless.mjs';

const PROFILES = path.join(ROOT, '..', 'local', 'cheepify-pw');
const IPHONE_17 = { ...devices['iPhone 16'], viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 }, deviceScaleFactor: 3 };
const ENGINES = { chromium: { type: chromium, ctx: { viewport: { width: 1280, height: 900 } } }, webkit: { type: webkit, ctx: IPHONE_17 } };
const only = process.argv[2];
// A fixed port keeps the origin, so the model cached by the last run is reused.
process.env.CHEEPIFY_PORT ||= '5190';
const { server, url } = await serve();
// CHEEPIFY_URL=https://ekrash3.github.io/cheepify/ checks the hosted app instead of a local copy.
const APP = process.env.CHEEPIFY_URL || url + '/app/index.html';
const BASE = process.env.CHEEPIFY_URL ? new URL('.', process.env.CHEEPIFY_URL).href.replace(/\/$/, '') : url + '/app';
const results = {};
let failed = 0;

for (const [label, E] of Object.entries(ENGINES)) {
  if (only && only !== label) continue;
  console.log(`\n== ${label} ==`);
  const ctx = await E.type.launchPersistentContext(path.join(PROFILES, label), { ...E.ctx, acceptDownloads: true });
  const page = ctx.pages()[0] || await ctx.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const check = async (name, f) => { try { await f(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n     ', String(e.message).split('\n').slice(0, 5).join('\n      ')); } };
  await page.goto(APP);
  await page.evaluate(() => { localStorage.clear(); indexedDB.deleteDatabase('cheepify'); });
  await page.reload(); await page.waitForSelector('#lib');
  await page.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => console.log('     (not cross-origin isolated)'));

  const PHONE = label === 'webkit';   // WebKit at iPhone size: a phone browser
  await check(PHONE ? 'phones default to a device voice; Heart is listed as preparing ahead' : 'Heart is the default voice on computers', async () => {
    if (PHONE) {
      await page.waitForFunction(() => document.getElementById('voice').value.startsWith('d:') || document.getElementById('voice').value === '');
      assert.ok(await page.$eval('#voice', s => [...s.querySelectorAll('optgroup')].some(g => g.label === 'Natural voice (prepares ahead)')));
    } else await page.waitForFunction(() => document.getElementById('voice').value === 'k:af_heart');
  });

  await check(PHONE ? 'Heart on a phone: play reads with a device voice at once; Locked listening downloads Heart and plays it' : 'first play: the model downloads (with progress), then Heart plays', async () => {
    await page.evaluate(() => { if (document.getElementById('addbox').hidden) document.getElementById('addtog').click(); }); await page.fill('#ptitle', 'Kokoro check');
    await page.fill('#paste', 'The quick brown fox jumps over the lazy dog. It was 1985, and prices rose 12%. Then the reading ends here.');
    await page.$eval('#go', e => e.click());
    await page.waitForSelector('#reader:not([hidden])');
    if (PHONE) {
      await page.selectOption('#voice', 'k:af_heart');
      await page.$eval('#pp', e => e.click());
      await page.waitForFunction(() => /too slow to play live in this browser/.test(document.getElementById('pnote').textContent), null, { timeout: 3000 });
      assert.ok(await page.$eval('#locksheet', e => e.hidden), 'play opened the prepare sheet');
      await page.$eval('#pp', e => e.click());
      await page.$eval('#lockbtn', e => e.click());
      await page.waitForSelector('#locksheet:not([hidden])');
      const est = await page.$eval('#lkopts', e => e.textContent);
      console.log('      ' + est.replace(/\s+/g, ' ').slice(0, 160));
      const t0 = Date.now();
      await page.$eval('#lkgo', e => e.click());
      await page.waitForSelector('#locksheet', { state: 'hidden', timeout: 10 * 60000 });
      console.log(`      downloaded and prepared in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      if (await page.$eval('#laudio', a => a.paused)) await page.$eval('#pp', e => e.click());
      await page.waitForFunction(() => !document.getElementById('laudio').paused && document.getElementById('laudio').currentTime > 0.2, null, { timeout: 20000 });
      await page.$eval('#lockoff', e => e.click());
      // The benchmark runs once the model is loaded and idle.
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('cheepify.prefs')).kBench, null, { timeout: 120000 });
      console.log('      benchmark ' + JSON.stringify(await page.evaluate(() => JSON.parse(localStorage.getItem('cheepify.prefs')).kBench)));
      return;
    }
    // Downloading takes longer than 3 seconds, so a device voice would take over the first play:
    // download first, as the Voices button does, then play.
    await page.$eval('#kdl', e => e.click());
    await page.waitForFunction(() => /downloaded and works offline/.test(document.getElementById('kstatus').textContent), null, { timeout: 10 * 60000 });
    const notes = new Set();
    const watch = setInterval(async () => { try { notes.add(await page.$eval('#pnote', e => e.textContent)); } catch {} }, 250);
    const t0 = Date.now();
    await page.$eval('#pp', e => e.click());
    await page.waitForFunction(() => document.getElementById('pnote').textContent.startsWith('Finished.'), null, { timeout: 10 * 60000 });
    clearInterval(watch);
    console.log(`      first play to the end: ${((Date.now() - t0) / 1000).toFixed(1)} s; notes seen: ${[...notes].filter(n => /Download|ready/i.test(n)).slice(0, 3).join(' | ')}`);
    assert.ok(![...notes].some(n => /reading for this session/.test(n)), 'fell back to a device voice: ' + [...notes].join(' | '));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cheepify.prefs')).kBench, null, { timeout: 120000 });
    console.log('      benchmark ' + JSON.stringify(await page.evaluate(() => JSON.parse(localStorage.getItem('cheepify.prefs')).kBench)));
  });

  await check('real-time factor', async () => {
    const r = await page.evaluate(async base => {
      const k = await import(base + '/js/speech.js');
      const text = 'Strategy is about combining activities so that they fit and reinforce each other, which locks out imitators and creates a chain that is as strong as its strongest link.';
      await k.kokoroGenerate('Warm up.', 'af_heart', 1);
      const runs = [];
      for (let i = 0; i < 3; i++) { const t = performance.now(); const d = await k.kokoroGenerate(text, 'af_heart', 1); runs.push((performance.now() - t) / 1000 / (d.audio.length / d.sr)); }
      return { rtf: runs.reduce((a, b) => a + b) / runs.length, runs, threads: navigator.hardwareConcurrency };
    }, BASE);
    results[label] = r;
    console.log(`      RTF ${r.rtf.toFixed(2)} (runs ${r.runs.map(x => x.toFixed(2)).join(', ')}; ${r.threads} cores)`);
  });

  await check('MP3 export', async () => {
    await page.$eval('#expbtn', e => e.click());
    await page.waitForSelector('#expsheet:not([hidden])');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5 * 60000 }), page.$eval('#exgo', e => e.click())]);
    const buf = await fs.readFile(await dl.path());
    assert.ok(buf.length > 5000, 'tiny file: ' + buf.length);
    assert.ok((buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) || buf.slice(0, 3).toString() === 'ID3', 'not an MP3');
    console.log(`      ${dl.suggestedFilename()} ${(buf.length / 1024).toFixed(0)} KB`);
    await page.$eval('#excancel', e => e.click());
  });

  await check('locked listening: prepare, play, highlight follows the audio, lock-screen info, cache', async () => {
    await page.$$eval('#art span[data-i]', s => s[0].click());   // from the top
    await page.$eval('#lockbtn', e => e.click());
    await page.waitForSelector('#locksheet:not([hidden])');
    assert.equal(await page.$$eval('#lkopts input', x => x.length), 4);
    const t0 = Date.now();
    await page.$eval('#lkgo', e => e.click());
    await page.waitForSelector('#locksheet', { state: 'hidden', timeout: 5 * 60000 });
    console.log(`      prepared in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await page.waitForSelector('#lockrow:not([hidden])');
    // Playing (if the browser blocked autoplay, play is one tap).
    if (await page.$eval('#laudio', a => a.paused)) await page.$eval('#pp', e => e.click());
    await page.waitForFunction(() => !document.getElementById('laudio').paused && document.getElementById('laudio').currentTime > 0.2, null, { timeout: 20000 })
      .catch(async e => { throw new Error(e.message + ' ' + JSON.stringify(await page.evaluate(() => { const a = document.getElementById('laudio'); return { paused: a.paused, t: a.currentTime, rs: a.readyState, err: a.error && a.error.code, src: !!a.src, note: document.getElementById('pnote').textContent, sheet: document.getElementById('locksheet').hidden, lkst: document.getElementById('lkstatus').textContent }; }))); });
    const info = await page.evaluate(() => ({ title: navigator.mediaSession?.metadata?.title, dur: document.getElementById('laudio').duration }));
    assert.equal(info.title, 'Kokoro check');
    // Seek the audio to the second sentence: the highlight follows.
    await page.evaluate(() => { const a = document.getElementById('laudio'); a.pause(); a.currentTime = a.duration * 0.55; a.dispatchEvent(new Event('timeupdate')); });
    await page.waitForFunction(() => /1985|prices/.test(document.querySelector('#art span.cur')?.textContent || ''));
    // Tapping a sentence seeks the audio.
    await page.$$eval('#art span[data-i]', s => s[0].click());
    await page.waitForFunction(() => document.getElementById('laudio').currentTime < 0.5);
    // Stop, then prepare the same again: it comes from the cache at once.
    await page.$eval('#lockoff', e => e.click());
    await page.$eval('#lockbtn', e => e.click());
    await page.waitForSelector('#locksheet:not([hidden])');
    const t1 = Date.now();
    await page.$eval('#lkgo', e => e.click());
    await page.waitForSelector('#locksheet', { state: 'hidden' });
    assert.ok(Date.now() - t1 < 3000, 'not from the cache: ' + (Date.now() - t1) + ' ms');
    assert.match(await page.$eval('#pnote', e => e.textContent), /Prepared earlier/);
    // ...and actually plays (WebKit couldn't play a blob straight out of IndexedDB).
    if (await page.$eval('#laudio', a => a.paused)) await page.$eval('#pp', e => e.click());
    await page.waitForFunction(() => document.getElementById('laudio').currentTime > 0.2, null, { timeout: 20000 })
      .catch(async e => { throw new Error('cached audio did not play: ' + JSON.stringify(await page.evaluate(() => { const a = document.getElementById('laudio'); return { paused: a.paused, err: a.error && a.error.code, note: document.getElementById('pnote').textContent }; }))); });
    await page.$eval('#lockoff', e => e.click());
  });

  if (!PHONE) await check('a voice that stalls mid-reading recovers on one thread; the speed line shows how it runs', async () => {
    const p3 = await ctx.newPage();
    // Drop the second generation request on the floor (after audio has started), like the stall seen on a phone.
    await p3.addInitScript(() => {
      const post = Worker.prototype.postMessage; let gens = 0;
      Worker.prototype.postMessage = function (m, ...r) { if (m && m.type === 'gen' && ++gens === 2) return; return post.call(this, m, ...r); };
      const p = JSON.parse(localStorage.getItem('cheepify.prefs') || '{}'); delete p.kThreads; p.kdebug = true; p.voice = 'k:af_heart'; p.kokoroOk = true; localStorage.setItem('cheepify.prefs', JSON.stringify(p));
    });
    await p3.goto(APP); await p3.waitForSelector('#lib');
    await p3.evaluate(() => { window.__notes = []; new MutationObserver(() => window.__notes.push(document.getElementById('pnote').textContent)).observe(document.getElementById('pnote'), { childList: true, characterData: true, subtree: true }); });
    // Loaded in the background (as on any later visit), so the 3-second rule isn't what's tested here.
    await p3.waitForFunction(() => /downloaded and works offline/.test(document.getElementById('kstatus').textContent), null, { timeout: 120000 });
    await p3.evaluate(() => { if (document.getElementById('addbox').hidden) document.getElementById('addtog').click(); });
    await p3.fill('#paste', 'Strategy is about combining activities so that they fit and reinforce each other, which locks out imitators and creates a chain that is as strong as its strongest link. A short second sentence.');
    await p3.$eval('#go', e => e.click());
    await p3.waitForSelector('#reader:not([hidden])');
    const t0 = Date.now();
    await p3.$eval('#pp', e => e.click());
    await p3.waitForFunction(() => window.__notes.some(n => /restarting on a single/.test(n)), null, { timeout: 120000 })
      .catch(async e => { throw new Error(e.message + ' notes: ' + JSON.stringify(await p3.evaluate(() => [...new Set(window.__notes)]))); });
    await p3.waitForFunction(() => document.getElementById('pnote').textContent.startsWith('Finished.'), null, { timeout: 180000 });
    console.log(`      stalled, restarted on one thread, finished in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    assert.equal(await p3.evaluate(() => JSON.parse(localStorage.getItem('cheepify.prefs')).kThreads), 1);
    const line = await p3.$eval('#kdebug', e => e.textContent);
    console.log('      ' + line);
    assert.match(line, /1 thread .*RTF/);
    await p3.evaluate(() => { const p = JSON.parse(localStorage.getItem('cheepify.prefs')); delete p.kThreads; delete p.kdebug; localStorage.setItem('cheepify.prefs', JSON.stringify(p)); });
    await p3.close();
  });

  await check('on mobile data, asks before downloading; "Use a device voice" switches', async () => {
    const p2 = await ctx.newPage();
    await p2.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, type: 'cellular', effectiveType: '4g' } }));
    await p2.goto(APP);
    await p2.evaluate(() => { const p = JSON.parse(localStorage.getItem('cheepify.prefs') || '{}'); delete p.kokoroOk; p.voice = 'k:af_heart'; localStorage.setItem('cheepify.prefs', JSON.stringify(p)); });
    await p2.reload(); await p2.waitForSelector('#lib');
    await p2.evaluate(() => { if (document.getElementById('addbox').hidden) document.getElementById('addtog').click(); });
    await p2.fill('#paste', 'A second reading for the data saver check. It has two sentences.');
    await p2.$eval('#go', e => e.click());
    await p2.waitForSelector('#reader:not([hidden])');
    await p2.$eval('#pp', e => e.click());
    if (PHONE) {
      // On a phone the natural voice prepares ahead: the question comes on Prepare.
      await p2.$eval('#pp', e => e.click());
      await p2.$eval('#lockbtn', e => e.click());
      await p2.waitForSelector('#locksheet:not([hidden])');
      await p2.$eval('#lkgo', e => e.click());
      await p2.waitForSelector('#ksheet:not([hidden])');
      await p2.$eval('#kno', e => e.click());
      await p2.waitForFunction(() => /Couldn't prepare/.test(document.getElementById('lkstatus').textContent));
    } else {
      await p2.waitForSelector('#ksheet:not([hidden])');
      await new Promise(r => setTimeout(r, 3500));   // the 3-second rule waits while the question is open
      assert.equal(await p2.$eval('#ksheet', e => e.hidden), false);
      await p2.$eval('#kno', e => e.click());
      await p2.waitForFunction(() => !JSON.parse(localStorage.getItem('cheepify.prefs')).voice.startsWith('k:'));
    }
    await p2.close();
  });

  if (errors.length) { failed++; console.log('FAIL page errors', errors); }
  await ctx.close();
}
server.close();
await fs.writeFile(path.join(PROFILES, 'rtf.json'), JSON.stringify({ when: new Date().toISOString(), ...results }, null, 2));
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall Kokoro checks passed');
