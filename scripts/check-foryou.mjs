// The iPhone tabs, haptics and For you in the page, with a stand-in for the phone: setup shows the
// catalog and fetches nothing, scan, reasons, dismiss, sources, a cut-off article then a sign-in,
// adding from the site, offline.
//   node scripts/check-foryou.mjs [--shot dir]
import assert from 'node:assert/strict';
import { phone, shot } from './phone-stub.mjs';
const { page, errs, name, close } = await phone({ scheme: process.env.SCHEME || 'light' });
const snap = async n => { if (shot) { await page.waitForTimeout(350); await page.screenshot({ path: `${shot}/${n}.png` }); } };
const count = () => page.$$eval('#foryou li.r', x => x.length), text = () => page.textContent('#foryou');
const has = re => page.waitForFunction(s => new RegExp(s).test(document.querySelector('#foryou').textContent), re.source);
const tab = t => page.click(`#tabbar [data-tab=${t}]`), seen = s => page.isVisible(s);
await page.evaluate(async () => {
  const store = await import('./js/store.js'), { toReading } = await import('./js/text.js');
  const r = toReading('What Is Strategy: cost and difference', ['Firms compete on cost.']);
  await store.addReading({ id: 'rr1', title: 'What Is Strategy: cost and difference', folder: '', n: 50, words: r.words, chapters: [], outline: [], pos: 49, notes: 0, updated: Date.now(), source: 'file', imp: 99 }, r.paras, r.skips);
});
await page.reload();
await page.waitForSelector('#lib li.r'); await snap('1-readings');
assert.ok(!(await seen('#foryou')) && !(await seen('#setbox')) && !(await seen('#gonb')));
await tab('settings'); assert.ok(await seen('#setbox') && !(await seen('#lib'))); await snap('2-settings');
await tab('notes'); assert.ok(await seen('#nb') && !(await seen('#home'))); await snap('3-notebook');
await tab('foryou'); assert.ok(await seen('#foryou') && !(await seen('#nb')) && !(await seen('#lib'))); await snap('4-setup');
assert.equal((await page.evaluate(() => __t.felt)).filter(x => x === 'selection').length, 3, 'each tab is felt');
// Setup shows every publication, free ones on; nothing is fetched yet.
assert.equal(await page.$$eval('#foryou [data-duse]', x => x.length), 62);
assert.equal(await page.getAttribute('[data-duse=nytimes]', 'aria-pressed'), 'false'); assert.equal(await page.getAttribute('[data-duse=quantamagazine]', 'aria-pressed'), 'true');
assert.equal(await page.evaluate(() => __t.scans || 0), 0);
await page.click('[data-dtop=business]'); await page.click('[data-duse=economist]');
await page.click('#foryou [data-don]'); await page.waitForSelector('#foryou li.r'); await snap('5-list');
assert.equal(await count(), 10);
assert.match(await page.textContent('#foryou li.r .why'), /Because you read What Is Strategy/); assert.match(await page.textContent('#foryou li.r .t'), /cost strategy/);
assert.ok(!/New York Times|Bloomberg/.test(await text()), "subscriptions that aren't picked stay out");
const t2 = await page.textContent('#foryou li.r:nth-child(2) .t');
await page.click('#foryou li.r:nth-child(2) [data-dno]'); assert.equal(await count(), 9);
await page.click('#foryou [data-dpick]'); assert.match(await text(), /History Today.*answered 403/s); assert.ok(await page.$('[data-din=economist]')); await snap('6-sources');
await page.click('#foryou [data-dback]'); await has(/Picked from/);
assert.ok(!(await text()).includes(t2), 'a dismissed article stays gone');
// HBR sends only the start: sign in, and the same article is added.
await page.evaluate(() => { __t.cut = true; }); await page.click('#foryou li.r .open'); await has(/only sent the start/); await snap('7-short');
await page.click('#foryou .card [data-din]'); await page.waitForSelector('#reader:not([hidden])'); await snap('8-reader');
assert.equal(await page.evaluate(() => __t.site.url), 'https://www.hbr.org'); assert.equal(await page.evaluate(() => __t.signedLoads), 1);
assert.ok(!(await seen('#tabbar')));
await page.click('#back'); assert.ok(await seen('#foryou') && await seen('#tabbar') && await seen('#mini'), 'back returns to the tab you were on'); await snap('9-mini');
assert.equal(await count(), 9);
// Adding a page from the site's own screen.
await page.click('#foryou [data-dpick]'); await page.evaluate(() => { __t.addPage = true; }); await page.click('[data-din=economist]'); await page.waitForSelector('#reader:not([hidden])');
assert.match(await page.textContent('#doctitle'), /From the page/); await page.click('#back');
await tab('foryou');
if (await page.$('#foryou [data-dback]')) await page.click('#foryou [data-dback]');
await has(/Picked from/);
await page.evaluate(() => { __t.offline = true; }); await page.click('#foryou [data-dscan]'); await has(/Couldn't reach/); assert.ok(await count() > 0, 'offline keeps the list');
await page.reload(); await tab('foryou'); await page.waitForSelector('#foryou li.r'); assert.equal(await page.evaluate(() => __t.scans || 0), 0, "reopening soon doesn't scan again");
const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth); assert.ok(!wide, 'nothing runs off the side');
assert.deepEqual(errs, []);
await close(); console.log(`For you check passed (${name})`);
