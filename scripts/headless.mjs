// Shared by the corpus report and the page checks: a static server for the repo (plus an
// optional extra folder at /corpus/) and headless Chrome (the installed one, via puppeteer-core).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function serve(extra) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = p.startsWith('/corpus/') && extra ? path.join(extra, p.slice(8)) : path.join(ROOT, p);
    if (!file.startsWith(ROOT) && !(extra && file.startsWith(extra))) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' };
    // CHEEPIFY_COI=1: serve cross-origin isolated, as the service worker does when hosted.
    if (process.env.CHEEPIFY_COI) Object.assign(headers, { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' });
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(ok => server.listen(+process.env.CHEEPIFY_PORT || 0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

export function chromePath() {
  const c = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
  const hit = c.find(x => x && fs.existsSync(x));
  if (!hit) throw new Error('Chrome not found. Set CHROME_PATH.');
  return hit;
}

export async function browser() {
  return puppeteer.launch({ executablePath: chromePath(), headless: true, args: ['--no-first-run', '--no-default-browser-check'] });
}
