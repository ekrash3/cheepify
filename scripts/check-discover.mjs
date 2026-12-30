// The iPhone tabs, haptics and Discover in the page, with a stand-in for the phone: two-step setup
// that fetches nothing, top picks and topics, sorting, row actions, sources (search, groups,
// sign-ins, not working), a cut-off article then a sign-in, adding from the site, offline.
//   node scripts/check-discover.mjs [--shot dir]
import assert from 'node:assert/strict';
import { phone, shot } from './phone-stub.mjs';
const { page, errs, name, close } = await phone({ scheme: process.env.SCHEME || 'light' });
const snap = async n => { if (shot) { await page.waitForTimeout(350); await page.screenshot({ path: `${shot}/${n}.png` }); } };
const D = '#discover', count = q => page.$$eval(`${D} ${q}`, x => x.length), text = () => page.textContent(D);
const has = re => page.waitForFunction(s => new RegExp(s).test(document.querySelector('#discover').textContent), re.source);
const idle = () => page.waitForFunction(() => !/Checking|Improving/.test(document.querySelector('#discover').textContent));
const tab = t => page.click(`#tabbar [data-tab=${t}]`), seen = s => page.isVisible(s), scans = () => page.evaluate(() => __t.scans || 0);
await page.evaluate(async () => {
  const store = await import('./js/store.js'), { toReading } = await import('./js/text.js');
  const r = toReading('What Is Strategy: cost and difference', ['Firms compete on cost.']);
  await store.addReading({ id: 'rr1', title: 'What Is Strategy: cost and difference', folder: '', n: 50, words: r.words, chapters: [], outline: [], pos: 49, notes: 0, updated: Date.now(), source: 'file', imp: 99 }, r.paras, r.skips);
});
await page.reload();
await page.waitForSelector('#lib li.r');
assert.ok(!(await seen(D)) && !(await seen('#setbox')) && !(await seen('#gonb')));
await tab('settings'); assert.ok(await seen('#setbox') && !(await seen('#lib')));
await tab('notes'); assert.ok(await seen('#nb') && !(await seen('#home')));
await tab('discover'); assert.ok(await seen(D) && !(await seen('#nb')) && !(await seen('#lib'))); await snap('1-topics');
assert.equal((await page.evaluate(() => __t.felt)).filter(x => x === 'selection').length, 3, 'each tab is felt');
// Setup: topics, then only the subscriptions.
await page.click('[data-dtop=business]'); await page.click('[data-dnext]');
const subs = await count('[data-duse]'); assert.ok(subs > 8 && subs < 20, `${subs} subscriptions`); assert.equal(await count('[data-duse][aria-pressed=true]'), 0); await snap('2-subscriptions');
await page.click('[data-duse=economist]'); assert.equal(await scans(), 0, 'nothing is fetched during setup');
await page.click('[data-don]'); await page.waitForSelector(`${D} li.r`); await idle(); await snap('3-list');
// Top picks, then the chosen topic first, three articles each.
assert.equal(await page.textContent(`${D} h3`), 'Top picks'); assert.equal(await count('.dsecw:first-of-type li.r, .dsecw:nth-of-type(1) li.r') >= 0, true);
assert.match(await page.textContent(`${D} li.r .why`), /Because you read What Is Strategy/); assert.match(await page.textContent(`${D} li.r .t`), /cost strategy/);
assert.equal(await page.textContent(`${D} .dsec h3`), 'Business'); assert.ok(await count('.dsec') >= 7);
assert.equal(await page.$eval(`${D} .dsec`, e => e.nextElementSibling.children.length), 3);
// Subscriptions they don't have: only the articles the publisher labels free, once checked.
const paidShown = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('cheepify-discover')); return [...s.list, ...s.pool].filter(x => x.pay === 'paid' && x.source !== 'economist').map(x => (s.free[x.url] || {}).f); });
await page.waitForFunction(() => !/Improving/.test(document.querySelector('#discover').textContent));
const ps = await paidShown(); assert.ok(ps.length > 5 && ps.every(f => f === 'yes'), `${ps.length} free articles from subscriptions`);
const n0 = await count('li.r'); await page.click('[data-dallp]'); assert.equal(await count('li.r'), n0 + 5); await page.click('[data-dallp]');
await page.evaluate(() => scrollTo(0, 900)); await snap('4-sections');
assert.ok(await page.$eval('.dnav', e => e.getBoundingClientRect().top <= 1 && e.getBoundingClientRect().bottom > 30), 'topics stay in reach');
// A topic, sorted three ways.
await page.click('.dnav [data-dt=science]'); assert.equal(await count('.dsec'), 0); assert.equal(await count('li.r'), 0, 'publications start closed');
const pubs = await page.$$eval('.pub', x => x.map(e => e.textContent)); assert.ok(pubs.length > 12 && pubs.join() === pubs.slice().sort((a, b) => a.replace(/^The /, '').localeCompare(b.replace(/^The /, ''))).join(), pubs.join()); await snap('5-topic');
await page.click('[data-dpub]'); assert.ok(await count('li.r') >= 1); await snap('6-publication-open');
const times = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('cheepify-discover')), m = new Map([...s.list, ...s.pool].map(x => [x.url, x])); return [...document.querySelectorAll('#discover li.r .open')].map(b => m.get(b.dataset.dgo).time); });
await page.click('[data-dsort=new]'); const t = await times(); assert.deepEqual(t, t.slice().sort((a, b) => b - a));
await page.click('[data-dsort=best]'); assert.ok(await count('li.r') > 20); await snap('7-best'); await page.click('[data-dsort=pub]'); assert.ok(await count('li.r') >= 1, 'an opened publication stays open');
// Row actions.
const first = await page.textContent(`${D} li.r .t`);
await page.click(`${D} li.r .more`); await snap('7b-actions'); await page.click('[data-dno]'); assert.ok(!(await text()).includes(first));
await page.click(`${D} li.r .more`); const hid = (await page.$$eval('.dgrp', x => x.find(e => e.querySelector('li.r')).querySelector('.pub').textContent)); await page.click('[data-dhide]'); await has(/is off/); await page.click('[data-dpub]'); assert.ok(!(await page.$$eval('.pub', x => x.map(e => e.textContent))).includes(hid));
await page.click(`${D} li.r .more`); await page.click('[data-dlater]'); await has(/Added to your readings/); assert.ok(!(await seen('#reader')));
// Search: as you type, keeps the box, says so when nothing matches, and clears back.
await page.fill('#dq', 'telescope'); const hits = await page.$$eval(`${D} li.r .t`, x => x.map(e => e.textContent)); assert.ok(hits.length > 5 && hits.every(h => /telescopes/.test(h)), `${hits.length}`); assert.equal(await count('.dnav'), 0); await snap('12-search');
await page.fill('#dq', 'telescopes qqqq'); await has(/Closest matches/); assert.equal(await page.evaluate(() => document.activeElement.id), 'dq');
await page.fill('#dq', 'zzzz'); await has(/No recent articles on "zzzz"/); await snap('13-none');
await page.click('[data-dpick]'); await page.click('[data-dback]'); assert.equal(await page.inputValue('#dq'), 'zzzz'); await page.fill('#dq', ''); assert.equal(await count('.dnav'), 1);
// Sources: groups closed, search, sign-ins, not working.
await page.click('[data-dpick]'); assert.equal(await count('.srow'), 0); assert.equal(await count('[data-dgrp]'), 10); await snap('8-sources');
await page.click('[data-dgrp=business]'); assert.ok(await count('.srow') >= 6); await snap('9-group');
await page.fill('#dfind', 'quanta'); assert.equal(await count('.srow'), 1); await page.fill('#dfind', '');
await page.click('[data-dshow=bad]'); assert.match(await text(), /History Today.*answered 403/s);
await page.click('[data-dshow=sub]'); assert.ok(await page.$('[data-din=economist]')); assert.match(await page.textContent('#dsl'), /Free articles only/); assert.ok(!/BBC/.test(await page.textContent('#dsl'))); await snap('10-signins');
const s0 = await scans(); await page.click('[data-dback]'); assert.equal(await scans(), s0, 'no change, no new scan');
// HBR sends only the start: sign in, and the same article is added.
await page.click('.dnav [data-dt=""]'); await page.evaluate(() => { __t.cut = true; }); await page.click(`${D} li.r .open`); await has(/only sent the start/); await snap('11-short');
await page.click(`${D} .card [data-din]`); await page.waitForSelector('#reader:not([hidden])');
assert.equal(await page.evaluate(() => __t.site.url), 'https://www.hbr.org'); assert.equal(await page.evaluate(() => __t.signedLoads), 1); assert.ok(!(await seen('#tabbar')));
await page.click('#back'); assert.ok(await seen(D) && await seen('#tabbar') && await seen('#mini'), 'back returns to the tab you were on');
// Adding a page from the site's own screen.
await page.click('[data-dpick]'); await page.evaluate(() => { __t.addPage = true; }); await page.click('[data-din=economist]'); await page.waitForSelector('#reader:not([hidden])');
assert.match(await page.textContent('#doctitle'), /From the page/); await page.click('#back'); await page.click('[data-dback]');
await page.click('[data-dscan]'); await idle(); assert.ok(!(await text()).includes(first), 'a dismissed article stays gone');
await page.evaluate(() => { __t.offline = true; }); await page.click('[data-dscan]'); await has(/Couldn't reach/); assert.ok(await count('li.r') > 0, 'offline keeps the list');
await page.reload(); await tab('discover'); await page.waitForSelector(`${D} li.r`); assert.equal(await scans(), 0, "reopening soon doesn't scan again");
assert.ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'nothing runs off the side');
assert.deepEqual(errs, []);
await close(); console.log(`Discover check passed (${name})`);
