// A stand-in iPhone for page checks: the app served locally, with a fake Capacitor plugin that has
// the summary model and a library folder (window.__t.files, a plain object of path -> text or base64).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import * as pw from 'playwright';
export const shot = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : '';
export async function phone({ height = 844, scheme = 'light', motion = false } = {}) {
  const root = path.resolve('app'), types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/json' };
  const srv = http.createServer((q, r) => {
    const f = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
  }).listen(0);
  await new Promise(ok => srv.once('listening', ok));
  const b = await (process.env.ENGINE === 'chromium' ? pw.chromium : pw.webkit).launch();
  const page = await (await b.newContext({ viewport: { width: 390, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: scheme, reducedMotion: motion ? 'no-preference' : 'reduce', serviceWorkers: 'block' })).newPage();
  page.setDefaultTimeout(20000);
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.addInitScript(() => {
    const T = window.__t = { loads: [], asks: 0, ended: 0, mode: 'ok', delay: 5, status: { available: true, fixable: false, reason: '' }, calls: [] };
    // The folder outlives a reload, like the real one.
    const F = () => JSON.parse(localStorage.getItem('__files') || '{}'), W = f => localStorage.setItem('__files', JSON.stringify(f));
    T.files = F; T.put = (p, v) => { const f = F(); f[p] = v; W(f); }; T.link = n => localStorage.setItem('__lib', n);
    const enc = s => btoa(unescape(encodeURIComponent(s)));
    const speech = {
      addListener: async () => ({ remove() {} }),
      voices: async () => ({ voices: [{ id: 'kokoro:af_hazel', name: 'Hazel', lang: 'en-US', quality: 3, backend: 'kokoro' }, { id: 'kokoro:af_heart', name: 'Heart', lang: 'en-US', quality: 3, backend: 'kokoro' }], kokoro: { status: 'ready' } }),
      scanFeeds: async ({ feeds }) => { const urls = feeds.map(f => f.urls[0]); T.hbr = `https://pub${urls.findIndex(u => /harvardbusiness/.test(u))}.test/`; T.scans = (T.scans || 0) + 1; if (T.offline) return { ms: 5, feeds: urls.map(url => ({ url, error: "couldn't connect", items: [] })) }; return { ms: 900, feeds: urls.map((url, k) => (/historytoday/.test(url) ? { url, error: 'answered 403', items: [] } : { url, error: '', items: [0, 1, 2, 3].map(i => ({ title: i === 0 && /hbr|harvard/.test(url) ? 'How firms win a cost strategy when rivals copy them' : `Inside ${['rivers', 'telescopes', 'elections', 'painting', 'vaccines'][(k + i) % 5]} at place${k}x${i}: person${k}x${i} explains reason${k}x${i}`, url: `https://pub${k}.test/a${i}?utm_source=rss`, summary: 'A clear look at what happened, who it matters to and what experts expect to come next in this field.', time: Date.now() - (i + k % 5) * 36e5 * 5 })) })) }; },
      haptic: async ({ style }) => { if (style !== 'prepare') (T.felt = T.felt || []).push(style); }, forgetSite: async () => {},
      openSite: async o => { T.site = o; return T.addPage ? { added: true, url: 'https://x.test/p', html: `<article><h1>From the page</h1><p>${'Words on a page people can read aloud today. '.repeat(60)}</p></article>` } : { added: false, html: '', url: o.url }; },
      loadSignedIn: async o => { T.signedLoads = (T.signedLoads || 0) + 1; const c = T.cut; T.cut = false; try { return await speech.fetchPage(o); } finally { T.cut = c; } },
      checkFree: async ({ urls }) => { T.checked = (T.checked || 0) + urls.length; await new Promise(k => setTimeout(k, T.slowFree || 0)); return { ms: 100, pages: urls.map((u, i) => (u.startsWith(T.hbr) ? { free: '', words: 0, code: 403 } : i % 4 === 0 ? { free: 'yes', words: 1050, code: 200 } : i % 4 === 1 ? { free: 'no', words: 0, code: 200 } : i % 4 === 2 ? { free: '', words: 700, code: 200 } : { free: '', words: 0, code: 403 })) }; },
      closeness: async ({ items, likes }) => ({ ms: 40, matches: items.map((t, n) => ({ i: n % likes.length, c: /cost strategy/.test(t) ? 0.9 : (n % 50) / 100 })) }),
      fetchPage: async ({ url }) => ({ url, html: `<html><head><title>Page</title></head><body><article><h1>Fetched article</h1>${('<p>' + 'Firms compete on cost and on difference in many markets, and managers must choose. '.repeat(6) + '</p>').repeat(T.cut ? 1 : 12)}</article></body></html>` }),
      load: async o => { T.loads.push(o); }, state: async () => ({}), takeInbox: async () => ({ items: [] }),
      libInfo: async () => (localStorage.getItem('__lib') ? { name: localStorage.getItem('__lib') } : {}),
      libChoose: async () => { T.link('Cheepify'); return { name: 'Cheepify' }; }, libForget: async () => { localStorage.removeItem('__lib'); },
      libList: async ({ path }) => {
        const pre = path ? path + '/' : '', seen = new Map();
        for (const k of Object.keys(F())) if (k.startsWith(pre)) { const r = k.slice(pre.length).split('/'); seen.set(r[0], seen.get(r[0]) || r.length > 1); }
        return { items: [...seen].map(([name, dir]) => ({ name, dir })) };
      },
      libRead: async ({ path, base64 }) => {
        const v = F()[path];
        if (v == null) return { exists: false };
        if (v.error) throw new Error(v.error);
        return base64 ? { exists: true, data: v.b64 ?? enc(v) } : { exists: true, text: v.b64 ? atob(v.b64) : v };
      },
      libWrite: async ({ path, text, data }) => { T.put(path, text != null ? text : { b64: data }); },
      libRemove: async ({ path }) => { const f = F(); for (const k of Object.keys(f)) if (k === path || k.startsWith(path + '/')) delete f[k]; W(f); },
      libMove: async ({ from, to }) => { const f = F(); for (const k of Object.keys(f)) if (k === from || k.startsWith(from + '/')) { f[to + k.slice(from.length)] = f[k]; delete f[k]; } W(f); },
      recognizeText: async () => ({ lines: [0, 1, 2, 3, 4].map(i => ({ s: 'Recognized line ' + i + ' of the photographed page is here.', x: 0.1, y: 0.1 + i * 0.05, w: 0.8, h: 0.03 })) }),
      summaryStatus: async () => T.status, summaryEnd: async () => { T.ended++; },
      summarize: async q => {
        T.asks++; await new Promise(r => setTimeout(r, T.delay));
        if (T.mode === 'refuse2' && /Section 2/.test(q.prompt)) throw Object.assign(new Error('declined'), { code: 'REFUSED' });
        if (T.mode === 'busy' && T.asks === 1) throw Object.assign(new Error('busy'), { code: 'BUSY' });
        const line = 'Firms win by being cheaper or by being different.', n = Math.round(q.words / 9), out = [];
        for (let i = 0; i < n; i += 3) out.push(`${out.length % 2 ? 'B' : 'A'}: ${Array(Math.min(3, n - i)).fill(line).join(' ')}`);
        return { text: out.join('\n') };
      },
    };
    const any = o => new Proxy(o, { get: (t, k) => k in t ? t[k] : k === 'then' ? undefined : async () => ({}) });
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', convertFileSrc: p => p, registerPlugin: n => any(n === 'CheepifySpeech' ? speech : { addListener: async (e, f) => { if (e === 'appStateChange') T.active = f; return { remove() {} }; } }) };
  });
  const url = `http://localhost:${srv.address().port}/`;
  await page.goto(url);
  return { page, errs, name: b.browserType().name(), close: async () => { await b.close(); srv.close(); } };
}
