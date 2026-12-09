// Test corpus report (issue #14): imports each of the maintainer's real readings with the app's own
// importers in headless Chrome and writes a reviewable report per reading: reading order
// (one sentence per line), the outline, and what was skipped. The readings and the reports
// contain copyrighted text, so they live outside git (default ../local/cheepify-corpus).
//
//   npm run corpus                  report + diff summary against the saved expected results
//   npm run corpus -- --update      save the current reports as the expected results
//   npm run corpus -- --diff porter show the diff for readings whose name contains "porter"
//   npm run corpus -- --only porter only run matching readings
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, serve, browser } from './headless.mjs';
import { speakable } from '../app/js/speak.js';
import { scoreLayout, summarize } from './layout-score.mjs';

const CORPUS = path.resolve(process.env.CHEEPIFY_CORPUS || path.join(ROOT, '..', 'local', 'cheepify-corpus'));
const args = process.argv.slice(2);
const flag = k => args.includes(k);
const val = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const only = val('--only') || val('--diff');
const IN = path.join(CORPUS, 'inputs'), ACT = path.join(CORPUS, 'actual'), EXP = path.join(CORPUS, 'expected');
if (!fs.existsSync(IN)) { console.error(`No corpus at ${IN}. Put readings there (PDF, EPUB, DOCX, HTML, TXT).`); process.exit(1); }
// Optional per-reading settings: inputs/corpus.json { "name.html": { "pageUrl": "https://..." } }
const conf = fs.existsSync(path.join(IN, 'corpus.json')) ? JSON.parse(fs.readFileSync(path.join(IN, 'corpus.json'), 'utf8')) : {};
const files = fs.readdirSync(IN).filter(f => /\.(pdf|epub|docx|html?|txt|md)$/i.test(f) && (!only || f.includes(only))).sort();

export function report(name, r) {
  const L = [];
  const skips = r.skips || [];
  const kinds = {};
  for (const s of skips) kinds[s.kind] = (kinds[s.kind] || 0) + 1;
  L.push(`# ${r.title}`, `source: ${name}`, `sentences: ${r.n}  words: ${r.words}  paragraphs: ${r.paras.length}  chapters: ${r.chapters.length}  outline: ${r.outline.length}`);
  L.push(`skipped: ${Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`, '', '## Outline');
  for (const o of r.outline) L.push(`${'  '.repeat(o.level - 1)}[s${o.sentence}] ${o.title}`);
  L.push('', '## Text');
  const blocks = new Map(), inl = new Map();
  for (const s of skips) {
    const m = s.off == null ? blocks : inl;
    if (!m.has(s.at)) m.set(s.at, []);
    m.get(s.at).push(s);
  }
  const blk = i => (blocks.get(i) || []).forEach(s => L.push(`  ⊘ ${s.kind}: ${s.text.replace(/\s+/g, ' ')}`));
  const chap = new Set(r.chapters);
  let i = 0;
  r.paras.forEach((p, k) => {
    L.push('');
    blk(i);
    if (chap.has(i)) L.push('==== chapter ====');
    L.push(`¶${k} [s${i}]`);
    for (const s of p) {
      let t = s;
      // Inline skips, right to left so offsets stay valid.
      for (const x of (inl.get(i) || []).sort((a, b) => b.off - a.off)) t = t.slice(0, x.off) + `⟨${x.kind}: ${x.text}⟩` + t.slice(x.off);
      L.push(t);
      i++;
    }
  });
  blk(i);
  // How sentences are spoken, where that differs from the text (normalization, issue #6).
  L.push('', '## Spoken (where it differs from the text)');
  r.paras.flat().forEach((s, k) => { const sp = speakable(s); if (sp !== s) L.push(`[s${k}] ${sp}`); });
  return L.join('\n') + '\n';
}

const summary = r => `${String(r.n).padStart(6)} sent ${String(r.paras.length).padStart(5)} ¶ ${String(r.outline.length).padStart(4)} outline ${String((r.skips || []).length).padStart(5)} skipped`;

const { server, url } = await serve(IN);
const b = await browser();
const page = await b.newPage();
page.on('pageerror', e => console.error('page error:', e.message));
await page.goto(url + '/tests/harness.html');
await page.waitForFunction('window.harnessReady');
fs.mkdirSync(ACT, { recursive: true });
fs.mkdirSync(EXP, { recursive: true });
let changed = 0;
for (const f of files) {
  const t0 = Date.now();
  let r;
  try {
    r = await page.evaluate((u, n, o) => window.importForTest(u, n, o), `${url}/corpus/${encodeURIComponent(f)}`, f, conf[f] || {});
  } catch (e) { console.log(`${f.padEnd(44)} FAILED ${e.message.split('\n')[0]}`); changed++; continue; }
  const text = report(f, r);
  const base = f.replace(/\.[^.]+$/, '') + '.txt';
  fs.writeFileSync(path.join(ACT, base), text);
  const exp = path.join(EXP, base);
  let status = 'no expected yet';
  if (flag('--update')) { fs.writeFileSync(exp, text); status = 'saved as expected'; }
  else if (fs.existsSync(exp)) {
    const old = fs.readFileSync(exp, 'utf8');
    if (old === text) status = 'same';
    else {
      changed++;
      let d = '';
      try { execFileSync('diff', [exp, path.join(ACT, base)]); } catch (e) { d = e.stdout.toString(); }
      const add = (d.match(/^>/gm) || []).length, del = (d.match(/^</gm) || []).length;
      status = `CHANGED +${add} -${del} lines`;
      if (val('--diff')) { try { execFileSync('diff', ['-u', exp, path.join(ACT, base)], { stdio: 'inherit' }); } catch {} }
    }
  }
  console.log(`${f.padEnd(44)} ${summary(r)}  ${((Date.now() - t0) / 1000).toFixed(1)}s  ${status}`);
  // Layout against the reviewed ground truth (scripts/review.mjs), where there is one.
  const truthFile = path.join(EXP, f.replace(/\.pdf$/i, '') + '.blocks.json');
  if (/\.pdf$/i.test(f) && fs.existsSync(truthFile)) {
    const pages = await page.evaluate(u => window.layoutForTest(u), `${url}/corpus/${encodeURIComponent(f)}`);
    const sc = scoreLayout(JSON.parse(fs.readFileSync(truthFile, 'utf8')), pages);
    const stem = f.replace(/\.pdf$/i, '');
    const L = [`# layout of ${f} against the reviewed truth`, summarize(sc), `words scored ${sc.words}, unmatched ${sc.unmatched}`, '', '## Confusion (truth -> importer, words)'];
    for (const [k, v] of Object.entries(sc.confusion)) L.push(`${String(v).padStart(6)}  ${k}`);
    L.push('', '## Reading order goes back (the line read after a later one)');
    for (const e of sc.jumps) L.push(`p${e.page} ${e.block}: ${e.s}`);
    L.push('', '## Mismatched lines');
    for (const e of sc.errors) L.push(`p${e.page} ${e.block} ${e.want} -> ${e.got}: ${e.s}`);
    fs.writeFileSync(path.join(ACT, stem + '.layout.txt'), L.join('\n') + '\n');
    const floorFile = path.join(EXP, stem + '.score.json');
    const { errors, confusion, jumps, ...score } = sc;
    let verdict = '';
    if (flag('--update')) fs.writeFileSync(floorFile, JSON.stringify(score, null, 1) + '\n');
    else if (fs.existsSync(floorFile)) {
      const was = JSON.parse(fs.readFileSync(floorFile, 'utf8'));
      const worse = score.wrongRead > was.wrongRead + 5 || score.wrongSkip > was.wrongSkip + 5 || score.labels < was.labels - 0.5 || score.order < was.order - 0.5;
      const better = !worse && (score.wrongRead < was.wrongRead || score.wrongSkip < was.wrongSkip || score.labels > was.labels || score.order > was.order);
      verdict = worse ? `  WORSE than accepted (${summarize(was)})` : better ? '  better than accepted' : '  same as accepted';
      if (worse) changed++;
    }
    console.log(`${''.padEnd(44)} layout: ${summarize(sc)}${verdict}`);
  }
}
await b.close();
server.close();
console.log(`\nReports: ${ACT}${flag('--update') ? '' : `\nExpected: ${EXP} (npm run corpus -- --update to accept)`}`);
process.exitCode = changed && flag('--strict') ? 1 : 0;
