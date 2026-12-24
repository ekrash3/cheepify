// Accessibility audit with axe-core on the library, reader (with each sheet open), Notebook and
// privacy page, in light and dark, Chromium and WebKit. Fails on serious or critical issues.
//   npm run a11y
import path from 'node:path';
import fs from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { ROOT, serve } from './headless.mjs';

const AXE = await fs.readFile(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
const { server, url } = await serve();
let bad = 0;
for (const [label, type] of [['chromium', chromium], ['webkit', webkit]]) for (const scheme of ['light', 'dark']) {
  const b = await type.launch(), ctx = await b.newContext({ colorScheme: scheme, reducedMotion: 'reduce' }), p = await ctx.newPage();
  await p.addInitScript(() => { try { if (!localStorage.getItem('cheepify.prefs')) localStorage.setItem('cheepify.prefs', JSON.stringify({ voice: 'd:test', webKokoro: true })); } catch {} });
  await p.goto(url + '/app/index.html');
  await p.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {});
  await p.waitForSelector('#welcome:not([hidden])');
  const audit = async name => {
    await p.addScriptTag({ content: AXE });
    const r = await p.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map(n => n.target.join(' ')) })));
    const serious = r.filter(v => v.impact === 'serious' || v.impact === 'critical');
    bad += serious.length;
    console.log(`${label} ${scheme} ${name}: ${serious.length ? 'FAIL' : 'ok'}${r.length ? ' · ' + r.map(v => `${v.impact} ${v.id} (${v.nodes.join(', ')})`).join(' | ') : ''}`);
  };
  await audit('library (welcome)');
  await p.$eval('#wsample', e => e.click());
  await p.waitForSelector('#reader:not([hidden])');
  await audit('reader');
  for (const [btn, sheet] of [['#sleepbtn', '#sleepsheet'], ['#tocbtn', '#tocsheet'], ['#notebtn', '#sheet']]) {
    await p.$eval(btn, e => e.click()); await p.waitForSelector(sheet + ':not([hidden])');
    await audit(sheet);
    await p.keyboard.press('Escape'); await p.$eval(sheet, s => { s.hidden = true; });
  }
  await p.$eval('#art span[data-i]', e => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await audit('#pmenu'); await p.keyboard.press('Escape');
  await p.$eval('#back', e => e.click());
  await p.$eval('#gonb', e => e.click()); await audit('notebook');
  await p.goto(url + '/app/privacy.html'); await audit('privacy');
  await p.goto(url + '/app/credits.html'); await audit('credits');
  await b.close();
}
server.close();
if (bad) { console.log(`\n${bad} serious or critical issue(s)`); process.exit(1); }
console.log('\nno serious accessibility issues');
