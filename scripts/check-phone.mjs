// Files from the computer to the phone, end to end in the page with a stand-in iPhone and a shared folder.
//   node scripts/check-phone.mjs [--shot dir]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { phone, shot } from './phone-stub.mjs';
const { page, errs, name, close } = await phone();
const snap = async n => { if (shot) { await page.waitForTimeout(250); await page.screenshot({ path: `${shot}/${n}.png`, fullPage: true }); } };
const put = (p, v) => page.evaluate(([p, v]) => __t.put(p, v), [p, v]);
const files = () => page.evaluate(() => Object.keys(__t.files()));
const b64 = f => ({ b64: fs.readFileSync(f).toString('base64') });
const text = 'Strategy is about choosing what not to do. A firm that tries everything does nothing well. This is a short article saved from a computer.';

// A new phone: the add box is open and says how to connect.
await page.waitForSelector('#pcgo:not([hidden])');
assert.match(await page.textContent('#pcwhat'), /iCloud Drive/);
await put('Strategy/Article.txt', text);
await page.click('#pcgo');
await page.waitForFunction(() => /Article/.test(document.querySelector('#lib').textContent) || document.querySelector('#lib .caret'));
await page.waitForFunction(() => /Synced/.test(document.querySelector('#libline').textContent));
assert.ok((await files()).includes('Strategy/Article/original.txt'), (await files()).join(' '));
assert.ok(await page.isHidden('#addbox'), 'readings first once there are some');

// Awkward files: a damaged PDF, a photo, a subfolder, a real PDF. The good ones arrive.
const pdf = 'two-column.pdf';
await put('Strategy/A damaged.pdf', 'this is not a pdf');
await put('Strategy/Week 2/' + pdf, b64('tests/fixtures/' + pdf));
await put('Page photo.png', b64('app/icons/icon-192.png'));
await page.click('#addtog'); await page.click('#pcsync');
await page.waitForSelector('#libprob:not([hidden])');
await page.waitForFunction(() => /2 added/.test(document.querySelector('#libline').textContent));
assert.match(await page.textContent('#libprob'), /One file.*A damaged\.pdf.*may be damaged/s);
const now = await files();
assert.ok(now.includes('Strategy/A damaged.pdf'), 'the damaged file stays where it was');
assert.equal(now.filter(f => /original\.(pdf|png)$/.test(f)).length, 2, now.join(' '));
await page.click('#addtog'); await snap('phone-problem');
await page.click('#libprob [data-hide]'); assert.ok(await page.isHidden('#libprob'));

// Saved while the app is open: it turns up without a pull.
await put('Strategy/Later.txt', text + ' Saved later.');
await page.waitForFunction(() => /"Strategy\/Later\//.test(JSON.stringify(__t.files())), null, { timeout: 40000 });
await page.waitForFunction(() => /Synced/.test(document.querySelector('#libline').textContent));
await page.click('[data-tog="Strategy"]');
await page.waitForFunction(() => /Later/.test(document.querySelector('#lib').textContent));
await snap('phone-library');

// Renaming a reading and its folder button row.
await page.locator('li.r', { hasText: 'Later' }).locator('[data-more]').click();
await snap('phone-more');
await page.click('[data-ren]'); await page.fill('#rtitle', 'Choosing What Not to Do'); await page.press('#rtitle', 'Enter');
await page.waitForFunction(() => /Choosing What Not to Do/.test(document.querySelector('#lib').textContent));

// It opens and plays, and its place goes back to the folder.
await page.getByText('Choosing What Not to Do', { exact: true }).first().click();
await page.waitForFunction(() => __t.loads.length && /choosing what not to do/.test(__t.loads.at(-1).sentences[0]));
await page.click('#back');

// Several files at once: all filed, none opened in turn, and the bad one still explained.
await page.setInputFiles('#file', [
  { name: 'one.txt', mimeType: 'text/plain', buffer: Buffer.from(text + ' One.') },
  { name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('nope') },
  { name: 'two.txt', mimeType: 'text/plain', buffer: Buffer.from(text + ' Two.') }]);
await page.waitForFunction(() => /Added 2 readings\. .*bad\.pdf/.test(document.querySelector('#status').textContent));
assert.ok(await page.isHidden('#reader'));
await page.waitForFunction(() => JSON.stringify(__t.files()).includes('two/original.txt'));

// The phone loses the folder: it says so, and nothing is deleted.
const n = await page.evaluate(() => document.querySelectorAll('#lib [data-id], #lib .items > li').length);
await page.evaluate(() => localStorage.removeItem('__lib'));
await page.reload();
await page.waitForFunction(() => /Lost the connection/.test(document.querySelector('#libline').textContent));
await page.waitForFunction(k => document.querySelectorAll('#lib [data-id], #lib .items > li').length === k, n);   // the list draws after the line
await snap('phone-lost');
await page.click('[data-connect]');
await page.waitForFunction(() => /Synced/.test(document.querySelector('#libline').textContent));
assert.deepEqual(errs, []);
console.log('Phone and computer check passed (' + name + ')');
await close();
