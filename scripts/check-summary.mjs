// The iPhone summary, end to end in the page, with a stand-in for the phone's plugin and model:
// the button, the lengths, progress, two voices handed to the player, saving, cancel, refusals.
//   node scripts/check-summary.mjs [--shot dir]
import assert from 'node:assert/strict';
import { phone, shot } from './phone-stub.mjs';
const { page, errs, name, close } = await phone();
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
console.log('Summary check passed (' + name + ')');
await close();
