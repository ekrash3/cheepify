// The built extension (dist/extension) in Chromium: its service worker starts, the side-panel page
// loads without errors, hides web-only features (natural voice, MP3, locked listening), shows its
// own Add this page buttons, imports a fixture and plays with a device voice.
//   npm run build:ext && npm run check:ext
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { ROOT } from './headless.mjs';

const EXT = path.join(ROOT, 'dist', 'extension');
const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => { window.__spoken = []; if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); }; });
await page.goto(`chrome-extension://${id}/index.html`);
await page.waitForSelector('#lib');
const vis = sel => page.$eval(sel, e => !e.hidden && e.offsetParent !== null);
assert.equal(await vis('#addpage'), true, 'Add this page');
assert.equal(await page.$eval('#kokorobox', e => e.hidden), true, 'no natural voice in the extension');
assert.equal(await page.$eval('#welcome', e => e.hidden), true, 'no welcome card in the side panel');
await page.setInputFiles('#file', path.join(ROOT, 'tests', 'fixtures', 'two-column.pdf'));
await page.waitForSelector('#reader:not([hidden])');
assert.equal(await page.$eval('#expbtn', e => e.hidden), true, 'no MP3 export');
assert.equal(await page.$eval('#lockbtn', e => e.hidden), true, 'no locked listening');
await page.$eval('#pp', e => e.click());
await page.waitForFunction(() => window.__spoken.length > 0);
assert.deepEqual(errors, []);
const perms = (await sw.evaluate(() => chrome.runtime.getManifest())).permissions;
console.log(`extension ${id} ok · permissions: ${perms.join(', ')}`);
await ctx.close();
