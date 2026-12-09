// Corpus review tool: for each page of a corpus PDF, the page image with every detected block
// outlined, numbered in reading order and labeled, next to the text of each block. One HTML file
// per reading, in ../local/cheepify-corpus/review/ (it holds copyrighted pages, so never in git).
//
// The file is also where the maintainer marks what's wrong: change a block's label or its order
// number, add a note, then "Download corrections". The downloaded <name>.blocks.json goes in
// corpus/expected/ and becomes the ground truth the corpus test compares against.
//
//   node scripts/review.mjs porter ghemawat netflix     readings whose file name contains these
//   node scripts/review.mjs                             every PDF in the corpus
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, serve, browser } from './headless.mjs';
import { locate, scoreLayout, summarize } from './layout-score.mjs';

const CORPUS = path.resolve(process.env.CHEEPIFY_CORPUS || path.join(ROOT, '..', 'local', 'cheepify-corpus'));
const IN = path.join(CORPUS, 'inputs'), OUT = path.join(CORPUS, 'review'), EXP = path.join(CORPUS, 'expected');
// --truth: open on the ground truth to edit it (the review step). Default: show what the importer
// does now and flag every block whose label differs from the truth (before and after views).
const EDIT = process.argv.includes('--truth');
const want = process.argv.slice(2).filter(a => !a.startsWith('--'));
const files = fs.readdirSync(IN).filter(f => /\.pdf$/i.test(f) && (!want.length || want.some(w => f.includes(w)))).sort();
fs.mkdirSync(OUT, { recursive: true });

export const LABELS = ['body', 'heading', 'summary', 'sidebar', 'pull quote', 'figure', 'caption', 'table', 'footnote', 'equation', 'header/footer', 'margin note', 'front matter', 'back matter'];

const { server, url } = await serve(IN);
const b = await browser();
const page = await b.newPage();
page.on('pageerror', e => console.error('page error:', e.message));
await page.goto(url + '/tests/harness.html');
await page.waitForFunction('window.harnessReady');
for (const f of files) {
  const t0 = Date.now();
  const pages = await page.evaluate(u => window.reviewForTest(u), `${url}/corpus/${encodeURIComponent(f)}`);
  const name = f.replace(/\.pdf$/i, '');
  const truthFile = path.join(EXP, name + '.blocks.json');
  const truth = fs.existsSync(truthFile) ? JSON.parse(fs.readFileSync(truthFile, 'utf8')) : null;
  // Compare mode: each block's truth label is the one most of its words sit in.
  if (truth && !EDIT) pages.forEach((p, i) => p.blocks.forEach(k => {
    const tally = {};
    for (const l of k.lines) { const t = truth.pages[i] && locate(truth.pages[i].blocks, l); if (t) tally[t.label] = (tally[t.label] || 0) + (l.s.match(/\S+/g) || []).length; }
    k.truth = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }));
  const score = truth && !EDIT ? summarize(scoreLayout(truth, pages.map(p => p.blocks.flatMap(k => k.lines.map(l => ({ ...l, label: k.label })))))) : '';
  fs.writeFileSync(path.join(OUT, name + '.html'), html(name, pages, EDIT ? truth : null, score));
  console.log(`${f}: ${pages.length} pages, ${pages.reduce((n, p) => n + p.blocks.length, 0)} blocks, ${((Date.now() - t0) / 1000).toFixed(1)} s -> review/${name}.html`);
}
await b.close();
server.close();

function html(name, pages, truth, score) {
  const data = pages.map((p, i) => ({
    page: i + 1, img: p.img, view: p.view, margin: p.margin,
    blocks: p.blocks.map((k, j) => ({ id: `p${i + 1}b${j + 1}`, order: j + 1, label: k.label, truth: k.truth, box: [k.x0, k.top, k.x1, k.bottom].map(v => +v.toFixed(1)), h: +k.h.toFixed(1), text: k.text })),
  }));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Review: ${name}</title>
<style>
:root{--bg:#f6f5f2;--ink:#1d1d1b;--mute:#6b6a66;--line:#d9d6cf;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#18181a;--ink:#ecebe8;--mute:#a09e99;--line:#3a3a3d;--card:#232326}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header h1{font-size:16px;margin:0 12px 0 0}header .legend{display:flex;gap:6px;flex-wrap:wrap}
.chip{font-size:11px;padding:1px 6px;border-radius:9px;color:#fff;white-space:nowrap}
button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}
.howto{padding:10px 16px;color:var(--mute);max-width:1100px}
.pg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;padding:16px;border-bottom:1px solid var(--line)}
@media (max-width:900px){.pg{grid-template-columns:1fr}}
.pic{position:relative;align-self:start;position:sticky;top:60px}.pic img{width:100%;display:block;border:1px solid var(--line)}
.box{position:absolute;border:2px solid;border-radius:2px;cursor:pointer}
.box span{position:absolute;left:-2px;top:-17px;font:bold 11px/15px system-ui;color:#fff;padding:0 4px;border-radius:3px;white-space:nowrap}
.box.hl{outline:3px solid #ffbf00;outline-offset:1px}
.list h2{font-size:15px;margin:0 0 8px}.pnote{width:100%;margin-bottom:10px}
.blk{background:var(--card);border:1px solid var(--line);border-left:6px solid;border-radius:6px;padding:8px 10px;margin-bottom:8px}
.blk.hl{box-shadow:0 0 0 3px #ffbf00}.blk.changed{background:color-mix(in srgb,var(--card) 85%,#ffbf00)}
.blk .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.blk input.ord{width:56px}.blk select,.blk input,.pnote{font:inherit;padding:3px 6px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
.blk input.note{flex:1;min-width:160px}
.blk pre{white-space:pre-wrap;margin:6px 0 0;font:13px/1.4 ui-monospace,Menlo,monospace;color:var(--ink)}
.blk.skip pre{color:var(--mute)}.was{color:var(--mute);font-size:12px}
.margin{color:var(--mute);font-size:12px;margin-top:6px}
.blk.wrong{outline:3px solid #e5484d}.box.wrong{box-shadow:0 0 0 3px #e5484d}
</style></head><body>
<header><h1>${name}</h1><div class="legend" id="legend"></div>
<button id="dl">Download corrections</button><button id="copy">Copy JSON</button><span id="status" class="was"></span></header>
${score ? `<p class="howto"><b>Against the reviewed truth:</b> ${score}. Blocks outlined in red are read when they should be skipped, or skipped when they should be read; the card says what the truth calls them.</p>` : ''}
<p class="howto">Each block is outlined on the page, numbered in the order it is read, and labeled with what the importer thinks it is. Body and heading are read aloud; everything else is skipped. Fix a block by changing its <b>label</b> or <b>order</b> number (any numbers; only their order matters), and use the note for anything else, such as "split after 'full-'" or "these two are one block". Changes save in this browser as you go. When done, press <b>Download corrections</b>.</p>
<main id="main"></main>
<script>
const NAME = ${JSON.stringify(name)};
const LABELS = ${JSON.stringify(LABELS)};
const COLORS = {body:'#2f6fdb',heading:'#7b3fd6',summary:'#0f8f7a','sidebar':'#d9822b','pull quote':'#c2389b',figure:'#5c7a29',caption:'#8a6d1f',table:'#3d8d8d',footnote:'#7d6b5d',equation:'#4b5b8a','header/footer':'#777','margin note':'#a1603b','front matter':'#b03a2e','back matter':'#b03a2e'};
const READ = new Set(['body','heading','summary']);
const DATA = ${JSON.stringify(data)};
const TRUTH = ${JSON.stringify(truth)};
const KEY = 'cheepify-review:' + NAME;
let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
// Ground truth saved earlier (corpus/expected/<name>.blocks.json) fills in where there's no local edit.
if (TRUTH) for (const p of TRUTH.pages) { for (const b of p.blocks) if (!saved[b.id]) saved[b.id] = { label: b.label, order: b.order, note: b.note || '' }; if (p.note && !saved['page' + p.page]) saved['page' + p.page] = { note: p.note }; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {} status(); };
const st = id => saved[id] || {};
const esc = s => s.replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
document.getElementById('legend').innerHTML = LABELS.map(l => '<span class="chip" style="background:' + COLORS[l] + '">' + l + '</span>').join('');
const main = document.getElementById('main');
for (const p of DATA) {
  const [vx0, vy0, vx1, vy1] = p.view, W = vx1 - vx0, H = vy1 - vy0;
  const sec = document.createElement('section'); sec.className = 'pg'; sec.id = 'page' + p.page;
  sec.innerHTML = '<div class="pic"><img alt="Page ' + p.page + '" src="' + p.img + '"></div><div class="list"><h2>Page ' + p.page + ' of ' + DATA.length + '</h2><input class="pnote" placeholder="Note for this page (missing blocks, wrong boundaries, ...)" value="' + esc((st('page' + p.page).note) || '') + '"></div>';
  const pic = sec.querySelector('.pic'), list = sec.querySelector('.list');
  sec.querySelector('.pnote').oninput = e => { saved['page' + p.page] = { note: e.target.value }; save(); };
  for (const b of p.blocks) {
    const box = document.createElement('div'); box.className = 'box'; box.dataset.id = b.id;
    const [x0, top, x1, bottom] = b.box;
    Object.assign(box.style, { left: (100 * (x0 - vx0) / W - 0.3) + '%', top: (100 * (vy1 - top) / H - 0.3) + '%', width: (100 * (x1 - x0) / W + 0.6) + '%', height: (100 * (top - bottom) / H + 0.6) + '%' });
    box.innerHTML = '<span></span>';
    pic.appendChild(box);
    const card = document.createElement('div'); card.className = 'blk'; card.dataset.id = b.id;
    card.innerHTML = '<div class="row"><b>#</b><input class="ord" type="number" step="any" aria-label="Order"><select aria-label="Label">' + LABELS.map(l => '<option>' + l + '</option>').join('') + '</select><input class="note" placeholder="Note"><span class="was"></span></div><pre></pre>';
    card.querySelector('pre').textContent = b.text;
    list.appendChild(card);
    const ord = card.querySelector('.ord'), sel = card.querySelector('select'), note = card.querySelector('.note');
    const cur = () => ({ label: st(b.id).label || b.label, order: st(b.id).order ?? b.order, note: st(b.id).note || '' });
    const paint = () => {
      const c = cur(), col = COLORS[c.label] || '#999';
      ord.value = c.order; sel.value = c.label; note.value = c.note;
      box.style.borderColor = col; box.firstChild.style.background = col; box.firstChild.textContent = c.order + ' ' + c.label;
      card.style.borderLeftColor = col;
      card.classList.toggle('skip', !READ.has(c.label));
      const changed = c.label !== b.label || +c.order !== b.order || c.note;
      card.classList.toggle('changed', !!changed);
      card.querySelector('.was').textContent = changed ? 'importer: ' + b.order + ' ' + b.label : b.truth && b.truth !== c.label ? 'truth: ' + b.truth : '';
      const wrong = b.truth && b.truth !== c.label && (READ.has(b.truth) !== READ.has(c.label));
      card.classList.toggle('wrong', !!wrong); box.classList.toggle('wrong', !!wrong);
    };
    const set = (k, v) => { saved[b.id] = { ...cur(), [k]: v }; save(); paint(); };
    ord.onchange = () => set('order', +ord.value); sel.onchange = () => set('label', sel.value); note.oninput = () => set('note', note.value);
    const hl = on => { box.classList.toggle('hl', on); card.classList.toggle('hl', on); };
    box.onmouseenter = card.onmouseenter = () => hl(true); box.onmouseleave = card.onmouseleave = () => hl(false);
    box.onclick = () => card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    paint();
  }
  if (p.margin) list.insertAdjacentHTML('beforeend', '<div class="margin">Sideways margin text (skipped): ' + esc(p.margin) + '</div>');
  main.appendChild(sec);
}
function result() {
  return { reading: NAME + '.pdf', reviewed: new Date().toISOString().slice(0, 10), pages: DATA.map(p => ({ page: p.page, note: (st('page' + p.page).note) || undefined,
    blocks: p.blocks.map(b => ({ id: b.id, box: b.box, label: st(b.id).label || b.label, order: st(b.id).order ?? b.order, note: st(b.id).note || undefined, importer: b.label, text: b.text.slice(0, 80) })) })) };
}
function status() { const n = Object.keys(saved).length; document.getElementById('status').textContent = n ? n + ' change' + (n === 1 ? '' : 's') + ' saved in this browser' : ''; }
status();
document.getElementById('dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(result(), null, 1)], { type: 'application/json' })); a.download = NAME + '.blocks.json'; a.click(); };
document.getElementById('copy').onclick = async () => { await navigator.clipboard.writeText(JSON.stringify(result(), null, 1)); document.getElementById('status').textContent = 'Copied.'; };
</script></body></html>`;
}
