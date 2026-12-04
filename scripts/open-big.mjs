// Times importing and opening a big PDF, logging each status line, in Chromium (optionally with
// CPU throttling) and WebKit at iPhone size. Opening must never block on chapter-finding.
//   node scripts/open-big.mjs <file.pdf> [--throttle 4] [--only chromium|iphone]
import { chromium, webkit, devices } from 'playwright';
import { serve } from './headless.mjs';

const a = process.argv.slice(2);
const file = a[0];
const throttle = +(a[a.indexOf('--throttle') + 1] || 0) || (a.includes('--throttle') ? 4 : 0);
const only = a.includes('--only') ? a[a.indexOf('--only') + 1] : '';
const { server, url } = await serve();
const IPHONE = { ...devices['iPhone 16'], viewport: { width: 402, height: 874 } };
let failed = false;
for (const [label, type, ctxo] of [['chromium', chromium, {}], ['iphone', webkit, IPHONE]]) {
  if (only && only !== label) continue;
  const b = await type.launch(), p = await (await b.newContext(ctxo)).newPage();
  if (throttle && label === 'chromium') { const s = await p.context().newCDPSession(p); await s.send('Emulation.setCPUThrottlingRate', { rate: throttle }); }
  await p.addInitScript(() => { try { if (!localStorage.getItem('cheepify.prefs')) localStorage.setItem('cheepify.prefs', JSON.stringify({ voice: 'd:test', welcomed: true })); } catch {} });
  await p.goto(url + '/app/index.html');
  await p.waitForFunction(() => globalThis.crossOriginIsolated, null, { timeout: 15000 }).catch(() => {}); // after the one-time reload
  await p.waitForSelector('#lib');
  await p.evaluate(() => { window.__log = []; const t0 = performance.now(); new MutationObserver(() => { const s = document.getElementById('status').textContent; const l = window.__log; if (s && (!l.length || l[l.length - 1].s.replace(/\d+/g, '#') !== s.replace(/\d+/g, '#'))) l.push({ t: Math.round(performance.now() - t0), s }); }).observe(document.getElementById('status'), { childList: true, characterData: true, subtree: true }); });
  const t = Date.now();
  await p.setInputFiles('#file', file);
  const ok = await p.waitForFunction(() => !document.getElementById('reader').hidden && document.querySelectorAll('#art span[data-i]').length > 0, null, { timeout: 8 * 60000 }).then(() => true, () => false);
  const shown = (Date.now() - t) / 1000;
  const log = await p.evaluate(() => window.__log || [{ t: 0, s: '(page reloaded)' }]);
  for (const l of log) console.log(`  ${label} ${(l.t / 1000).toFixed(1)}s  ${l.s}`);
  // Chapters arrive afterwards (or not): wait a little and report.
  await p.waitForTimeout(ok ? 15000 : 0);
  const info = await p.evaluate(() => ({ toc: !document.getElementById('tocbtn').hidden, n: document.querySelectorAll('#art span[data-i]').length, note: document.getElementById('status').textContent }));
  console.log(`${label}${throttle && label === 'chromium' ? ` (CPU ${throttle}x)` : ''}: ${ok ? 'reader shown' : 'NOT SHOWN'} after ${shown.toFixed(1)} s · ${info.n} sentences · chapters ${info.toc ? 'yes' : 'no'} · "${info.note}"`);
  if (!ok) failed = true;
  await b.close();
}
server.close();
process.exit(failed ? 1 : 0);
