// Movement and haptics in the page, with a stand-in for the phone and Reduce Motion off: what each
// control feels like, screens push and pop, sheets slide and drag shut, lists close up.
//   node scripts/check-motion.mjs [--shot dir]
import assert from 'node:assert/strict';
import { phone, shot } from './phone-stub.mjs';
const { page, errs, name, close } = await phone({ motion: true });
const wait = ms => page.waitForTimeout(ms), seen = s => page.isVisible(s);
const snap = async n => { if (shot) await page.screenshot({ path: `${shot}/${n}.png` }); };
const felt = async f => { await wait(60); await page.evaluate(() => { __t.felt = []; }); await f(); await wait(60); return page.evaluate(() => __t.felt.join()); };
const vt = () => page.evaluate(() => document.getAnimations().filter(a => /view-transition/.test(a.effect.pseudoElement || '')).length);
const settled = () => page.waitForFunction(() => !document.documentElement.dataset.nav);
await page.evaluate(async () => {
  const store = await import('./js/store.js'), { toReading } = await import('./js/text.js');
  for (let k = 0; k < 6; k++) { const r = toReading('Reading ' + k, Array.from({ length: 40 }, (_, i) => `Sentence ${i} of reading ${k} is here to be read. It has a second one too.`)); await store.addReading({ id: 'r' + k, title: 'Reading ' + k, folder: '', n: r.paras.flat().length, words: r.words, chapters: [], outline: [], pos: 5, notes: 0, updated: Date.now() - k, source: 'file', imp: 99 }, r.paras, r.skips); }
});
await page.reload(); await page.waitForSelector('#lib li.r'); await wait(800);
// Tabs click and cross over; the tab bar holds still.
assert.equal(await felt(() => page.click('#tabbar [data-tab=settings]')), 'selection'); await settled(); assert.ok(await seen('#setbox'));
await page.click('#hapticrow');
assert.equal(await page.isChecked('#hapticck'), false); assert.equal(await felt(() => page.click('#tabbar [data-tab=library]')), '', 'off means off'); await settled();
await page.click('#tabbar [data-tab=settings]'); await settled(); await page.click('#hapticrow'); await page.click('#tabbar [data-tab=library]'); await settled();
// The reader pushes in, and pops back to where the list was.
await page.evaluate(() => scrollTo(0, 120)); const y = await page.evaluate(() => scrollY);
await page.click('#lib [data-id=r3]'); await page.waitForFunction(() => document.documentElement.dataset.nav === 'push'); await wait(110); assert.ok(await vt() > 2, 'a push is under way'); await snap('push'); await settled();
assert.ok(await seen('#reader') && await seen('#player') && !(await seen('#home')) && !(await seen('#tabbar')));
// The player: every control is felt.
assert.equal(await felt(() => page.click('#pp')), 'medium'); assert.equal(await felt(() => page.click('#pp')), 'medium');
assert.equal(await felt(() => page.click('#fwd15')), 'rigid'); assert.equal(await felt(() => page.click('#next')), 'selection'); assert.equal(await felt(() => page.click('#rup')), 'selection');
for (let i = 0; i < 14; i++) await page.click('#rup'); assert.equal(await felt(() => page.click('#rup')), 'rigid', 'the end of the range is firmer');
const ticks = await felt(() => page.evaluate(async () => { const s = document.querySelector('#seek'); for (let v = 0; v <= +s.max; v += 2) { s.value = v; s.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 45)); } }));
assert.ok(ticks.split(',').length >= 12 && ticks.split(',').length <= 24, `${ticks.split(',').length} clicks along the bar`);
// Sheets slide in, slide out, and drag shut.
const path = await page.evaluate(async () => { document.querySelector('#sleepbtn').click(); const y = [], b = document.querySelector('#sleepsheet .sin'); for (let i = 0; i < 40; i++) { await new Promise(requestAnimationFrame); y.push(Math.round(b.getBoundingClientRect().top)); } return y; });
const top = () => page.$eval('#sleepsheet .sin', e => Math.round(e.getBoundingClientRect().top));
await wait(450); const open = await top(); assert.ok(new Set(path).size > 5 && path[0] > open + 100, path.join()); await snap('sheet');
const drag = (sel, dy) => page.evaluate(async ([q, d]) => {
  const el = document.querySelector(q), T = (t, y) => { const e = new Event(t, { bubbles: true, cancelable: true }); e.touches = t === 'touchend' ? [] : [{ clientX: 180, clientY: y }]; el.dispatchEvent(e); };
  T('touchstart', 500); for (let y = 0; y <= d; y += d / 10) { T('touchmove', 500 + y); await new Promise(r => setTimeout(r, 25)); } await new Promise(r => setTimeout(r, 40)); T('touchmove', 500 + d); T('touchend');
}, [sel, dy]);
await drag('#sleepsheet h3', 40); await wait(420); assert.ok(await seen('#sleepsheet') && Math.abs(await top() - open) < 2, 'a short drag springs back');
assert.match(await felt(() => drag('#sleepsheet h3', 200)), /soft/); await wait(420); assert.ok(!(await seen('#sleepsheet')) && await page.$eval('#sleepsheet', e => e.hidden));
await page.click('#sleepbtn'); await wait(450); assert.ok(Math.abs(await top() - open) < 2, 'and opens again in place'); await page.click('#sleepcancel'); await wait(350);
// A note with words in it isn't thrown away by a drag.
await page.click('#notebtn'); await wait(420); await page.fill('#ntext', 'keep me'); await drag('#sheet h3', 220); await wait(420); assert.ok(await seen('#sheet')); assert.equal(await page.inputValue('#ntext'), 'keep me'); await page.click('#ncancel'); await wait(350);
await page.click('#back'); await page.waitForFunction(() => document.documentElement.dataset.nav === 'pop'); await wait(120); await snap('pop'); await settled();
assert.ok(await seen('#home') && await seen('#mini') && await seen('#tabbar')); assert.ok(Math.abs(await page.evaluate(() => scrollY) - y) < 3, 'the list is where it was');
// From the mini player the reader rises, and goes back down.
await page.click('#mopen'); await wait(150); await snap('grow'); await settled(); await page.click('#back'); await page.waitForFunction(() => document.documentElement.dataset.nav === 'fall'); await settled();
// A reading that leaves: the rest close up.
await page.evaluate(() => scrollTo(0, 0)); await page.click('#lib li.r .more'); await wait(300); await page.click('#lib [data-done]'); await wait(60);
const moving = await page.evaluate(() => [...document.querySelectorAll('#lib li.r')].filter(e => e.getAnimations().length).length); assert.ok(moving >= 2, `${moving} rows moving`); await snap('row-leaving'); await wait(500);
assert.equal(await page.$$eval('.leaving', x => x.length), 0); assert.equal(await page.$$eval('#lib li.r', x => x.length), 5);
// Quick taps end up in the right place.
for (const t of ['discover', 'notes', 'settings', 'library', 'discover']) { await page.click(`#tabbar [data-tab=${t}]`); await wait(40); } await settled(); await wait(100);
assert.ok(await seen('#discover') && !(await seen('#lib')) && !(await seen('#nb')) && !(await seen('#setbox'))); assert.equal(await page.getAttribute('#tabbar [data-tab=discover]', 'aria-current'), 'page');
// Discover: a skeleton, then rows.
await page.click('[data-dnext]'); await settled(); await page.click('[data-don]'); await wait(30); await page.waitForSelector('#discover li.r'); await settled(); await snap('discover');
assert.deepEqual(errs, []);
await close(); console.log(`Motion check passed (${name})`);
