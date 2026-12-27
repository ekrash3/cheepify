// For you in the page, with a stand-in for the phone: off until asked, scan, list, reasons,
// dismiss, sources, add a free article, a cut-off one, offline.
//   node scripts/check-foryou.mjs [--shot dir]
import assert from 'node:assert/strict';
import { phone, shot } from './phone-stub.mjs';
const { page, errs, name, close } = await phone();
const snap = async n => { if (shot) await page.screenshot({ path: `${shot}/${n}.png`, fullPage: true }); };
const count = () => page.$$eval('#foryou li.r', x => x.length);
await page.evaluate(async () => {
  const store = await import('./js/store.js'), { toReading } = await import('./js/text.js');
  const r = toReading('What Is Strategy: cost and difference', ['Firms compete on cost.']);
  await store.addReading({ id: 'rr1', title: 'What Is Strategy: cost and difference', folder: '', n: 50, words: r.words, chapters: [], outline: [], pos: 49, notes: 0, updated: Date.now(), source: 'file', imp: 99 }, r.paras, r.skips);
});
await page.reload();
await page.waitForSelector('#foryou [data-don]'); await snap('off');
assert.equal(await page.evaluate(() => __t.scans || 0), 0, 'nothing is fetched before the person asks');
await page.click('#foryou [data-don]');
await page.waitForSelector('#foryou li.r'); await snap('three');
assert.equal(await count(), 3);
await page.click('#foryou [data-dall]'); assert.equal(await count(), 10); await snap('all');
assert.match(await page.textContent('#foryou li.r .why'), /Because you read What Is Strategy/);
assert.match(await page.textContent('#foryou li.r .t'), /cost strategy/);
const t2 = await page.textContent('#foryou li.r:nth-child(2) .t');
await page.click('#foryou li.r:nth-child(2) [data-dno]'); assert.equal(await count(), 9);
await page.click('#foryou [data-dpick]'); assert.match(await page.textContent('.dsrc'), /History Today.*answered 403/s); await snap('sources');
await page.click('#foryou [data-dpick]');
// A cut-off article from a paid source isn't added.
const add = async cut => { await page.evaluate(c => { __t.cut = c; }, cut); await page.click('#foryou li.r .open'); };
await add(true); await page.waitForFunction(() => /only sent the start/.test(document.querySelector('#foryou').textContent)); await snap('short');
await add(false); await page.waitForSelector('#reader:not([hidden])'); await page.click('#back');
await page.waitForFunction(() => document.querySelectorAll('#foryou li.r').length === 8);
// Refresh never brings back what was dismissed; offline keeps the list.
await page.click('#foryou [data-dscan]'); await page.waitForFunction(() => /Picked from/.test(document.querySelector('#foryou').textContent));
assert.ok(!(await page.textContent('#foryou')).includes(t2), 'a dismissed article stays gone');
await page.evaluate(() => { __t.offline = true; }); await page.click('#foryou [data-dscan]');
await page.waitForFunction(() => /Couldn't reach/.test(document.querySelector('#foryou').textContent)); assert.ok(await count() > 0);
// Reopening soon doesn't scan again.
await page.reload(); await page.waitForSelector('#foryou li.r'); assert.equal(await page.evaluate(() => __t.scans || 0), 0);
assert.deepEqual(errs, []);
await close(); console.log(`For you check passed (${name})`);
