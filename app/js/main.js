import { DEFAULT_CLEANUP, finishParas, textToParas, htmlParas, toReading, structure, inferOutline, outlineAt, includeSkips, excludeSentences, likeSentences, SKIP_LABEL, skipTarget, head } from './text.js';
import { summarize, lengthsFor, summaryParas, altSentences } from './summary.js';
import { setRecognizer, canRecognize, readFile, readPage, loadScript } from './importers.js';
import { SAMPLE_TITLE, SAMPLE_TEXT } from './sample.js';
import { speakable, applyPronunciations } from './speak.js';
import * as store from './store.js';
import { createLibrary, notesMarkdown } from './library.js';
import { groupNotes, notebookMarkdown, readingMarkdown, notePct } from './notebook.js';
import { planRange, estimate, sentenceAt, timeOf, renderSegment, splitParts, segKey, cacheGet, cachePut } from './locked.js';
import { webFs, nativeFs, webFolderSupported } from './library-fs.js';
import { createDiscover } from './discover-ui.js';
import { startMotion, nav, slide, flip, pop, popOnChange, shake, dragSheets } from './motion.js';
import { synth, createDeviceEngine, createKokoroEngine, kokoroSupported, loadKokoro, kokoroGenerate, kokoroStats, resetKokoro, KOKORO_VOICES, KOKORO_DEFAULT_VOICE, mixVoice, partnerVoice, NATIVE, nativePlugins, nativeVoices, createNativeEngine } from './speech.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IS_EXT = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
document.querySelectorAll('.ext-only').forEach(e => e.hidden = !IS_EXT);
document.querySelectorAll('.web-only').forEach(e => e.hidden = IS_EXT || NATIVE);
// Chrome extensions only exist on computers: no extension tip on phones and tablets.
if (/iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent))) $('linkhint').hidden = true;
document.querySelectorAll('.native-only').forEach(e => e.hidden = !NATIVE);
document.querySelectorAll('.not-native').forEach(e => e.hidden = NATIVE);
const TOUCH = matchMedia('(hover:none)').matches;
const IDLE_NOTE = NATIVE ? 'Keeps reading when you lock your phone.'
  : TOUCH ? 'Phones pause live speech when locked. To listen with the screen off, use Locked listening (the headphones button).'
  : 'Keep this tab open while listening.';
if (NATIVE) document.documentElement.classList.add('native');
// A small tap you can feel. Safari has no vibration, so the iPhone app does it natively.
// One tap makes one tap: a second within 40 ms is dropped unless it says how something went.
let buzzed = 0;
const buzz = (style = 'light', strength = 1) => {
  if (!nat) { if (navigator.vibrate) navigator.vibrate(10); return; }
  const now = performance.now();
  if (prefs.nohaptics || (now - buzzed < 40 && !/success|warning|error/.test(style))) return;
  buzzed = now;
  nat.plugin.haptic({ style, strength }).catch(() => {});
};

// ---------- prefs ----------
const PKEY = 'cheepify.prefs';
// ?debug=1 on the link turns on the natural voice speed line (for reporting problems).
const DEBUG_URL = /[?&]debug=1/.test(location.search);
const prefs = Object.assign({ rate: 1, voice: '', fs: 20, folder: 'all', kokoro: false, nativeKokoro: false, showSkips: true }, (() => { try { return JSON.parse(localStorage.getItem(PKEY)) || {}; } catch { return {}; } })());
if (DEBUG_URL) prefs.kdebug = true;
const savePrefs = () => { try { localStorage.setItem(PKEY, JSON.stringify(prefs)); } catch {} };
if (DEBUG_URL) savePrefs(); // keep it on through reloads; untick it in Voices to turn it off
const status = (t, err) => { $('status').textContent = t; $('status').className = 'status' + (err ? ' err' : ''); };
const setStatus = status;
const pnote = t => { $('pnote').textContent = t; };
pnote(IDLE_NOTE);
const optId = k => 'o' + k[0].toUpperCase() + k.slice(1);
const cleanup = () => Object.fromEntries(Object.keys(DEFAULT_CLEANUP).map(k => [k, $(optId(k)) ? $(optId(k)).checked : DEFAULT_CLEANUP[k]]));

// ---------- library + folders ----------
let lib = [], folders = [], fmode = '', pendingDel = null;
// The library folder, when one is chosen (see "library folder" below).
let library = null, libName = '', libBusy = false, libLast = 0;
// The pronunciation list (#7): applied to what every voice says.
let pron = [];
const spk = s => speakable(applyPronunciations(s, pron));
// Refreshes overlap (several saves in a row): an older one finishing last must not draw old data,
// so a refresh that was overtaken waits for the newest one instead.
let refreshGen = 0, latestRefresh = null;
function refresh() {
  const p = doRefresh(++refreshGen);
  latestRefresh = p;
  return p.then(done => done ? undefined : latestRefresh);
}
async function doRefresh(gen) {
  const got = await Promise.all([store.listReadings(), store.getFolders(), store.getKV('pron', [])]);
  if (gen !== refreshGen) return false;
  let p;
  [lib, folders, p] = got;
  if (JSON.stringify(p) !== JSON.stringify(pron)) { pron = p; respeak(); renderPron(); }
  renderLib();
  return true;
}
store.onChange(() => { refresh(); if (doc) loadNotes(); if (!$('nb').hidden) renderNotebook(); });

// The library is a vertical list of folders (in the order you drag them into), each with a caret
// that shows its readings, then Unfiled. Folder rename and new-folder names are typed in #fbar.
let fTarget = '', dragging = false, renderLater = false, justOpened = null, shownHtml = '';
prefs.open = prefs.open || {};
function renderFolders() {
  // While a folder name is being typed, leave the box alone: the library refreshes on every sync
  // and position save, and redrawing it would wipe the text and bounce the keyboard.
  const key = fmode + '\u0000' + fTarget;
  const editing = fmode && $('fname') && $('fbar').dataset.mode === key;
  $('fbar').dataset.mode = fmode ? key : '';
  if (!editing) $('fbar').innerHTML = fmode
    ? `<input id="fname" type="text" placeholder="Folder name" value="${fmode === 'rename' ? esc(fTarget) : ''}" maxlength="60"><button class="pill" id="fok">${fmode === 'rename' ? 'Rename' : 'Create'}</button><button class="ghost" id="fcancel">Cancel</button>`
    : '';
  $('addto').innerHTML = '<option value="">No folder</option>' + folders.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
  $('addto').value = folders.includes(prefs.addto) ? prefs.addto : '';
  if (fmode && !editing) setTimeout(() => { const i = $('fname'); if (i) { i.focus(); i.select(); } }, 0);
}
$('addto').addEventListener('change', () => { prefs.addto = $('addto').value; savePrefs(); });
$('showdone').addEventListener('change', () => { prefs.showDone = $('showdone').checked; savePrefs(); renderLib(); });
let moreId = '', renId = '';   // the reading whose actions are showing; the one being renamed
function readingRow(d) {
  const pc = Math.round(100 * (d.pos || 0) / Math.max(1, (d.n || 1) - 1)), mins = Math.max(1, Math.round((d.words || 0) / 175));
  const bits = [`${pc}% read`, `about ${mins} min at 1×`];
  if (d.notes) bits.push(d.notes + ' note' + (d.notes > 1 ? 's' : ''));
  const fopts = v => '<option value="">No folder</option>' + folders.map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
  if (d.done) bits.unshift('Completed');
  if (renId === d.id) return `<li class="r" data-r="${esc(d.id)}"><span class="ren"><input class="field" id="rtitle" type="text" maxlength="140" aria-label="Title" value="${esc(d.title)}"><button class="pill sm" data-rsave="${esc(d.id)}">Save</button><button class="ghost sm" data-rcancel="1">Cancel</button></span></li>`;
  const more = moreId === d.id;
  return `<li class="r${d.done ? ' done' : ''}" data-r="${esc(d.id)}"><button class="open" data-id="${esc(d.id)}"><span class="t">${esc(d.title)}</span><span class="m">${bits.join(' · ')}</span><span class="bar"><i style="width:${pc}%"></i></span></button><button class="more" data-more="${esc(d.id)}" aria-expanded="${more}" aria-label="More for ${esc(d.title)}">⋯</button><span class="act"${more ? '' : ' hidden'}>${folders.length ? `<select data-mv="${esc(d.id)}" aria-label="Move to folder">${fopts(folders.includes(d.folder) ? d.folder : '')}</select>` : ''}<button class="x" data-done="${esc(d.id)}">${d.done ? 'Not done' : 'Mark complete'}</button><button class="x" data-ren="${esc(d.id)}">Rename</button>${library && d.dir ? `<button class="x" data-reread="${esc(d.id)}" title="Import the original file again with the latest reading fixes; keeps your place and notes">Re-read original</button>` : ''}<button class="x${pendingDel === d.id ? ' warn' : ''}" data-del="${esc(d.id)}">${pendingDel === d.id ? (library && d.dir ? 'Remove here and from the folder?' : 'Remove for good?') : 'Remove'}</button></span></li>`;
}
function folderSection(f, items, label) {
  // Folders start closed; Unfiled starts open, so new readings are in view.
  const k = f || '\u0000', open = k in prefs.open ? !!prefs.open[k] : !f;
  const del = pendingDel === 'folder:' + f;
  return `<li class="fold${open ? ' expanded' : ''}${open && justOpened === f ? ' opening' : ''}" data-fold="${esc(f)}"><div class="fhead"${f ? ' data-drag="1"' : ''}>`
    + `<button class="caret" data-tog="${esc(f)}" aria-expanded="${open}"><span class="tri" aria-hidden="true">›</span><span class="fn">${esc(label || f)}</span><span class="c">${items.length}</span></button>`
    + (f && open ? `<button class="x" data-fren="${esc(f)}">Rename</button><button class="x${del ? ' warn' : ''}" data-fdel="${esc(f)}">${del ? 'Delete? Readings stay' : 'Delete'}</button>` : '')
    + `</div>${open ? `<ul class="items">${items.length ? items.map(readingRow).join('') : '<li class="empty">Empty. Hold a reading and drag it here, or pick this folder under "Add to".</li>'}</ul>` : ''}</li>`;
}
// Readings come first once there are any: the add box and the settings open from their buttons.
// A file can be dropped anywhere on the page, open or not.
let addOpen = null, setOpen = false;
const addShown = () => addOpen ?? !lib.length;
function renderPanels() {
  $('addbox').hidden = !addShown();
  $('addtog').textContent = addShown() ? 'Close' : 'Add';
  $('addtog').hidden = !lib.length;
  $('addtog').setAttribute('aria-expanded', addShown());
  $('setbox').hidden = !setOpen;
  $('settog').textContent = setOpen ? 'Close settings' : 'Settings';
  $('settog').setAttribute('aria-expanded', setOpen);
  $('sub').hidden = lib.length > 0;
  if (NATIVE && !library) $('libline').hidden = !(prefs.libWas || lib.length);
}
$('addtog').onclick = () => { addOpen = !addShown(); renderPanels(); if (addOpen) $('addbox').scrollIntoView({ block: 'nearest' }); };
$('settog').onclick = () => { setOpen = !setOpen; renderPanels(); if (setOpen) scrollTo(0, 0); };
function renderLib() {
  renderPanels();
  if (dragging) { renderLater = true; return; }
  if (renId && $('rtitle') && document.activeElement === $('rtitle')) return;   // mid-rename: don't take the box away
  renderFolders();
  const newBtn = '<li class="newf"><button class="ghost sm" data-new="1">+ New folder</button></li>';
  // Only touch the DOM when what's shown changed: background syncs refresh often, and a rebuild
  // mid-tap swallows the tap and replays animations.
  const put = html => { if (shownHtml !== html) { flip($('lib'), () => { $('lib').innerHTML = html; }); shownHtml = html; } };
  if (!lib.length && !folders.length) { $('showdonew').hidden = true; put('<li class="empty">Nothing yet. Add a reading above.</li>'); return; }
  // Completed readings are hidden unless "Show completed" is on.
  const nDone = lib.filter(d => d.done).length;
  $('showdone').checked = !!prefs.showDone;
  $('showdonew').hidden = !nDone;
  $('showdonel').textContent = nDone ? `Show completed (${nDone})` : 'Show completed';
  const vis = prefs.showDone ? lib : lib.filter(d => !d.done);
  // Search looks at every reading, completed ones too, and shows a plain list.
  $('libqw').hidden = lib.length < 8 && !$('libq').value;
  const q = $('libq').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (q.length) {
    const hit = lib.filter(d => q.every(w => (d.title + ' ' + (d.folder || '')).toLowerCase().includes(w)));
    put(hit.length ? hit.map(readingRow).join('') : '<li class="empty">No reading has that in its title or folder.</li>'); return;
  }
  const known = new Set(folders);
  const unfiled = vis.filter(d => !d.folder || !known.has(d.folder));
  if (!folders.length) { put((unfiled.length ? unfiled.map(readingRow).join('') : '<li class="empty">Everything here is completed. Turn on Show completed to see it.</li>') + newBtn); return; }
  put(folders.map(f => folderSection(f, vis.filter(d => d.folder === f))).join('')
    + (unfiled.length ? folderSection('', unfiled, 'Unfiled') : '') + newBtn);
  justOpened = null;  // animate a folder opening once, not on every refresh
}
$('fbar').addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'fcancel') { fmode = ''; fTarget = ''; renderFolders(); }
  else if (id === 'fok') submitFolder();
});
$('fbar').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'fname') submitFolder();
  if (e.key === 'Escape') { fmode = ''; fTarget = ''; renderFolders(); }
});
// Folder headers: expand, rename, delete, new folder.
$('lib').addEventListener('click', async e => {
  const t = e.target.closest('[data-tog],[data-fren],[data-fdel],[data-new],[data-done],[data-more],[data-ren],[data-rsave],[data-rcancel]');
  if (!t) return;
  if (t.dataset.more) { moreId = moreId === t.dataset.more ? '' : t.dataset.more; pendingDel = null; renderLib(); $('lib').querySelector(`[data-more="${CSS.escape(t.dataset.more)}"]`)?.focus({ preventScroll: true }); return; }
  if (t.dataset.ren) { renId = t.dataset.ren; renderLib(); const i = $('rtitle'); if (i) { i.focus(); i.select(); } return; }
  if (t.dataset.rcancel) { renId = ''; renderLib(); return; }
  if (t.dataset.rsave) { saveTitle(); return; }
  if (t.dataset.done) {
    const d = lib.find(x => x.id === t.dataset.done);
    if (d) await store.patchReading(d.id, { done: !d.done, doneAt: d.done ? 0 : Date.now() });
    return;
  }
  if (t.dataset.tog != null) { const k = t.dataset.tog || '\u0000'; prefs.open[k] = !(k in prefs.open ? prefs.open[k] : !t.dataset.tog); justOpened = prefs.open[k] ? t.dataset.tog : null; savePrefs(); renderLib(); }
  else if (t.dataset.new) { fmode = 'new'; fTarget = ''; renderFolders(); $('fbar').scrollIntoView({ block: 'nearest' }); }
  else if (t.dataset.fren != null) { fmode = 'rename'; fTarget = t.dataset.fren; renderFolders(); $('fbar').scrollIntoView({ block: 'nearest' }); }
  else if (t.dataset.fdel != null) {
    const f = t.dataset.fdel;
    if (pendingDel !== 'folder:' + f) { pendingDel = 'folder:' + f; renderLib(); return; }
    pendingDel = null;
    for (const d of (await store.listReadings()).filter(d => d.folder === f)) await store.patchReading(d.id, { folder: '' }, true);
    delete prefs.open[f]; savePrefs();
    folders = folders.filter(x => x !== f);
    await store.setFolders(folders);
  }
});
async function saveTitle() {
  const id = renId, title = ($('rtitle') ? $('rtitle').value : '').replace(/\s+/g, ' ').trim();
  renId = ''; moreId = '';
  if (!title) { renderLib(); return; }
  if (doc && doc.id === id) { doc.title = title; $('doctitle').textContent = title; updateMini(); }
  await store.patchReading(id, { title });
  await refresh();
}
$('lib').addEventListener('keydown', e => {
  if (e.target.id !== 'rtitle') return;
  if (e.key === 'Enter') saveTitle();
  if (e.key === 'Escape') { renId = ''; renderLib(); }
});
$('libq').addEventListener('input', () => renderLib());
let folderBusy = false;
async function submitFolder() {
  if (folderBusy) return;
  // Slashes and the like can't be in a folder name on disk (the library folder mirrors these).
  const name = ($('fname').value || '').replace(/[\/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) return;
  const old = fmode === 'rename' ? fTarget : null;
  if (name !== old && folders.some(f => f.toLowerCase() === name.toLowerCase())) { setStatus(`There's already a folder called ${name}.`, true); return; }
  folderBusy = true;
  try {
    if (old != null) {
      if (name !== old) {
        // Fresh list: `lib` can be a moment behind a sync.
        for (const d of (await store.listReadings()).filter(d => d.folder === old)) await store.patchReading(d.id, { folder: name }, true);
        folders = folders.map(f => f === old ? name : f);
        if (prefs.open[old]) { prefs.open[name] = true; delete prefs.open[old]; }
        if (prefs.addto === old) prefs.addto = name;
        await store.setFolders(folders);
      }
    } else { folders = [...folders, name]; prefs.open[name] = true; await store.setFolders(folders); }
    setStatus('');
  } catch (e) { setStatus('Could not save the folder: ' + (e.message || e), true); }
  folderBusy = false;
  fmode = ''; fTarget = ''; savePrefs(); await refresh();
}
// Hold (450 ms, finger still), then drag: a folder header to reorder folders, a reading onto a folder to move it there.
{
  const L = $('lib');
  let hold = null, drag = null, suppress = 0;
  const clearMarks = () => L.querySelectorAll('.drop,.ins-before,.ins-after').forEach(x => x.classList.remove('drop', 'ins-before', 'ins-after'));
  function start(x, y, target) {
    if (target.closest('select,input,[data-more],[data-ren],[data-rsave],[data-rcancel],[data-del],[data-done],[data-reread],[data-fren],[data-fdel],[data-new]')) return;
    const fh = target.closest('.fhead[data-drag]'), r = target.closest('li.r');
    if (!fh && !r) return;
    const el = fh ? fh.closest('li.fold') : r;
    hold = { x, y, el, kind: fh ? 'folder' : 'reading', t: setTimeout(() => begin(), 450) };
  }
  function begin() {
    const { el, kind, y } = hold; hold = null;
    const src = kind === 'folder' ? el.querySelector('.fhead') : el;
    const rect = src.getBoundingClientRect();
    const ghost = src.cloneNode(true);
    ghost.classList.add('ghost-drag');
    Object.assign(ghost.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px' });
    document.body.appendChild(ghost);
    el.classList.add('dragging');
    drag = { el, kind, ghost, dy: y - rect.top, id: kind === 'reading' ? el.dataset.r : el.dataset.fold, target: null };
    dragging = true;
    buzz('medium');
  }
  function move(x, y) {
    if (hold && Math.hypot(x - hold.x, y - hold.y) > 10) { clearTimeout(hold.t); hold = null; }
    if (!drag) return false;
    drag.ghost.style.top = (y - drag.dy) + 'px';
    if (y < 70) scrollBy(0, -14); else if (y > innerHeight - 70) scrollBy(0, 14);
    clearMarks();
    if (drag.kind === 'reading') {
      const under = document.elementFromPoint(x, y);
      const fold = under && under.closest('#lib li.fold');
      drag.target = fold ? fold.dataset.fold : null;
      if (fold) fold.classList.add('drop');
      if (nat && drag.target !== drag.felt) { drag.felt = drag.target; if (fold) buzz('selection'); }
    } else {
      const folds = [...L.querySelectorAll('li.fold')].filter(f => f.dataset.fold && f !== drag.el);
      let idx = folds.length;
      for (let i = 0; i < folds.length; i++) {
        const r = folds[i].querySelector('.fhead').getBoundingClientRect();
        if (y < r.top + r.height / 2) { idx = i; break; }
      }
      drag.target = idx;
      if (folds[idx]) folds[idx].classList.add('ins-before'); else if (folds.length) folds[folds.length - 1].classList.add('ins-after');
    }
    return true;
  }
  async function end() {
    if (hold) { clearTimeout(hold.t); hold = null; }
    if (!drag) return;
    const d = drag; drag = null; suppress = Date.now();
    d.ghost.remove(); d.el.classList.remove('dragging'); clearMarks();
    if (d.target != null) buzz('light');
    try {
      if (d.kind === 'reading' && d.target != null) {
        const cur = lib.find(x => x.id === d.id), to = d.target;
        if (cur && (folders.includes(cur.folder) ? cur.folder : '') !== to) {
          if (to) { prefs.open[to] = true; savePrefs(); }
          cur.folder = to;
          await store.patchReading(d.id, { folder: to });
        }
      } else if (d.kind === 'folder' && d.target != null) {
        const order = folders.filter(f => f !== d.id);
        order.splice(d.target, 0, d.id);
        if (order.join('\n') !== folders.join('\n')) { folders = order; await store.setFolders(order); }
      }
    } finally {
      dragging = false;
      if (renderLater) { renderLater = false; await refresh(); } else renderLib();
    }
  }
  L.addEventListener('touchstart', e => { if (e.touches.length === 1) start(e.touches[0].clientX, e.touches[0].clientY, e.target); }, { passive: true });
  L.addEventListener('touchmove', e => { if (move(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault(); }, { passive: false });
  L.addEventListener('touchend', end);
  L.addEventListener('touchcancel', end);
  L.addEventListener('mousedown', e => { if (e.button === 0) start(e.clientX, e.clientY, e.target); });
  addEventListener('mousemove', e => { if (move(e.clientX, e.clientY)) e.preventDefault(); });
  addEventListener('mouseup', end);
  L.addEventListener('click', e => { if (Date.now() - suppress < 400) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  L.addEventListener('contextmenu', e => { if (hold || drag) e.preventDefault(); });
}
$('lib').addEventListener('click', async e => {
  const o = e.target.closest('[data-id]'), x = e.target.closest('[data-del]'), rr = e.target.closest('[data-reread]');
  if (rr) { rereadOriginal(rr.dataset.reread); return; }
  if (o) openDoc(o.dataset.id);
  if (x) {
    const id = x.dataset.del;
    if (pendingDel !== id) { pendingDel = id; renderLib(); return; }
    pendingDel = null; if (doc && doc.id === id) closeDoc(); await store.removeReading(id); if (nat) nat.plugin.forgetReading({ id });
  }
});
$('lib').addEventListener('change', e => { const s = e.target.closest('[data-mv]'); if (s) store.patchReading(s.dataset.mv, { folder: s.value }); });

// Import a reading's original file again (after importer fixes), keeping its id, folder, place
// and notes: each note and the place move to the same sentence in the new text when it's still
// there, else to the same spot proportionally.
async function rereadOriginal(id, quiet = false) {
  const meta = lib.find(d => d.id === id);
  if (!meta || !library) return false;
  if (!quiet) setStatus('Reading the original again…');
  try {
    const orig = await library.readOriginal(id);
    if (!orig) { if (!quiet) setStatus("This reading's original file isn't in the library folder.", true); return false; }
    const r0 = await readFile(new File([orig.bytes], orig.name), cleanup(), quiet ? () => {} : setStatus);
    if (!r0.paras.length) { if (!quiet) setStatus('No readable text found in the original.', true); return false; }
    const r = toReading(meta.title, r0.paras);
    const old = (await store.getTextRow(id)).paras.flat(), now = r.paras.flat();
    const key = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const keys = now.map(key);
    const remap = (at, quote) => {
      const q = key(quote || old[at] || '').slice(0, 60);
      if (q.length >= 12) {
        const hits = keys.map((k, i) => k.includes(q) ? i : -1).filter(i => i >= 0);
        if (hits.length) { const guess = Math.round(at / Math.max(1, old.length) * now.length); return hits.reduce((a, b) => Math.abs(b - guess) < Math.abs(a - guess) ? b : a); }
      }
      return Math.min(now.length - 1, Math.round(at / Math.max(1, old.length) * now.length));
    };
    const wasOpen = doc && doc.id === id;
    if (wasOpen && quiet) return false;   // never swap the text under someone reading it
    if (wasOpen) closeDoc();
    if (nat) nat.plugin.forgetReading({ id });
    for (const n of await store.notesFor(id)) { const at = remap(+n.at, n.quote); if (at !== +n.at) await store.addNote({ ...n, at }); }
    await store.saveText(id, r.paras, r.skips);
    await store.patchReading(id, { n: r.n, words: r.words, chapters: r.chapters, outline: r.outline, pos: remap(meta.pos || 0), updated: Date.now(), imp: IMPORT_VERSION });
    if (!quiet) setStatus('Read again from the original with the latest fixes.');
    if (wasOpen) await openDoc(id);
    return true;
  } catch (e) { if (!quiet) setStatus('Could not read the original again: ' + (e && e.message || e), true); return false; }
}

// Readings added before the latest importer fixes, read again from their originals in the
// background, one at a time, skipping the one that's open. Runs after a library sync.
let upgrading = false;
async function upgradeReadings() {
  if (upgrading || !library) return;
  upgrading = true;
  try {
    const todo = lib.filter(d => d.dir && d.source === 'file' && (d.imp || 0) < IMPORT_VERSION && !(doc && doc.id === d.id));
    let done = 0;
    for (const d of todo) {
      libUi(`Updating readings with the latest reading fixes (${done + 1} of ${todo.length})…`);
      if (await rereadOriginal(d.id, true)) done++;
      else await store.patchReading(d.id, { imp: IMPORT_VERSION }, true); // no original: don't retry every sync
    }
    if (todo.length) libUi(`Synced with your ${libName} folder. Updated ${done} reading${done === 1 ? '' : 's'} with the latest reading fixes.`);
  } finally { upgrading = false; }
}

// opts.original: { name, bytes } of the imported file, kept in the library folder.
// opts.open: false adds it without opening it (files dropped into the library folder).
// opts.folder: the Cheepify folder to file it in (default: the "Add to" choice).
// Bump when importer changes should reach readings added before them: readings in a library
// folder with an older `imp` are read again from their original file (upgradeReadings).
const IMPORT_VERSION = 3;
async function addReading(title, paras, source, url, opts = {}) {
  if (!paras.length) { setStatus('No readable text found.', true); return; }
  const r = toReading(title, paras);
  const meta = { id: opts.id || store.newId(), title: r.title, folder: opts.folder ?? $('addto').value, n: r.n, words: r.words, chapters: r.chapters, outline: r.outline, ...(opts.who ? { alt: altSentences(r.paras, opts.who) } : {}), pos: 0, notes: 0, updated: Date.now(), source: source || '', url: url || '', imp: IMPORT_VERSION };
  try { await store.addReading(meta, r.paras, r.skips); }
  catch (e) {
    setStatus(e && e.name === 'QuotaExceededError'
      ? "This browser's storage for Cheepify is full. Remove readings you've finished (or turn on a library folder in Chrome or Edge), then try again."
      : 'Could not save: ' + e.message, true);
    return;
  }
  // Ask the browser not to clear the library when space runs low (Safari clears unused sites).
  if (!prefs.persistAsked && navigator.storage && navigator.storage.persist) { prefs.persistAsked = true; savePrefs(); navigator.storage.persist().catch(() => {}); }
  if (!prefs.welcomed) { prefs.welcomed = true; savePrefs(); $('welcome').hidden = true; }
  if (opts.open !== false) addOpen = null;   // added by hand: back to the readings next time
  if (opts.original && library) library.mirror.original(meta.id, opts.original.name, opts.original.bytes);
  setStatus('');
  if (opts.open !== false) { await openDoc(meta.id, r.paras, meta, { skips: r.skips }); if (opts.note) pnote(opts.note); }
  return meta.id;
}

// ---------- reader ----------
function setOutline(o) { outline = o; struct = structure(o); }
function showOutline() {
  $('tocbtn').hidden = !outline.length;
  $('ticks').innerHTML = S.length > 1 ? struct.chapters.filter(c => c > 0).map(c => `<i style="left:${(100 * c / (S.length - 1)).toFixed(2)}%"></i>`).join('') : '';
}
function laterOutline(id, paras, chapters) {
  setTimeout(() => {
    if (!doc || doc.id !== id) return;
    let o = [];
    try { o = inferOutline(paras, chapters); } catch { setStatus('Opened without chapters.'); }
    if (!doc || doc.id !== id) return;
    setOutline(o); doc.outline = o; showOutline(); shownChap = undefined; mark();
    store.patchReading(id, { outline: o }, true).catch(() => {});
    const l = lib.find(d => d.id === id); if (l) l.outline = o;
    retitle(id, o);
  }, 30);
}
// A reading still called "original" (added from a library folder before titles were fixed) takes
// its first heading, else its first short line.
function retitle(id, o) {
  if (!doc || doc.id !== id || !GENERIC_NAME.test(doc.title || '')) return;
  const first = (docParas[0] && docParas[0][0]) || '';
  const t = (o[0] && o[0].title) || (first.length <= 100 ? first.replace(/[.:]$/, '') : '');
  if (!t || GENERIC_NAME.test(t)) return;
  doc.title = t; $('doctitle').textContent = t;
  store.patchReading(id, { title: t, st: Date.now() }).catch(() => {});
  const l = lib.find(d => d.id === id); if (l) l.title = t;
  if (typeof renderLib === 'function') renderLib();
}
// `doc` is the loaded reading. It stays loaded (and can keep playing) on the library screen,
// where the mini player shows it; `readerOn` says whether the reader screen is showing.
// S: sentences as shown; SP: the same sentences as spoken (numbers, dates and abbreviations written out).
let doc = null, S = [], SP = [], spans = [], cum = [], cur = 0, playing = false, struct = { sections: [], chapters: [] }, paraEnd = new Set();
let alt = new Set();   // sentences the second voice speaks (summaries)
let outline = [], readerOn = false, docParas = [], skips = [];
// opts.attach: the native player already has this reading (the page reloaded): follow it, don't reload it.
// opts.show: false opens it on the library screen with the mini player.
async function openDoc(id, paras, meta, opts = {}) {
  meta = meta || lib.find(d => d.id === id) || (await store.listReadings()).find(d => d.id === id);
  if (!meta) return;
  const show = opts.show !== false;
  if (doc && doc.id === id && !opts.attach) { if (show) showReader(); return; }
  if (!opts.attach) stopAll();
  if (paras) skips = opts.skips || [];
  else ({ paras, skips } = await store.getTextRow(id));
  doc = { ...meta }; $('pndone').hidden = true;
  docParas = paras;
  S = paras.flat();
  SP = S.map(spk);
  if (!S.length) { setStatus('That reading is empty.', true); return; }
  renderArt(paras);
  cum = []; let w = 0; for (const s of S) { cum.push(w); w += s.split(/\s+/).length; } cum.push(w);
  // Chapters and sections. Readings saved before outlines get one from their text, worked out
  // after the reading shows (never holding it up) and saved once.
  setOutline(meta.outline || []);
  if (!meta.outline) laterOutline(id, paras, meta.chapters || []);
  else retitle(id, outline);
  paraEnd = new Set(); { let e = -1; for (const p of paras) { e += p.length; paraEnd.add(e); } }
  alt = new Set(meta.alt || []);
  if (kok) { kok.paraEnd = paraEnd; kok.alt = alt; }
  showSummaryButton();
  if (!opts.attach) clearSleep();
  $('doctitle').textContent = doc.title;
  $('seek').max = Math.max(0, S.length - 1);
  showOutline();
  shownChap = undefined;
  if (opts.attach) {
    const st = opts.attach;
    cur = Math.max(0, Math.min(st.index, S.length - 1)); playing = !!st.playing; icon();
    if (st.sleepUntil) setSleep({ until: st.sleepUntil }, true);
    else if (st.sleepStopAt != null) setSleep({ at: st.sleepAt || 'mark', stopAt: st.sleepStopAt }, true);
    mark(); flushPos();
  } else {
    cur = Math.min(doc.pos || 0, S.length - 1);
    if (nat) nat.load(SP, { start: cur, title: doc.title, id: doc.id, paraEnds: [...paraEnd], alt: [...alt], open: show });
  }
  if (show) showReader(); else showLibrary(true);
  showRate(); loadNotes();
}
// The text, with skipped text dimmed in place: blocks before the paragraph they precede,
// inline bits (citations, footnote numbers) inside their sentence.
function renderArt(paras) {
  const blocks = new Map(), inl = new Map();
  skips.forEach((x, k) => { const m = x.off == null ? blocks : inl; if (!m.has(x.at)) m.set(x.at, []); m.get(x.at).push(k); });
  const one = k => {
    const x = skips[k], words = x.text.split(/\s+/).length;
    const shown = x.text.length > 320 ? esc(x.text.slice(0, 280)) + `<span class="more"> … ${words} words</span>` : esc(x.text);
    const small = x.kind === 'header' || x.kind === 'margin' || x.kind === 'linenum';
    return `<p class="sk${small ? ' tag' : ''}" data-k="${k}" data-label="Skipped ${esc(SKIP_LABEL[x.kind] || x.kind)}">${shown}</p>`;
  };
  // A long run of skipped blocks (a cover and contents, a page of chart labels) folds into one
  // line that opens to show them.
  const blk = at => {
    const ks = blocks.get(at) || [];
    if (ks.length < 5) return ks.map(one).join('');
    const kinds = [...new Set(ks.map(k => SKIP_LABEL[skips[k].kind] || skips[k].kind))];
    const what = kinds.length > 3 ? kinds.slice(0, 3).join(', ') + ' and more' : kinds.join(', ');
    return `<details class="sk skrun"><summary>Skipped: ${esc(what)} (${ks.length} pieces)</summary>${ks.map(one).join('')}</details>`;
  };
  const sentence = (s, ks) => {
    if (!ks) return esc(s);
    let out = '', from = 0;
    for (const k of [...ks].sort((a, b) => skips[a].off - skips[b].off)) {
      out += esc(s.slice(from, skips[k].off)) + `<span class="sk" data-k="${k}">${esc(skips[k].text)}</span>`;
      from = skips[k].off;
    }
    return out + esc(s.slice(from));
  };
  let i = 0, html = '';
  for (const p of paras) {
    html += blk(i) + '<p>' + p.map(s => { const h = `<span data-i="${i}">${sentence(s, inl.get(i))} </span>`; i++; return h; }).join('') + '</p>';
  }
  html += blk(i);
  $('art').innerHTML = html;
  $('art').classList.toggle('noskip', !prefs.showSkips);
  spans = [...$('art').querySelectorAll('span[data-i]')];
}

// ---------- skipped text: tap to include ----------
let skipAt = -1;
function openSkip(k) {
  const x = skips[k];
  if (!x) return;
  skipAt = k;
  const label = SKIP_LABEL[x.kind] || x.kind;
  const same = skips.filter(o => o.kind === x.kind).length;
  $('skh').textContent = `Skipped ${label}`;
  $('sktext').textContent = x.text.trim();
  $('skall').hidden = same < 2;
  $('skall').textContent = `Include all ${same}`;
  $('skipsheet').hidden = false;
}
const closeSkip = () => { $('skipsheet').hidden = true; skipAt = -1; };
$('skcancel').onclick = closeSkip;
$('skipsheet').addEventListener('click', e => { if (e.target.id === 'skipsheet') closeSkip(); });
$('skone').onclick = () => { const k = skipAt; closeSkip(); includeKeys([k]); };
$('skall').onclick = () => { const kind = skips[skipAt] && skips[skipAt].kind; closeSkip(); includeKeys(skips.map((x, k) => x.kind === kind ? k : -1).filter(k => k >= 0)); };

// Put skipped text into the reading for good: the text, positions, notes, outline and the native
// player's sentence list all move to match.
async function includeKeys(keys) {
  if (!doc || !keys.length) return;
  return applyText(includeSkips({ paras: docParas, skips, outline, chapters: doc.chapters || [] }, keys));
}
// Skip sentences for good (long-press menu): they become dimmed skipped text you can tap back in.
async function excludeIdx(idxs) {
  if (!doc || !idxs.length) return;
  const r = excludeSentences({ paras: docParas, skips, outline, chapters: doc.chapters || [] }, idxs);
  if (r) return applyText(r);
}
async function applyText(r) {
  const was = playing;
  if (playing) pause();
  const id = doc.id, pos = r.shift(cur);
  try {
    await store.saveText(id, r.paras, r.skips);
    for (const n of await store.notesFor(id)) { const at = r.shift(n.at); if (at !== n.at) await store.addNote({ ...n, at }); }
    await store.patchReading(id, { n: r.n, words: r.words, outline: r.outline, chapters: r.chapters, pos, updated: Date.now() }, true);
  } catch (e) { setStatus('Could not save: ' + e.message, true); return; }
  const meta = { ...doc, n: r.n, words: r.words, outline: r.outline, chapters: r.chapters, pos };
  const l = lib.find(d => d.id === id); if (l) Object.assign(l, meta);
  doc = null;
  await openDoc(id, r.paras, meta, { skips: r.skips, show: readerOn });
  mark(true);
  if (was) play();
}

let risen = false;   // came up from the mini player, so it goes back down to it
function showReader(up) {
  risen = !!up;
  if (NATIVE && !readerOn) tabTop[tab] = scrollY;
  readerOn = true;
  if (nat && doc) nat.plugin.setOpen({ open: true }).catch(() => {});
  nav(up ? 'rise' : 'push', () => {
    if (!readerOn) return;
    $('nb').hidden = true; $('home').hidden = true; $('reader').hidden = false; $('player').hidden = false; $('mini').hidden = true; $('tabbar').hidden = true;
    window.scrollTo(0, 0); mark('now'); setTimeout(() => mark(true), 80);
  });
}
// Back to the library. The reading stays loaded (and keeps playing); the mini player shows it.
function showLibrary(quiet) {
  readerOn = false;
  if (!$('tocsheet').hidden) $('tocsheet').hidden = true;
  if (nat && doc && !quiet) nat.plugin.setOpen({ open: false }).catch(() => {});
  const swap = () => {
    if (readerOn) return;
    if (tab === 'notes') setTab('library', true);
    $('reader').hidden = true; $('player').hidden = true; $('home').hidden = false;
    $('reader').style.transform = '';
    updateMini(); window.scrollTo(0, (NATIVE && !quiet && tabTop[tab]) || 0); refresh();
  };
  if (quiet) swap(); else nav(risen && !$('reader').style.transform ? 'fall' : 'pop', swap);
}
// Stop and unload: the mini player's close button, or the reading was removed.
function closeDoc() {
  if (!doc) return;
  stopAll(); clearSleep();
  if (nat) nat.plugin.closeReading({ id: doc.id }).catch(() => {});
  doc = null; S = []; SP = []; spans = []; outline = [];
  if (readerOn) { readerOn = false; $('reader').hidden = true; $('player').hidden = true; $('home').hidden = false; }
  updateMini();
}
// The iPhone app's tab bar. The tabs share one home screen; CSS shows the part that's open.
let tab = 'library';
const tabTop = {};
function setTab(t, quiet) {
  if (!NATIVE) return;
  const same = t === tab, order = ['library', 'discover', 'notes', 'settings'], from = order.indexOf(tab);
  if (!same && !readerOn) tabTop[tab] = scrollY;
  if (!quiet) {
    pop($('tabbar').querySelector(`[data-tab=${t}] svg`), 0.8);
    if (!same) { slide($(t === 'notes' ? 'nb' : 'home'), order.indexOf(t) > from ? 'right' : 'left', () => showTab(t)); return; }
  }
  showTab(t, quiet, same);
}
function showTab(t, quiet, same) {
  tab = t;
  $('tabbar').querySelectorAll('button').forEach(b => { if (b.dataset.tab === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (t !== 'notes') { $('home').dataset.tab = t; setOpen = t === 'settings'; renderPanels(); }
  if (quiet) return;
  if (t === 'notes') { openNotebook(); return; }
  $('nb').hidden = true; $('home').hidden = false; updateMini();
  scrollTo({ top: same ? 0 : tabTop[t] || 0, behavior: same ? 'smooth' : 'auto' });
}
$('tabbar').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });
let shownChap;
function showChapter() {
  const { chapter, current } = outlineAt(outline, cur);
  const label = chapter ? (current && current !== chapter ? `${chapter.title} · ${current.title}` : chapter.title) : '';
  if (label === shownChap) return;
  shownChap = label;
  $('curchap').hidden = !label; $('curchap').textContent = label;
}
function updateMini() {
  const m = $('mini');
  m.hidden = !doc || readerOn;
  $('tabbar').hidden = !NATIVE || readerOn;
  if (m.hidden) return;
  const { chapter, current } = outlineAt(outline, cur);
  $('mtitle').textContent = doc.title;
  $('mchap').textContent = (current || chapter) ? (current || chapter).title : `${pctAt(cur)}%`;
  $('mprog').style.width = pctAt(cur) + '%';
  $('mppath').setAttribute('d', playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M8 5v14l11-7z');
  $('mpp').setAttribute('aria-label', playing ? 'Pause' : 'Play');
}
$('mopen').onclick = () => { if (doc) showReader(true); };
$('mpp').onclick = () => playing ? pause() : play();
$('mclose').onclick = closeDoc;
function mark(scroll) {
  if (!doc) return;
  spans.forEach((s, i) => { s.classList.toggle('cur', i === cur); s.classList.toggle('done', i < cur); });
  showChapter(); updateMini();
  $('seek').value = cur;
  const tot = cum[cum.length - 1] || 1;
  $('pct').textContent = Math.round(100 * cum[cur] / tot) + '%';
  const m = Math.round((tot - cum[cur]) / (175 * effRate()));
  $('left').textContent = m < 1 ? 'under a minute left' : m + ' min left';
  if (scroll && readerOn && spans[cur]) {
    const r = spans[cur].getBoundingClientRect(), bot = innerHeight - $('player').offsetHeight - 20;
    if (r.top < 20 || r.bottom > bot) spans[cur].scrollIntoView({ block: 'center', behavior: scroll === 'now' || matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  }
  queuePos();
}
let posT = null;
function queuePos() { if (!doc) return; doc.pos = cur; clearTimeout(posT); posT = setTimeout(flushPos, 1500); }
function flushPos() { clearTimeout(posT); if (doc) store.patchReading(doc.id, { pos: doc.pos, updated: Date.now() }, true).catch(() => {}); }

// The end of a reading: play starts it over, and marking it complete is one tap.
let ended = '';
function finished() {
  ended = doc ? doc.id : '';
  const d = doc && lib.find(x => x.id === doc.id);
  $('pndone').hidden = !d || !!d.done;
  if (readerOn && !document.hidden) buzz('success');
  pnote('Finished. Play starts it again.');
}
$('pndone').onclick = async () => {
  $('pndone').hidden = true; buzz('success');
  if (doc) { await store.patchReading(doc.id, { done: true, doneAt: Date.now() }); pnote('Marked complete. Turn on Show completed in your readings to see it.'); }
};

// ---------- engines ----------
const hooks = {
  onStart() { heard = true; clearTimeout(watchT); },
  onSentence(i) {
    heard = true;
    cur = i; mark(true);
    if (nat) return true; // the native player enforces the sleep timer itself
    if (isKokoro()) {
      showKdebug();
      // Slower than speech here: say so once, with the ways round it.
      if (kokoroStats.calls >= 4 && kokoroStats.rtf > 1.1 && !slowWarned) {
        slowWarned = true;
        pnote('This device makes the natural voice a little slower than it speaks, so there may be pauses. For smooth listening, use Locked listening (headphones) to prepare ahead, or a device voice.');
        $('pnalt').hidden = false;
      }
    }
    if (sleep && ((sleep.kind === 'min' && sleep.expired) || (sleep.kind === 'at' && i >= sleep.stopAt))) {
      playing = false; icon(); releaseLock(); dev.stop(); kok && kok.stop(); flushPos(); clearSleep();
      pnote('The sleep timer stopped playback. Sleep well.');
      return false;
    }
    return true;
  },
  onEnd() { heard = true; cur = S.length - 1; playing = false; icon(); releaseLock(); mark(); flushPos(); clearSleep(); finished(); },
  onError(msg) {
    logErr('voice: ' + msg);
    // A stalled natural voice: restart it once on a single thread, then offer a device voice.
    if (msg === 'stalled' && isKokoro()) return kokoroStalled();
    playing = false; icon(); releaseLock(); pnote(msg);
  },
  onBusy(b) {
    clearTimeout(busyT);
    pnote(b ? 'Preparing the voice…' : IDLE_NOTE);
    // Taking a while: a device voice is one tap away.
    if (b && isKokoro()) busyT = setTimeout(() => { if (/Preparing the voice/.test($('pnote').textContent)) $('pnalt').hidden = false; }, 4000);
    else if (kState === 'ready') $('pnalt').hidden = true;
    showKdebug();
  },
  // Changes the native player made on its own: lock screen, calls, sleep timer, the end.
  onNativeState(d) {
    if (!doc) return;
    if (typeof d.index === 'number') cur = Math.min(d.index, S.length - 1);
    playing = !!d.playing; icon(); mark(true); flushPos();
    if (d.reason === 'ended') { clearSleep(); finished(); }
    else if (d.reason === 'sleep') { clearSleep(); pnote('The sleep timer stopped playback. Sleep well.'); }
    else if (d.reason === 'interrupted') pnote('Paused for a call or Siri. It picks up again afterwards.');
    else pnote(IDLE_NOTE);
  },
};
let busyT = null, slowWarned = false;
const dev = createDeviceEngine(hooks);
const kok = kokoroSupported() && !NATIVE ? createKokoroEngine(hooks) : null;
const natp = NATIVE ? await nativePlugins().catch(e => { console.error(e); return null; }) : null;
const nat = natp ? createNativeEngine(natp.speech, hooks) : null;
if (nat) {
  // Scans and photos: the phone recognizes the text (CheepifyOCR.swift), the web code lays it out.
  setRecognizer(async canvas => (await natp.speech.recognizeText({ image: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] })).lines);
  $('file').accept += ',image/*';
  $('droph').textContent = 'Add a file or photo';
  $('dropn').textContent = 'PDF, Word, EPUB, text, or a photo or scan of a page';
  $('paste').placeholder = 'Paste text, or a link to an article';
}
// The iPhone app saves .m4a with Apple's encoder; the web saves .mp3.
const FMT = nat ? 'Audio' : 'MP3';
// Phone and tablet browsers (not the iPhone app): the natural voice runs about four times slower
// than speech there, so it only plays live where a benchmark on this device says it keeps up
// (RTF below LIVE_RTF). Elsewhere it works through Locked listening (prepared ahead). Computers
// play it live until a benchmark says otherwise.
const MOBILE = !NATIVE && (/iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)));
const LIVE_RTF = 0.8;
let sessionDevice = false;   // a voice didn't start in time: a device voice reads for the rest of this session
const kChosen = () => prefs.voice.startsWith('k:') && !!kok;
const liveKokoro = () => prefs.kBench ? prefs.kBench.rtf < LIVE_RTF : !MOBILE;
const isKokoro = () => kChosen() && liveKokoro() && !sessionDevice;
const prepOnly = () => kChosen() && !liveKokoro() && !sessionDevice;
// The last few problems, for "Copy debug info".
const errLog = [];
const logErr = m => { errLog.push(`${new Date().toISOString().slice(11, 19)} ${m}`); if (errLog.length > 12) errLog.shift(); };
addEventListener('error', e => logErr('error: ' + (e.message || e.type)));
addEventListener('unhandledrejection', e => logErr('rejection: ' + ((e.reason && e.reason.message) || e.reason)));
const engine = () => nat || (isKokoro() ? kok : dev);
const haltAll = () => { dev.stop(); kok && kok.stop(); nat && nat.stop(); };
// Locked listening plays prepared audio faster with pitch kept (#3), so it goes up to 3x.
const effRate = () => Math.min(lk ? 3 : engine().maxRate, prefs.rate);

let lock = null;
async function grabLock() { if (nat) return; try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
function releaseLock() { try { lock && lock.release(); lock = null; } catch {} }
function icon() { $('ppath').setAttribute('d', playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M8 5v14l11-7z'); $('pp').setAttribute('aria-label', playing ? 'Pause' : 'Play'); updateMini(); liveMediaSession(); }
function play() {
  if (!doc) return;
  if (ended === doc.id && cur >= S.length - 1) { cur = 0; mark(true); }
  ended = ''; $('pndone').hidden = true;
  if (lk && lkAudio.ended) exitLocked();   // past the prepared audio: carry on with the live voice
  if (lk) { lkAudio.play().catch(e => pnote("Couldn't play the prepared audio: " + e.message)); return; }
  // The natural voice can't keep up live here: play never waits on it. The best device voice
  // reads now; the natural voice stays available through Locked listening (prepared ahead).
  if (prepOnly() && !play.told) {
    play.told = true;
    pnote(`The natural voice is too slow to play live in this browser, so ${bestDevice ? voiceName(bestDevice) : "the browser's own voice"} is reading. To hear the natural voice, prepare it ahead with Locked listening, or use the Cheepify iPhone app, which plays it live.`);
  }
  if (!nat && !isKokoro() && !synth) { pnote('This browser has no built-in voices. Try Chrome, Safari or Edge.'); return; }
  playing = true; icon(); grabLock();
  watchAudio();
  if (isKokoro()) kok.unlock();   // inside the tap: iPhones only start audio from a gesture
  // Web: the natural voice downloads on the first play, then playback starts.
  if (isKokoro() && kState !== 'ready') {
    ensureKokoro().then(ok => {
      if (!playing || (ok && !isKokoro())) return;   // gone, or a device voice took over meanwhile
      if (!ok) { useDeviceVoice(); }
      engine().setRate(effRate()); engine().start(SP, cur);
    }).catch(e => {
      pnote(`The natural voice couldn't load (${e.message}), so a device voice is reading instead.`);
      useDeviceVoice();
      if (playing) { engine().setRate(effRate()); engine().start(SP, cur); }
    });
    return;
  }
  if (nat && nat.isKokoro && natKokoro && natKokoro.status === 'loading') pnote('Preparing the Kokoro voice… The first launch measures this phone, which takes a few seconds.');
  engine().setRate(effRate());
  engine().start(SP, cur);
}
// Never stuck: a voice that hasn't made a sound 3 seconds after play hands over to the best
// device voice for the rest of the session (web only; the iPhone app has its own fallbacks).
let heard = false, watchT = null, devRetried = false;
function watchAudio() {
  clearTimeout(watchT); heard = false; watchAudio.extra = false;
  if (nat) return;
  watchT = setTimeout(noAudio, 3000);
}
function noAudio() {
  if (!playing || heard || lk || nat || !doc) return;
  if (!$('ksheet').hidden) { watchT = setTimeout(noAudio, 3000); return; }   // waiting on "download on mobile data?"
  // The one-time benchmark holds the voice for a moment: one more window, once.
  if (benching && !watchAudio.extra) { watchAudio.extra = true; watchT = setTimeout(noAudio, 3000); return; }
  const wasKok = isKokoro();
  logErr(`no audio after 3 s (${wasKok ? 'natural voice, ' + kState : 'device voice ' + (prefs.voice || 'default')})`);
  haltAll();
  let why, v = bestDevice;
  if (wasKok) {
    sessionDevice = true;
    why = kState === 'ready' ? "The natural voice hadn't started after 3 seconds" : prefs.kHave ? 'The natural voice is still loading' : 'The natural voice is still downloading';
  } else if (!devRetried && synth) {
    devRetried = true;
    why = "That voice hadn't started after 3 seconds";
    if (v && prefs.voice === 'd:' + vkey(v)) v = null;   // already the best one: try the browser's own
    prefs.voice = v ? 'd:' + vkey(v) : 'd:'; savePrefs(); $('voice').value = prefs.voice;
  } else {
    playing = false; icon(); releaseLock();
    pnote('No voice is making a sound. Check the volume and the silent switch, or try another browser.');
    return;
  }
  dev.setVoice(v);
  pnote(`${why}, so ${v ? voiceName(v) : "the browser's own voice"} is reading${wasKok ? ' for this session' + (kState === 'ready' || prefs.kHave ? '' : '. The download carries on for next time') : ''}.`);
  $('pnalt').hidden = true;
  showRate(); showKdebug();
  watchAudio();
  dev.setRate(effRate()); dev.start(SP, cur);
}
function pause() { if (lk) lkAudio.pause(); playing = false; icon(); releaseLock(); dev.pause(); kok && kok.pause(); nat && nat.pause(); flushPos(); }
function stopAll() { if (lk) exitLocked(); playing = false; icon(); releaseLock(); haltAll(); if (doc) flushPos(); }
function jump(i) {
  i = Math.max(0, Math.min(i, S.length - 1));
  // Locked listening: inside the prepared audio, seek it; outside, leave locked listening.
  if (lk) {
    const t = i >= lk.a && i < lk.b ? timeOf(lk.map, i) : null;
    if (t != null) { lkAudio.currentTime = t; cur = i; mark(true); return; }
    const was = playing; exitLocked(); if (was) { cur = i; mark(true); play(); return; }
  }
  const was = playing;
  if (nat) { if (!was) nat.seek(i); } else { dev.stop(); kok && kok.stop(); }
  cur = i; mark(true);
  if (sleep && sleep.kind === 'at') { sleep.stopAt = stopFor(sleep.at); syncSleep(); }
  if (was) { playing = true; engine().start(SP, cur); }
}

// ---------- sleep timer ----------
let sleep = null, sleepTick = null;
const nextIn = list => { const n = list.find(x => x > cur); return n == null ? S.length : n; };
const stopFor = at => at === 'end' ? S.length : nextIn(at === 'section' ? struct.sections : struct.chapters);
function clearSleep() { if (sleep && nat) nat.clearSleep(); sleep = null; clearInterval(sleepTick); $('sleeprow').hidden = true; $('sleepbtn').classList.remove('on'); }
function showSleep() {
  if (!sleep) return clearSleep();
  $('sleeprow').hidden = false; $('sleepbtn').classList.add('on');
  if (sleep.kind === 'min') {
    const left = Math.max(0, sleep.until - Date.now());
    if (!left) { sleep.expired = true; if (!playing) { clearSleep(); return; } $('sleepleft').textContent = 'Stopping after this sentence'; return; }
    const m = Math.floor(left / 60000), s = Math.floor(left / 1000) % 60;
    $('sleepleft').textContent = `Sleep in ${m}:${String(s).padStart(2, '0')}`;
  } else {
    $('sleepleft').textContent = { section: 'Stopping at the end of this section', chapter: 'Stopping at the end of this chapter', end: 'Stopping at the end of the reading' }[sleep.at] || 'Stopping at the point you chose';
  }
}
// `restoring`: taken from the native player after a reload, so there's nothing to send back.
function setSleep(opt, restoring) {
  clearInterval(sleepTick);
  sleep = opt.until ? { kind: 'min', until: opt.until } : opt.min ? { kind: 'min', until: Date.now() + opt.min * 60000 } : { kind: 'at', at: opt.at, stopAt: opt.stopAt ?? stopFor(opt.at) };
  showSleep();
  sleepTick = setInterval(showSleep, 1000);
  if (!restoring) syncSleep();
}
// The native player enforces the timer so it works while locked; the countdown here is display.
function syncSleep() {
  if (!nat || !sleep) return;
  nat.setSleep(sleep.kind === 'min' ? { minutes: Math.max(0, sleep.until - Date.now()) / 60000 } : { stopAt: sleep.stopAt, at: sleep.at });
}
$('sleepbtn').onclick = () => { $('sleepsheet').hidden = false; };
$('sleepcancel').onclick = () => { $('sleepsheet').hidden = true; };
$('sleepsheet').addEventListener('click', e => {
  if (e.target.id === 'sleepsheet') { $('sleepsheet').hidden = true; return; }
  const b = e.target.closest('[data-min],[data-at]'); if (!b) return;
  setSleep(b.dataset.min ? { min: +b.dataset.min } : { at: b.dataset.at });
  $('sleepsheet').hidden = true;
});
$('sleepplus').onclick = () => {
  if (sleep && sleep.kind === 'min') { sleep.until = Math.max(sleep.until, Date.now()) + 5 * 60000; sleep.expired = false; showSleep(); syncSleep(); }
  else setSleep({ min: 5 });
};
$('sleepoff').onclick = clearSleep;

// ---------- summary in two voices (iPhones with Apple Intelligence) ----------
// Written on the phone by Apple's model, a piece at a time (summary.js), and saved as its own reading.
let summing = null, sumState = null, sumMin = 10;
async function checkSummary() {
  if (!nat) return;
  try { sumState = await nat.plugin.summaryStatus(); } catch { sumState = null; }
  showSummaryButton();
}
function showSummaryButton() {
  // Hidden where the phone can never do it; shown with the reason where a setting or a download is missing.
  const can = sumState && (sumState.available || sumState.fixable);
  $('sumbtn').hidden = !(can && doc && doc.source !== 'summary' && lengthsFor(doc.words || 0).length);
}
$('sumbtn').onclick = async () => {
  if (!summing) {
    await checkSummary();
    if (!doc || !sumState) return;
    const opts = lengthsFor(doc.words || 0);
    if (!opts.includes(sumMin)) sumMin = opts[opts.length - 1];
    $('sumlens').innerHTML = opts.map(m => `<button class="pill${m === sumMin ? '' : ' off'}" data-min="${m}" aria-pressed="${m === sumMin}">${m} min</button>`).join('');
    $('sumstatus').textContent = sumState.available ? '' : sumState.reason;
    $('sumgo').hidden = !sumState.available; $('sumbar').hidden = true; $('sumcancel').textContent = 'Close';
  }
  $('sumsheet').hidden = false;
};
$('sumlens').onclick = e => {
  const b = e.target.closest('[data-min]'); if (!b || summing) return;
  sumMin = +b.dataset.min;
  for (const x of $('sumlens').children) { const on = x === b; x.classList.toggle('off', !on); x.setAttribute('aria-pressed', on); }
};
$('sumhide').onclick = () => { $('sumsheet').hidden = true; };
$('sumcancel').onclick = () => { if (summing) { summing.cancel = true; $('sumstatus').textContent = 'Stopping…'; } else $('sumsheet').hidden = true; };
$('sumgo').onclick = async () => {
  if (summing || !doc) return;
  const job = summing = { cancel: false, id: doc.id }, minutes = sumMin, title = doc.title, folder = doc.folder || '';
  const input = { paras: docParas, outline, title, minutes };
  $('sumgo').hidden = true; $('sumhide').hidden = false; $('sumcancel').textContent = 'Cancel';
  $('sumbar').hidden = false; $('sumbar').firstElementChild.style.width = '0%';
  const ask = async q => {
    for (let tries = 0; ; tries++) {
      if (job.cancel) throw new Error('cancelled');
      try { const { text } = await nat.plugin.summarize(q); if (job.cancel) throw new Error('cancelled'); return text; }
      catch (e) {
        // Busy, or interrupted while the app was in the background: wait and ask again.
        if (job.cancel || e.code !== 'BUSY' || tries >= 4) throw e;
        await new Promise(r => setTimeout(r, 1500 * (tries + 1)));
      }
    }
  };
  try {
    const r = await summarize(input, ask, p => {
      if (job.cancel) return;
      $('sumbar').firstElementChild.style.width = Math.round(100 * p.done / p.total) + '%';
      const part = `part ${Math.min(p.total, p.done + 1)} of ${p.total}`;
      $('sumstatus').textContent = (p.stage === 'read' ? `Reading it through${p.round ? ' again' : ''}, ${part}` : `Writing the summary, ${part}`) + '. Keep Cheepify open; you can hide this and keep reading.';
    });
    const { paras, who } = summaryParas(r, title, minutes, head);
    const left = r.left ? ` ${r.left} part${r.left === 1 ? '' : 's'} of the reading couldn't be summarized and ${r.left === 1 ? 'is' : 'are'} left out.` : '';
    const stay = !playing && doc && doc.id === job.id && readerOn;
    const id = await addReading(`${title.slice(0, 118)} (${minutes} min summary)`, paras, 'summary', '', { folder, who, open: stay });
    $('sumsheet').hidden = true;
    if (id) { const msg = (stay ? 'Summary ready.' : 'The summary is in your readings.') + left; if (readerOn) pnote(msg); else setStatus(msg); }
  } catch (e) {
    $('sumstatus').textContent = job.cancel ? 'Stopped. Nothing was saved.' : 'The summary failed: ' + (e.message || e);
    $('sumsheet').hidden = false;
  } finally {
    summing = null; nat.plugin.summaryEnd().catch(() => {});
    $('sumgo').hidden = false; $('sumhide').hidden = true; $('sumbar').hidden = true; $('sumcancel').textContent = 'Close';
  }
};
checkSummary();

// ---------- MP3 export (Kokoro) ----------
let exporting = null;
if (kok || nat) $('expbtn').hidden = false;
if (nat) { $('exh').textContent = 'Save as audio'; $('expbtn').title = 'Save as audio'; $('expbtn').innerHTML = 'Audio<span class="sr-only"> export</span>'; }
$('exvoice').innerHTML = KOKORO_VOICES.map(([id, n, a]) => `<option value="${id}">${n} · ${a}</option>`).join('');
$('expbtn').onclick = () => {
  if (exporting) { $('expsheet').hidden = false; return; }   // reopened mid-export: just show progress
  if (nat) {
    $('exvoice').innerHTML = $('voice').innerHTML;
    $('exvoice').value = prefs.voice;
    // Same speed as playback, to the nearest option.
    const opts = [...$('exspeed').options].map(o => +o.value);
    $('exspeed').value = String(opts.reduce((a, b) => Math.abs(b - effRate()) < Math.abs(a - effRate()) ? b : a));
    $('exdesc').textContent = 'Renders the reading on this iPhone and saves an audio file (.m4a) to Files, On My iPhone, Cheepify. It keeps going if you hide this, switch apps or lock the phone: iOS shows its progress, and you get a notification when it\'s done. Anything already played is reused.';
    $('exstatus').textContent = '';
    estimateExport();
  } else {
    $('exvoice').value = prefs.voice.startsWith('k:') ? prefs.voice.slice(2) : KOKORO_DEFAULT_VOICE;
    $('exstatus').textContent = kState === 'ready' ? '' : 'The first export downloads the natural voice model (about 90 MB) once.';
  }
  $('exbar').hidden = true; $('exgo').hidden = false; $('excancel').textContent = 'Close';
  $('expsheet').hidden = false;
};
$('excancel').onclick = () => { if (exporting) { exporting.cancel = true; nat && nat.plugin.cancelExport(); } else $('expsheet').hidden = true; };
$('exhide').onclick = () => { $('expsheet').hidden = true; };
// Progress on the MP3 button while an export runs with its sheet hidden.
const exBadge = pc => { $('expbtn').innerHTML = (pc == null ? FMT : `${FMT} ${pc}%`) + '<span class="sr-only"> export</span>'; };
// An honest estimate from this phone's measured Kokoro speed and what's already cached.
const fmtMin = s => s < 90 ? 'under 2 minutes' : `about ${Math.round(s / 60)} minutes`;
async function estimateExport() {
  if (!nat || exporting || !doc) return;
  const { a, b } = exportRange();
  const voice = allVoices.find(v => 'd:' + vkey(v) === $('exvoice').value);
  try {
    const e = await nat.plugin.exportEstimate({ start: a, end: b, voiceId: voice ? voice.id : '', rate: +$('exspeed').value });
    if (exporting) return;
    const pc = Math.round(100 * e.cached);
    $('exstatus').textContent = `Audio length ${fmtMin(e.audioSeconds)}. Rendering on this iPhone takes ${fmtMin(e.seconds)}` + (pc ? ` (${pc}% already rendered).` : '.');
  } catch {}
}
['exrange', 'exvoice', 'exspeed'].forEach(id => $(id).addEventListener('change', estimateExport));
const exportRange = () => {
  const range = $('exrange').value;
  let a = 0, b = S.length;
  if (range === 'from') a = cur;
  if (range === 'chapter') { const ch = struct.chapters; a = [0, ...ch].filter(x => x <= cur).pop(); b = nextIn(ch); }
  const part = range === 'chapter' ? ' - chapter' : range === 'from' ? ` - from ${pctAt(a)}%` : '';
  return { a, b, part };
};
async function nativeExport(job) {
  const { a, b, part } = exportRange();
  const voice = allVoices.find(v => 'd:' + vkey(v) === $('exvoice').value);
  $('exbar').hidden = false; $('exstatus').textContent = 'Rendering…';
  const t0 = Date.now();
  let bgWarned = false;
  let background = false;
  const mode = await nat.plugin.addListener('exportMode', e => {
    background = !!e.background;
    $('exhide').hidden = !background;
    if (!background) $('exstatus').textContent = 'Rendering… This iPhone can\'t render in the background, so keep Cheepify open with the screen on.';
  });
  const sub = await nat.plugin.addListener('exportProgress', ({ done, total }) => {
    // Time left from the pace so far (cached sentences go fast, so this settles after a few).
    const left = (Date.now() - t0) / done * (total - done) / 1000;
    $('exbar').firstElementChild.style.width = (100 * done / total) + '%';
    exBadge(Math.floor(100 * done / total));
    $('exstatus').textContent = `Rendering sentence ${done} of ${total}${done > 5 ? ` · ${fmtMin(left)} left` : ''}` + (bgWarned ? '. It paused while Cheepify was in the background.' : background ? '. You can hide this or lock the phone.' : '');
  });
  const bg = await nat.plugin.addListener('exportBackground', () => {
    bgWarned = true;
    $('exstatus').textContent = 'Cheepify went to the background, so the export is paused. Come back and keep the screen on to finish it.';
  });
  try {
    await nat.plugin.exportAudio({ start: a, end: b, voiceId: voice ? voice.id : '', rate: +$('exspeed').value, title: safeName(doc.title) + part });
    $('exstatus').textContent = 'Done. The audio is in Files, On My iPhone, Cheepify.';
  } catch (e) {
    throw new Error(job.cancel || /^cancel/i.test(e.message) ? 'cancelled' : e.message);
  } finally { sub.remove(); bg.remove(); mode.remove(); exBadge(null); $('exhide').hidden = true; }
}
$('exgo').onclick = async () => {
  if (exporting) return;
  pause();
  const job = exporting = { cancel: false };
  $('exgo').hidden = true; $('excancel').textContent = 'Cancel';
  try {
    if (nat) await nativeExport(job); else {
    $('exstatus').textContent = 'Loading the natural voice…';
    const watch = setInterval(() => { if (kState === 'loading') $('exstatus').textContent = $('kstatus').textContent; }, 300);
    try { if (!(await ensureKokoro())) throw new Error('the natural voice is needed for MP3 export'); } finally { clearInterval(watch); }
    await loadScript('lame.min.js');
    const { a, b, part } = exportRange();
    const voice = $('exvoice').value, speed = +$('exspeed').value, t0 = Date.now();
    $('exbar').hidden = false; grabLock(); $('exhide').hidden = false;
    // The same pipeline as locked listening: batched calls, even loudness, punctuation pauses.
    const seg = await renderSegment({
      SP, a, b, paraEnd, job, Mp3Encoder: globalThis.lamejs.Mp3Encoder,
      mixer: mixVoice, voiceAt: i => alt.has(i) ? partnerVoice(voice) : voice,
      gen: async (texts, i) => { const d = await kokoroGenerate(texts.join(' '), alt.has(i) ? partnerVoice(voice) : voice, speed); return { ...d, parts: splitParts(d.audio, d.sr, texts) }; },
      onProgress: (doneN, total) => {
        const mins = Math.ceil((Date.now() - t0) / doneN * (total - doneN) / 60000);
        $('exbar').firstElementChild.style.width = (100 * doneN / total) + '%';
        exBadge(Math.floor(100 * doneN / total));
        $('exstatus').textContent = `Rendering sentence ${doneN} of ${total}${doneN > 3 ? ` · about ${mins} min left` : ''} · keep this tab open; you can hide this`;
      },
    });
    download(`${safeName(doc.title)}${part}.mp3`, seg.blob, 'audio/mpeg');
    $('exstatus').textContent = 'Done. Your MP3 is in your downloads.';
    }
  } catch (e) {
    $('exstatus').textContent = e.message === 'cancelled' ? 'Export cancelled.' : 'Export failed: ' + e.message;
  }
  exporting = null; releaseLock(); exBadge(null); $('exhide').hidden = true;
  $('exgo').hidden = false; $('exgo').textContent = 'Export again'; $('excancel').textContent = 'Close';
};
// ---------- locked listening (web): prepared audio that plays with the phone locked ----------
// See locked.js. One <audio> element plays a prepared MP3; a timing map keeps the highlight in
// step; Media Session gives lock-screen controls.
const lkAudio = $('laudio');
let lk = null, lkJob = null, lkNext = null;
const LK_OPTS = [['chapter', 'The rest of this chapter'], ['15', 'The next 15 minutes'], ['30', 'The next 30 minutes'], ['60', 'The next 60 minutes']];
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Seconds of work per second of audio, measured as Kokoro runs here (a guess until then).
const measuredRtf = () => prefs.kRtf || (prefs.kBench && prefs.kBench.rtf) || (MOBILE ? 4 : 0.8);
if (kok && !NATIVE) $('lockbtn').hidden = false;
lkAudio.preservesPitch = true; lkAudio.webkitPreservesPitch = true;
const lkVoice = () => prefs.voice.startsWith('k:') ? prefs.voice.slice(2) : KOKORO_DEFAULT_VOICE;
const sentWords = () => S.map(s => s.split(/\s+/).filter(Boolean).length);
const fmtDur = s => s < 60 ? 'under a minute' : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`;
function lkPlan(mode, from = cur) {
  const words = sentWords();
  const r = planRange({ words, cur: from, mode: mode === 'chapter' ? 'chapter' : 'minutes', minutes: +mode, chapters: struct.chapters, stopAt: sleep && sleep.kind === 'at' ? sleep.stopAt : null });
  // A minutes sleep timer: prepare no more than is left on it.
  if (sleep && sleep.kind === 'min') r.b = Math.min(r.b, planRange({ words, cur: from, mode: 'minutes', minutes: Math.max(0.5, (sleep.until - Date.now()) / 60000) }).b);
  return { ...r, est: estimate(words, r.a, r.b, measuredRtf()) };
}
function openLockSheet() {
  if (!doc) return;
  // Slow here (a phone browser): offer a short stretch too, and say plainly how slow it is.
  const rtf = measuredRtf(), slow = rtf > 2;
  const plans = (slow ? [['5', 'The next 5 minutes'], ...LK_OPTS] : LK_OPTS).map(([m, label]) => ({ m, label, ...lkPlan(m) }));
  // Default: the rest of the chapter if it prepares in five minutes or less, otherwise the
  // longest stretch that does (at least 15 minutes).
  const fits = plans.filter(p => p.est.prepSec <= 300);
  const def = fits.find(p => p.m === 'chapter') || fits.filter(p => p.m !== 'chapter').pop() || plans[1];
  $('lkopts').innerHTML = '<legend class="sr-only">How much to prepare</legend>' + plans.map(p => `<label><input type="radio" name="lkm" value="${p.m}"${p === def ? ' checked' : ''}> <span>${p.label}</span><span class="est">${fmtDur(p.est.audioSec)} of audio · prepares in about ${fmtDur(p.est.prepSec)}</span></label>`).join('');
  $('lkvoice').textContent = (prefs.voice.startsWith('k:') ? `Read in ${KOKORO_VOICES.find(v => v[0] === lkVoice())?.[1] || 'Hazel'}, the natural voice.` : 'Locked listening uses the natural voice (Hazel), so it reads in Heart instead of your device voice.')
    + (slow ? ` This browser makes it about ${Math.round(rtf)} times slower than speech, so preparing takes much longer than listening. The Cheepify iPhone app plays it live.` : '')
    + ' Keep Cheepify open with the screen on while it prepares; prepared audio is kept, so playing it again is instant.';
  $('lkstatus').textContent = ''; $('lkbar').hidden = true; $('lkgo').hidden = false; $('lkgo').textContent = 'Prepare'; $('lkcancel').textContent = 'Close';
  $('locksheet').hidden = false;
}
// Prepares (or takes from the cache) the audio for `mode` from sentence `from`.
async function prepareLocked(mode, from, job, onProgress = () => {}) {
  if (!(await ensureKokoro())) throw new Error('locked listening needs the natural voice');
  const voice = lkVoice(), { a, b } = lkPlan(mode, from);
  const key = await segKey(doc.id, voice, SP.slice(a, b));
  const hit = await cacheGet(key).catch(() => null);
  if (hit) return { ...hit, a, b, mode, cached: true };
  await loadScript('lame.min.js');
  const seg = await renderSegment({
    SP, a, b, paraEnd, job, onProgress, Mp3Encoder: globalThis.lamejs.Mp3Encoder,
      mixer: mixVoice, voiceAt: i => alt.has(i) ? partnerVoice(voice) : voice,
    gen: async (texts, i) => {
      const t = performance.now();
      const d = await kokoroGenerate(texts.join(' '), alt.has(i) ? partnerVoice(voice) : voice, 1);
      const r = (performance.now() - t) / 1000 / Math.max(0.5, d.audio.length / d.sr);
      prefs.kRtf = prefs.kRtf ? prefs.kRtf * 0.8 + r * 0.2 : r;
      return { ...d, parts: splitParts(d.audio, d.sr, texts) };
    },
  });
  savePrefs();
  await cachePut(key, seg).catch(() => {});
  return { ...seg, a, b, mode };
}
function startLocked(seg, autoplay) {
  const wasUrl = lk && lk.url;
  haltAll(); playing = false;
  lk = { ...seg, url: URL.createObjectURL(seg.blob) };
  lkAudio.src = lk.url;
  lkAudio.playbackRate = Math.min(3, prefs.rate);
  lkAudio.currentTime = Math.max(0, timeOf(lk.map, cur) ?? 0);
  if (wasUrl) URL.revokeObjectURL(wasUrl);
  setMediaSession();
  showLockRow();
  if (autoplay) lkAudio.play().catch(e => pnote('Tap play to start the prepared audio. (' + e.message + ')'));
}
function exitLocked() {
  if (!lk) return;
  if (lkNext && lkNext.job) lkNext.job.cancel = true;
  lkAudio.pause();
  URL.revokeObjectURL(lk.url);
  lkAudio.removeAttribute('src'); lkAudio.load();
  lk = null; lkNext = null;
  $('lockrow').hidden = true; $('lockbtn').classList.remove('on');
  if ('mediaSession' in navigator) for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward']) try { navigator.mediaSession.setActionHandler(a, null); } catch {}
}
function lockEndLabel() {
  if (!lk) return '';
  if (lk.b >= S.length) return 'to the end of the reading';
  const { chapter } = outlineAt(outline, Math.max(lk.a, lk.b - 1));
  return lk.mode === 'chapter' && chapter ? `to the end of ${chapter.title}` : `to ${pctAt(lk.b)}%`;
}
function showLockRow(ended) {
  if (!lk) return;
  $('lockrow').hidden = false; $('lockbtn').classList.add('on');
  $('lockleft').textContent = ended ? `Locked listening: the prepared audio ended (${lockEndLabel()}).` : `Locked listening: ${fmtDur(lk.duration)} prepared, ${lockEndLabel()}. Plays with the phone locked.`;
  $('lockmore').hidden = !(ended && lk.b < S.length);
}
function setMediaSession() {
  if (!('mediaSession' in navigator) || !lk) return;
  const { chapter } = outlineAt(outline, cur);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: doc.title, artist: 'Cheepify', album: chapter ? chapter.title : '', artwork: [192, 512].map(n => ({ src: new URL(`icons/icon-${n}.png`, location.href).href, sizes: `${n}x${n}`, type: 'image/png' })) });
  } catch {}
  const seekTo = t => { lkAudio.currentTime = Math.max(0, Math.min(t, (lkAudio.duration || lk.duration) - 0.05)); };
  const sentenceStep = d => {
    const k = lk.map.findIndex(m => m.i === sentenceAt(lk.map, lkAudio.currentTime));
    // "Previous" restarts the sentence if it's more than two seconds in.
    const tgt = d < 0 && lkAudio.currentTime - lk.map[k].t > 2 ? k : k + d;
    if (lk.map[tgt]) seekTo(lk.map[tgt].t);
  };
  const h = {
    play: () => lkAudio.play(), pause: () => lkAudio.pause(),
    previoustrack: () => sentenceStep(-1), nexttrack: () => sentenceStep(1),
    seekbackward: e => seekTo(lkAudio.currentTime - (e.seekOffset || 15)), seekforward: e => seekTo(lkAudio.currentTime + (e.seekOffset || 15)),
    seekto: e => seekTo(e.seekTime),
  };
  for (const [a, f] of Object.entries(h)) try { navigator.mediaSession.setActionHandler(a, f); } catch {}
}
lkAudio.addEventListener('play', () => { if (!lk) return; playing = true; icon(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; });
lkAudio.addEventListener('pause', () => { if (!lk) return; playing = false; icon(); flushPos(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; });
lkAudio.addEventListener('timeupdate', () => {
  if (!lk) return;
  const i = sentenceAt(lk.map, lkAudio.currentTime);
  if (i !== cur) { cur = i; mark(!document.hidden); }
  if (sleep && sleep.kind === 'min' && Date.now() >= sleep.until) { lkAudio.pause(); clearSleep(); pnote('The sleep timer stopped playback. Sleep well.'); }
  // With the screen on, prepare what comes next while the last five minutes play.
  const left = ((lkAudio.duration || lk.duration) - lkAudio.currentTime) / (lkAudio.playbackRate || 1);
  if (!document.hidden && playing && left < 300 && lk.b < S.length && !lkNext && !sleep) {
    const job = { cancel: false }, from = lk.b, mode = lk.mode;
    lkNext = { job };
    prepareLocked(mode, from, job).then(seg => { if (lkNext && lkNext.job === job) lkNext = { job, seg }; }).catch(() => { lkNext = null; });
  }
});
lkAudio.addEventListener('ended', () => {
  if (!lk) return;
  if (lkNext && lkNext.seg) { const seg = lkNext.seg; lkNext = null; cur = seg.a; startLocked(seg, true); return; }
  playing = false; icon();
  cur = Math.min(lk.b, S.length - 1); mark(true); flushPos();
  if (sleep) { clearSleep(); pnote('The sleep timer stopped playback. Sleep well.'); }
  showLockRow(true);
});
document.addEventListener('visibilitychange', () => {
  // Back from the lock screen: put the highlight where the audio is.
  if (!document.hidden && lk) { cur = sentenceAt(lk.map, lkAudio.currentTime); mark(true); }
});
$('lockbtn').onclick = openLockSheet;
$('lockoff').onclick = () => { exitLocked(); pnote(IDLE_NOTE); };
$('lockmore').onclick = () => { if (lk) { cur = Math.min(lk.b, S.length - 1); openLockSheet(); } };
$('lkcancel').onclick = () => { if (lkJob) lkJob.cancel = true; else $('locksheet').hidden = true; };
$('locksheet').addEventListener('click', e => { if (e.target.id === 'locksheet' && !lkJob) $('locksheet').hidden = true; });
// A tenth of a second of silence (WAV). Played on the Prepare tap, it lets iPhone Safari start the
// prepared audio later without another tap (Safari only lets an element play from a user gesture).
const SILENCE = (() => {
  const n = 2400, b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer), w = (o, s) => [...s].forEach((c, k) => b[o + k] = c.charCodeAt(0));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let s = ''; for (const x of b) s += String.fromCharCode(x); return 'data:audio/wav;base64,' + btoa(s);
})();
$('lkgo').onclick = async () => {
  if (lkJob) return;
  if (!lk) { lkAudio.src = SILENCE; lkAudio.play().catch(() => {}); }
  const mode = ($('lkopts').querySelector('input:checked') || {}).value || 'chapter';
  pause();
  const job = lkJob = { cancel: false }, t0 = Date.now();
  $('lkgo').hidden = true; $('lkcancel').textContent = 'Cancel'; $('lkbar').hidden = false;
  $('lkstatus').textContent = 'Getting the natural voice ready…';
  const watch = setInterval(() => { if (kState === 'loading') $('lkstatus').textContent = $('kstatus').textContent; }, 300);
  grabLock();
  try {
    const seg = await prepareLocked(mode, cur, job, (done, total) => {
      clearInterval(watch);
      const left = (Date.now() - t0) / done * (total - done) / 1000;
      $('lkbar').firstElementChild.style.width = (100 * done / total) + '%';
      $('lkstatus').textContent = `Preparing sentence ${done} of ${total}${done > 3 ? ` · about ${fmtDur(left)} left` : ''}. Keep Cheepify open.`;
    });
    $('locksheet').hidden = true;
    startLocked(seg, true);
    pnote(seg.cached ? 'Prepared earlier, so it started straight away. You can lock your phone.' : 'Ready. You can lock your phone; it keeps playing.');
  } catch (e) {
    $('lkstatus').textContent = e.message === 'cancelled' ? 'Cancelled.' : "Couldn't prepare: " + e.message;
    $('lkgo').hidden = false; $('lkgo').textContent = 'Try again';
  } finally { clearInterval(watch); lkJob = null; releaseLock(); $('lkcancel').textContent = 'Close'; $('lkbar').hidden = true; }
};

$('pp').onclick = () => playing ? pause() : play();
$('prev').onclick = () => jump(cur - 1);
$('next').onclick = () => jump(cur + 1);
// Back or forward 15 seconds: exactly, in prepared audio; otherwise the sentence that starts
// about 15 seconds away at this speed (at least one sentence).
function skip15(dir) {
  if (!doc) return;
  if (lk && !lkAudio.ended) {
    const end = (lkAudio.duration || lk.duration) - 0.05;
    lkAudio.currentTime = Math.max(0, Math.min(lkAudio.currentTime + 15 * dir, end));
    const i = sentenceAt(lk.map, lkAudio.currentTime); if (i !== cur) { cur = i; mark(true); }
    return;
  }
  jump(skipTarget(cum, cur, dir, 15, effRate()));
}
// The page leaves room for the player, however tall it is (two rows of buttons on a phone).
if (globalThis.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--ph', $('player').offsetHeight + 'px')).observe($('player'));
$('back15').onclick = $('mback').onclick = () => skip15(-1);
$('fwd15').onclick = $('mfwd').onclick = () => skip15(1);
// Lock screen and media keys for live playback on the web (Locked listening sets its own): previous
// and next sentence as the track buttons, 15-second seeks where the platform shows them.
function liveMediaSession() {
  if (!doc || !('mediaSession' in navigator) || lk || nat) return;
  try { navigator.mediaSession.metadata = new MediaMetadata({ title: doc.title, artist: 'Cheepify' }); } catch {}
  const h = {
    play: () => play(), pause: () => pause(),
    previoustrack: () => jump(cur - 1), nexttrack: () => jump(cur + 1),
    seekbackward: () => skip15(-1), seekforward: () => skip15(1),
  };
  for (const [a, f] of Object.entries(h)) try { navigator.mediaSession.setActionHandler(a, f); } catch {}
  try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; } catch {}
}
// Dragging the position clicks past every 5%, and more firmly past each chapter.
$('seek').addEventListener('input', e => {
  const was = cur; cur = +e.target.value; mark();
  if (!nat || was === cur) return;
  const crossed = [...$('ticks').children].some(i => { const at = parseFloat(i.style.left) / 100 * (S.length - 1); return (was < at) !== (cur < at); });
  const step = v => Math.floor(20 * v / Math.max(1, S.length - 1));
  if (crossed) buzz('rigid', 0.7); else if (step(was) !== step(cur)) buzz('selection');
});
$('seek').addEventListener('change', e => jump(+e.target.value));

// ---------- speed + voices ----------
const RATES = [0.75, 0.9, 1, 1.15, 1.25, 1.4, 1.5, 1.75, 2, 2.25, 2.5, 3];
function showRate() { $('rate').textContent = (+effRate().toFixed(2)) + '×'; if (doc) mark(); }
function setRate(d) {
  const list = RATES.filter(r => r <= (lk ? 3 : engine().maxRate));
  let i = list.findIndex(r => r >= effRate() - 0.001); if (i < 0) i = list.length - 1;
  const top = i + d >= list.length || i + d < 0;
  i = Math.max(0, Math.min(list.length - 1, i + d));
  if (nat) { if (top) { buzz('rigid', 0.6); shake($('rate')); } else { buzz('selection'); pop($('rate'), 0.85); } }
  prefs.rate = list[i]; savePrefs(); showRate();
  engine().setRate(effRate());
  if (lk) { lkAudio.playbackRate = effRate(); return; }
  if (playing) engine().start(SP, cur);
  if (d > 0 && prefs.rate >= engine().maxRate && engine().maxRate < 3) pnote('Kokoro tops out at 2×. Pick a device voice to go faster.');
}
$('rdown').onclick = () => setRate(-1);
$('rup').onclick = () => setRate(1);

const NOVELTY = /eloquence|bells|bubbles|jester|whisper|zarvox|trinoids|organ|bahh|boing|albert|bad news|good news|wobble|cellos|superstar|junior|ralph|grandma|grandpa|rocko|shelley|reed|sandy|flo\b|eddy|fred/i;
const vkey = v => v.id || v.name; // native voices have stable ids; web voices are keyed by name
let allVoices = [], bestDevice = null;
const voiceName = v => v.name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
const vscore = v => (v.quality === 'premium' ? 5 : v.quality === 'enhanced' ? 4 : 0) + (/premium/i.test(v.name) ? 5 : 0) + (/enhanced|natural|neural|online/i.test(v.name) ? 4 : 0) + (/google|microsoft/i.test(v.name) ? 1 : 0) + (v.localService === false ? 1 : 0);
let natVoices = null, natKokoro = null;
const KOKORO_DEFAULT = 'd:kokoro:' + KOKORO_DEFAULT_VOICE;
function buildVoices() {
  if (nat && !natVoices) { $('voice').innerHTML = '<option value="">Loading voices…</option>'; return; }
  const every = nat ? (natVoices || []) : synth ? synth.getVoices() : [];
  const kv = every.filter(v => v.backend === 'kokoro'), all = every.filter(v => v.backend !== 'kokoro');
  allVoices = every;
  const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
  let dn; try { dn = new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }); } catch {}
  const lname = l => { try { return dn ? dn.of(l) : l; } catch { return l; } };
  const groups = new Map(), best = [], nov = [];
  for (const v of all) {
    if (v.novelty || NOVELTY.test(v.name)) { nov.push(v); continue; }
    const base = (v.lang || '').slice(0, 2).toLowerCase();
    if (base === lang && vscore(v) >= 4) best.push(v);
    const g = lname(base) || 'Other';
    if (!groups.has(g)) groups.set(g, { base, v: [] });
    groups.get(g).v.push(v);
  }
  const sortV = a => a.sort((x, y) => vscore(y) - vscore(x) || x.name.localeCompare(y.name));
  const qual = v => v.quality === 'premium' ? ' · Premium' : v.quality === 'enhanced' ? ' · Enhanced' : '';
  const opt = v => `<option value="d:${esc(vkey(v))}">${esc(v.name.replace(/\s*\(.*?\)\s*/g, ' ').trim())}${qual(v)} · ${esc(v.lang)}</option>`;
  let h = '';
  if (kv.length) h += '<optgroup label="Natural (Kokoro)">' + kv.map(v => `<option value="d:${esc(v.id)}">${esc(v.name)} · ${v.lang === 'en-GB' ? 'UK' : 'US'}</option>`).join('') + '</optgroup>';
  if (kok) h += `<optgroup label="${liveKokoro() ? 'Natural (Kokoro, runs on this device)' : 'Natural voice (prepares ahead)'}">` + KOKORO_VOICES.map(([id, n, a]) => `<option value="k:${id}">${n} · ${a}</option>`).join('') + '</optgroup>';
  if (best.length) h += '<optgroup label="Best on this device">' + sortV(best).map(opt).join('') + '</optgroup>';
  for (const [g, { v }] of [...groups.entries()].sort((a, b) => (b[1].base === lang) - (a[1].base === lang) || a[0].localeCompare(b[0])))
    h += `<optgroup label="${esc(g)}">` + sortV(v).map(opt).join('') + '</optgroup>';
  if (nov.length) h += '<optgroup label="Novelty">' + nov.map(opt).join('') + '</optgroup>';
  $('voice').innerHTML = h || '<option value="">No voices found</option>';
  $('vcount').textContent = `Found ${all.length} voice${all.length === 1 ? '' : 's'} on this device` + (kv.length ? `, plus ${kv.length} Kokoro voices.` : '.');
  const vals = [...$('voice').options].map(o => o.value);
  const fallback = best[0] ? 'd:' + vkey(sortV(best)[0]) : (vals.find(v => !v.startsWith('d:kokoro:')) || vals[0] || '');
  // Hazel replaced Heart as the default: anyone still on Heart moves over, once.
  if ((nat ? kv.length : kok) && !prefs.hazel) { prefs.hazel = true; if (/^(k|d:kokoro):af_heart$/.test(prefs.voice)) prefs.voice = nat ? KOKORO_DEFAULT : 'k:' + KOKORO_DEFAULT_VOICE; savePrefs(); }
  // In the iPhone app Kokoro is the default voice, once, even if a device voice was saved before.
  if (nat && kv.length && !prefs.nativeKokoro) { prefs.nativeKokoro = true; prefs.voice = KOKORO_DEFAULT; savePrefs(); }
  // On computers Kokoro is the default voice too, once; a device voice chosen later sticks.
  if (kok && !MOBILE && !prefs.webKokoro) { prefs.webKokoro = true; if (!prefs.voice.startsWith('d:')) prefs.voice = 'k:' + KOKORO_DEFAULT_VOICE; savePrefs(); }
  // Phone and tablet browsers start on the best device voice (once), so the first play speaks.
  if (MOBILE && !prefs.mobileDevice) { prefs.mobileDevice = true; if (!prefs.voice.startsWith('d:')) prefs.voice = 'd:'; savePrefs(); }
  const wantDevice = prefs.voice.startsWith('d:') && !prefs.voice.startsWith('d:kokoro:');
  // No device voice listed (yet)? '' is the browser's default voice.
  const devFallback = best[0] ? 'd:' + vkey(sortV(best)[0]) : (vals.find(v => v.startsWith('d:') && !v.startsWith('d:kokoro:')) || '');
  if (!vals.includes(prefs.voice) && !(wantDevice && !devFallback)) prefs.voice = wantDevice ? devFallback : kok && !MOBILE ? 'k:' + KOKORO_DEFAULT_VOICE : vals.includes(KOKORO_DEFAULT) ? KOKORO_DEFAULT : MOBILE ? devFallback || fallback : fallback;
  $('voice').value = prefs.voice;
  bestDevice = all.find(v => 'd:' + vkey(v) === devFallback) || null;
  // A natural voice chosen but not playing live: the best device voice reads live meanwhile.
  (nat || dev).setVoice(every.find(v => 'd:' + vkey(v) === prefs.voice) || (!nat && prefs.voice.startsWith('k:') ? bestDevice : null));
  if (nat && natKokoro && natKokoro.status === 'failed') {
    const v = every.find(x => 'd:' + vkey(x) === prefs.voice);
    pnote(`Kokoro couldn't start (${natKokoro.error || 'unknown error'}), so ${v ? v.name : 'a device voice'} is reading instead.`);
  }
  if (kok && prefs.voice.startsWith('k:')) kok.setVoice(prefs.voice.slice(2));
  showRate();
}
const loadNativeVoices = () => nativeVoices(nat.plugin).then(r => { natVoices = r.voices; natKokoro = r.kokoro; buildVoices(); }).catch(e => pnote('Could not list voices: ' + e.message));
if (nat) {
  loadNativeVoices();
  // A voice downloaded in Settings shows up without restarting.
  nat.plugin.addListener('voicesChanged', loadNativeVoices);
  nat.plugin.addListener('kokoroSlow', () => pnote('Kokoro is generating slower than it plays on this iPhone. A device voice will play more smoothly.'));
  nat.plugin.addListener('kokoroStatus', d => {
    natKokoro = d;
    if (d.status === 'failed') loadNativeVoices(); else if (d.status === 'ready' && /Preparing the Kokoro/.test($('pnote').textContent)) pnote(IDLE_NOTE);
    showKdebug();
  });
  nat.plugin.addListener('kokoroStats', d => { kstats = d; showKdebug(); });
}
// Hidden debug line (Voices, "Show Kokoro speed"): is the phone keeping up?
let kstats = null;
function showKdebug() {
  const el = $('kdebug');
  el.hidden = !((nat || kok) && prefs.kdebug);
  if (el.hidden) return;
  if (!nat) {
    // Web: is the natural voice keeping up, and how is it running?
    const k = kokoroStats;
    el.textContent = `Natural voice ${k.status}${k.status === 'ready' ? ` · ${k.threads} thread${k.threads === 1 ? '' : 's'} · ${k.isolated ? 'isolated' : 'not isolated'} · ${k.cores} cores` : ''}${k.calls ? ` · RTF ${k.rtf.toFixed(2)} (last ${k.lastRtf.toFixed(2)}): ${k.rtf < 1 ? 'keeping up' : 'slower than speech'}` : ''}${prefs.kBench ? ` · benchmark ${prefs.kBench.rtf.toFixed(2)} (${liveKokoro() ? 'plays live' : 'prepares ahead'})` : ''}${sessionDevice ? ' · device voice this session' : ''}`;
    return;
  }
  const k = natKokoro || {};
  if (!kstats) { el.textContent = `Kokoro ${k.status || '…'}${k.threads ? ` · ${k.threads} threads` : ''}`; return; }
  const keep = kstats.rtf && kstats.rtf < 1 ? 'keeping up' : 'falling behind';
  el.textContent = `Kokoro RTF ${kstats.rtf.toFixed(2)} (last ${kstats.lastRtf.toFixed(2)}) · ${kstats.threads} threads · ${Math.round(kstats.buffered)} s ahead · ${kstats.waiting ? 'waiting for audio' : keep}`;
}
if ($('kdebugrow')) $('kdebugrow').hidden = !(NATIVE || kok);
// Everything a bug report needs, in one paste.
async function debugInfo() {
  let version = 'unknown';
  try { version = IS_EXT ? 'extension ' + chrome.runtime.getManifest().version : ((await (await fetch('sw.js', { cache: 'no-store' })).text()).match(/VERSION = '([^']+)'/) || [])[1] || version; } catch {}
  const k = kokoroStats, ua = navigator.userAgent;
  const browser = /CriOS/.test(ua) ? 'Chrome (iOS)' : /FxiOS/.test(ua) ? 'Firefox (iOS)' : /EdgiOS|Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'other';
  const eng = nat ? (nat.isKokoro ? 'native Kokoro' : 'native device voice') : lk ? 'locked listening (prepared audio)' : isKokoro() ? 'natural voice, live' : prepOnly() ? 'natural voice, prepares ahead' : 'device voice';
  return [
    ...(discover && discover.stats() ? [`Discover: ${JSON.stringify(discover.stats())}`] : []),
    `Cheepify ${version} · ${NATIVE ? 'iPhone app' : IS_EXT ? 'Chrome extension' : 'web'}${MOBILE ? ' · phone/tablet browser' : ''}`,
    `Browser: ${browser} · ${ua}`,
    `Device: ${navigator.hardwareConcurrency || '?'} cores${navigator.deviceMemory ? ` · ${navigator.deviceMemory} GB` : ''} · ${screen.width}x${screen.height} · isolated ${!!globalThis.crossOriginIsolated}`,
    `Voice: ${prefs.voice || '(default)'} · engine ${eng} · speed ${effRate()}x${sessionDevice ? ' · device voice this session' : ''}`,
    `Natural voice: ${kState} · ${k.status}${k.threads ? ` · ${k.threads} thread(s)` : ''} · RTF ${k.calls ? `${k.rtf.toFixed(2)} (last ${k.lastRtf.toFixed(2)}, ${k.calls} calls)` : 'n/a'} · benchmark ${prefs.kBench ? `${prefs.kBench.rtf} on ${new Date(prefs.kBench.at).toISOString().slice(0, 10)}` : 'not run'} · prep RTF ${prefs.kRtf ? prefs.kRtf.toFixed(2) : 'n/a'} · threads pref ${prefs.kThreads || 'auto'}`,
    `Reading: ${doc ? `${S.length} sentences, at ${cur}, ${outline.length} chapters` : 'none open'}`,
    `Last errors: ${errLog.length ? '\n  ' + errLog.join('\n  ') : 'none'}`,
  ].join('\n');
}
$('copydebug').onclick = async () => {
  const t = await debugInfo();
  let ok = false;
  try { await navigator.clipboard.writeText(t); ok = true; } catch {}
  if (!ok) { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { ok = document.execCommand('copy'); } catch {} a.remove(); }
  $('copydebugnote').textContent = ok ? 'Copied. Paste it into your message.' : "Couldn't copy here.";
  window.__debugInfo = t;
};
if ($('hapticck')) {
  $('hapticck').checked = !prefs.nohaptics;
  $('hapticck').onchange = () => { prefs.nohaptics = !$('hapticck').checked; savePrefs(); buzz('medium'); };
}
if ($('kdebugck')) {
  $('kdebugck').checked = !!prefs.kdebug;
  $('kdebugck').onchange = () => { prefs.kdebug = $('kdebugck').checked; savePrefs(); showKdebug(); };
}
else if (synth) { synth.onvoiceschanged = buildVoices; setTimeout(buildVoices, 600); }
$('voice').onchange = e => {
  const was = playing; stopAll(); prefs.voice = e.target.value; savePrefs();
  sessionDevice = false; devRetried = false;   // a voice picked by hand gets a fresh chance
  buildVoices();
  if (prefs.rate > engine().maxRate) pnote('Kokoro tops out at 2×. Pick a device voice to go faster.');
  if (was) play();
};

// ---------- Kokoro on the web: the default voice, downloaded on the first play ----------
// kState: 'none' (not downloaded this session), 'loading', 'ready'. The browser caches the model,
// so after the first time "loading" is quick and needs no network.
let kState = 'none', kLoading = null;
if (!kok) $('kokorobox').hidden = true;
// Mobile data or Data Saver: ask before a 90 MB download.
const metered = () => { const c = navigator.connection; return !!(c && (c.saveData || c.type === 'cellular' || /(^|-)(2g|3g)$/.test(c.effectiveType || ''))); };
function askKokoro() {
  return new Promise(ok => {
    $('ksheet').hidden = false; $('kyes').focus();
    const done = v => { $('ksheet').hidden = true; $('kyes').onclick = $('kno').onclick = null; ok(v); };
    $('kyes').onclick = () => done(true); $('kno').onclick = () => done(false);
  });
}
// Progress across all the model's files, as one percentage.
function kokoroProgress() {
  const files = new Map();
  const say = msg => { $('kstatus').textContent = msg; if ((playing || kLoading) && !sessionDevice && !/restarting/.test($('pnote').textContent)) pnote(msg); };
  return p => {
    // The model file is in: what's left is starting it, which sends no progress.
    if (/\.onnx$/.test(p.file || '') && (p.status === 'done' || (p.status === 'progress' && p.total && p.loaded >= p.total))) return say('Starting the natural voice… (up to a minute on a phone)');
    if (p.status !== 'progress' || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let a = 0, b = 0; for (const [l, t] of files.values()) { a += l; b += t; }
    // Files report one at a time, so measure against the whole model (about 92 MB) to keep it rising.
    say(`Downloading the natural voice (one time, about 90 MB)… ${Math.min(99, Math.round(100 * a / Math.max(b, 92e6)))}%`);
  };
}
async function ensureKokoro(fromButton, quiet) {
  if (kState === 'ready') return true;
  if (!kLoading) {
    if (!fromButton && metered() && !prefs.kokoroOk && !(await askKokoro())) return false;
    prefs.kokoroOk = true; savePrefs();
    kState = 'loading'; if (!quiet) $('pnalt').hidden = false;
    if (!quiet) pnote('Getting the natural voice ready…');
    // A start that stalls (no word from the model for a minute) retries once on one thread.
    const threads = () => prefs.kThreads;
    const load = () => loadKokoro(kokoroProgress(), { threads: threads(), quietMs: globalThis.__kQuietMs });
    kLoading = load().catch(e => {
      if (e.message !== 'stalled' || threads() === 1) throw e;
      logErr('natural voice start stalled (threads ' + (prefs.kThreads || 'auto') + '), retrying on one');
      prefs.kThreads = 1; savePrefs();
      $('kstatus').textContent = 'The natural voice stalled while starting, so it is trying again on one processor thread…';
      return load();
    }).then(() => {
      kState = 'ready'; $('pnalt').hidden = true;
      $('kstatus').textContent = 'The natural voice is downloaded and works offline.'; $('kdl').hidden = true;
      prefs.kHave = true; savePrefs();
      if ((!quiet || playing) && !sessionDevice) pnote(IDLE_NOTE);
      setTimeout(benchKokoro, 1500);
    }, e => {
      kState = 'none'; kLoading = null; $('pnalt').hidden = true;
      if (e.message === 'stalled') e = new Error("the natural voice didn't start on this device (it stopped responding). Use a device voice, or try again after closing other tabs");
      $('kstatus').textContent = 'The natural voice could not load: ' + e.message; logErr('natural voice load: ' + e.message); throw e;
    });
  }
  await kLoading;
  return true;
}
// The benchmark: how fast the natural voice runs here, measured once it's loaded and idle (and
// again after 30 days). Below LIVE_RTF it plays live; above, it prepares ahead.
const BENCH_TEXT = 'Checking how quickly the natural voice runs on this device.';
let benching = false;
async function benchKokoro() {
  if (benching || kState !== 'ready' || (prefs.kBench && Date.now() - prefs.kBench.at < 30 * 864e5)) return;
  // Not while it's busy speaking or preparing: that would measure the queue, not the device.
  if ((playing && isKokoro()) || lkJob || (lkNext && !lkNext.seg)) { setTimeout(benchKokoro, 30000); return; }
  benching = true;
  try {
    await kokoroGenerate('Warming up.', 'af_heart', 1);
    const t = performance.now();
    const d = await kokoroGenerate(BENCH_TEXT, 'af_heart', 1);
    const rtf = (performance.now() - t) / 1000 / Math.max(0.5, d.audio.length / d.sr);
    const was = liveKokoro();
    prefs.kBench = { rtf: +rtf.toFixed(2), at: Date.now() }; savePrefs();
    if (was !== liveKokoro()) {
      buildVoices();
      if (kChosen()) pnote(liveKokoro() ? 'The natural voice is fast enough on this device to play live.' : 'The natural voice is slower than speech on this device, so it prepares ahead (Locked listening); device voices play instantly.');
    }
  } catch (e) { logErr('benchmark: ' + e.message); }
  benching = false;
  showKdebug();
}
// Computers that passed before: load the natural voice in the background, so play starts at once.
if (kok && !MOBILE && prefs.kHave && kChosen() && liveKokoro()) setTimeout(() => ensureKokoro(true, true).catch(() => {}), 1500);

// The natural voice stopped answering (seen on some phones with several threads): restart it on
// one thread and carry on; if that stalls too, say so and offer a device voice.
async function kokoroStalled() {
  logErr('natural voice stalled (threads ' + (prefs.kThreads || 'auto') + ')');
  resetKokoro(); kState = 'none'; kLoading = null; kok.clearCache();
  if (prefs.kThreads !== 1) {
    prefs.kThreads = 1; savePrefs();
    pnote('The natural voice stalled, so it is restarting on a single processor thread…');
    try { await ensureKokoro(false, true); if (playing) { kok.setRate(effRate()); kok.start(SP, cur); } return; } catch {}
  }
  playing = false; icon(); releaseLock();
  pnote('The natural voice is too slow on this device right now. Use a device voice, or Locked listening (headphones) to prepare audio ahead.');
  $('pnalt').hidden = false;
}

// One tap from the natural voice to the best device voice.
function useDeviceVoice() {
  const d = [...$('voice').options].map(o => o.value).find(v => v.startsWith('d:') && !v.startsWith('d:kokoro:'));
  $('pnalt').hidden = true;
  // 'd:' with no name is the browser's default voice, for browsers that don't list theirs.
  prefs.voice = d || 'd:'; savePrefs(); if (d) $('voice').value = d;
  (nat || dev).setVoice(allVoices.find(v => 'd:' + vkey(v) === d) || null);
  showRate();
  return true;
}
$('devswitch').onclick = () => { const was = playing; stopAll(); if (useDeviceVoice() && was) play(); };
$('kdl').onclick = () => ensureKokoro(true).catch(() => {});

// ---------- notes ----------
let notes = [], nAt = 0, nWas = false, noClick = 0, pendNote = null;
// The iPhone app dictates with the keyboard's own microphone: no microphone permission needed.
const Rec = nat ? null : globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
let rec = null, recOn = false;
const pctAt = i => Math.round(100 * (cum[i] || 0) / (cum[cum.length - 1] || 1));
async function loadNotes() { if (!doc) return; notes = await store.notesFor(doc.id); renderNotes(); }
function renderNotes() {
  const at = new Set(notes.map(n => n.at));
  spans.forEach((s, i) => s.classList.toggle('has-note', at.has(i)));
  $('gonotes').textContent = notes.length ? `Notes · ${notes.length}` : 'Notes';
  $('ntitle').textContent = notes.length ? `Notes (${notes.length})` : 'Notes';
  $('nexp').hidden = !notes.length;
  $('nlist').innerHTML = notes.map(n => `<li><button class="q" data-at="${+n.at}"><b>${pctAt(n.at)}%</b>"${esc(n.quote)}"</button><div class="tx">${esc(n.text)}</div><button class="x${pendNote === n.id ? ' warn' : ''}" data-nd="${esc(n.id)}">${pendNote === n.id ? 'Sure?' : 'Delete'}</button></li>`).join('');
}
$('nlist').addEventListener('click', async e => {
  const q = e.target.closest('[data-at]'), d = e.target.closest('[data-nd]');
  if (q) jump(+q.dataset.at);
  if (d) {
    const id = d.dataset.nd;
    if (pendNote !== id) { pendNote = id; renderNotes(); return; }
    pendNote = null;
    const n = notes.find(x => x.id === id);
    if (n) await store.deleteNote(n);
  }
});
$('gonotes').onclick = () => $('notes').scrollIntoView({ behavior: 'smooth' });
function openNote(i, gesture) {
  if (!doc) return;
  nAt = Math.max(0, Math.min(i, S.length - 1));
  nWas = playing; if (playing) pause();
  $('nq').textContent = S[nAt];
  $('sh').textContent = `Note at ${pctAt(nAt)}%`;
  $('ntext').value = ''; $('npart').textContent = '';
  $('sheet').hidden = false;
  $('nmic').hidden = !Rec;
  if (Rec && gesture) { startDict(); $('nhint').textContent = 'Listening. Save when you are done (Cmd or Ctrl+Enter).'; }
  else { $('ntext').focus(); $('nhint').textContent = Rec ? 'Tap Dictate to speak, or type.' : "Tap the microphone on your keyboard to dictate, or type."; }
}
function startDict() {
  try {
    rec = new Rec();
    rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || 'en-US';
    rec.onresult = e => {
      let part = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { const ta = $('ntext'); ta.value = (ta.value ? ta.value.replace(/\s*$/, ' ') : '') + r[0].transcript.trim(); }
        else part += r[0].transcript;
      }
      $('npart').textContent = part;
    };
    rec.onstart = () => { recOn = true; $('nmic').classList.add('on'); $('nmic').textContent = 'Stop dictating'; };
    rec.onend = () => { recOn = false; $('nmic').classList.remove('on'); $('nmic').textContent = 'Dictate'; };
    rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { $('nhint').textContent = "Microphone access was blocked. Type, or use your keyboard's microphone."; } };
    rec.start();
  } catch { $('nhint').textContent = 'Dictation is not available here. Type your note instead.'; $('ntext').focus(); }
}
function stopDict() { return new Promise(ok => { if (!rec || !recOn) return ok(); rec.addEventListener('end', () => ok(), { once: true }); try { rec.stop(); } catch { ok(); } setTimeout(ok, 1500); }); }
async function closeNote(resume) { await stopDict(); $('sheet').hidden = true; if (resume && nWas) play(); }
async function saveNote() {
  await stopDict();
  const text = ($('ntext').value + ' ' + ($('npart').textContent || '')).trim();
  if (!text) return closeNote(true);
  await store.addNote({ id: store.newId(), readingId: doc.id, at: nAt, quote: S[nAt], text, created: Date.now() });
  closeNote(true);
}
$('nsave').onclick = saveNote;
$('ncancel').onclick = () => closeNote(true);
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeNote(true); });
$('nmic').onclick = () => recOn ? stopDict() : startDict();
$('notebtn').onclick = () => openNote(cur, true);

// Tap a sentence to jump there; double-tap to play from it; long-press (touch) or right-click to add a note.
let lastTap = { i: -1, t: 0 };
$('art').addEventListener('click', e => {
  if (Date.now() < noClick) return;
  if (e.target.closest('summary')) return;   // opens or folds a run of skipped text
  const sk = e.target.closest('.sk[data-k]');
  if (sk) { openSkip(+sk.dataset.k); return; }
  const s = e.target.closest('span[data-i]'); if (!s) return;
  const i = +s.dataset.i, now = Date.now();
  if (lastTap.i === i && now - lastTap.t < 400) {
    lastTap = { i: -1, t: 0 };
    if (!playing) { if (cur !== i) jump(i); play(); }
    return;
  }
  lastTap = { i, t: now };
  jump(i);
});
$('art').addEventListener('dblclick', e => e.preventDefault());
// Long press (touch) or right-click: a small menu for that sentence (#13).
let lp = null, pmAt = -1;
$('art').addEventListener('touchstart', e => {
  const s = e.target.closest('span[data-i]'); if (!s || e.touches.length !== 1) return;
  const t = e.touches[0];
  lp = { s, x: t.clientX, y: t.clientY, opened: false, timer: setTimeout(() => { s.classList.add('press'); lp.opened = true; noClick = Date.now() + 700; openMenu(+s.dataset.i, lp.x, lp.y); }, 500) };
}, { passive: true });
$('art').addEventListener('touchmove', e => {
  if (!lp || lp.opened) return;
  const t = e.touches[0];
  if (Math.hypot(t.clientX - lp.x, t.clientY - lp.y) > 10) { clearTimeout(lp.timer); lp = null; }
}, { passive: true });
$('art').addEventListener('touchend', e => {
  if (!lp) return;
  clearTimeout(lp.timer); lp.s.classList.remove('press');
  if (lp.opened) e.preventDefault();
  lp = null;
});
$('art').addEventListener('contextmenu', e => { const s = e.target.closest('span[data-i]'); if (!s) return; e.preventDefault(); if (Date.now() < noClick) return; openMenu(+s.dataset.i, e.clientX, e.clientY); });
// The word under a point, for the menu's Pronunciation item.
function wordAt(x, y) {
  if (x == null) return '';
  let node, off;
  if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
  else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { node = p.offsetNode; off = p.offset; } }
  if (!node || node.nodeType !== 3) return '';
  const t = node.textContent, W = /[\p{L}\p{N}'’-]/u;
  let a = off, b = off;
  while (a > 0 && W.test(t[a - 1])) a--;
  while (b < t.length && W.test(t[b])) b++;
  return t.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
}
let pmWord = '';
function openMenu(i, x, y) {
  if (nat) buzz('medium');
  if (!doc) return;
  pmAt = i;
  const like = likeSentences(S, i).length;
  pmWord = wordAt(x, y);
  $('pmpron').hidden = !pmWord;
  $('pmpron').textContent = `Pronunciation of “${pmWord}”…`;
  $('pmtext').textContent = S[i];
  $('pmskipall').hidden = like < 2;
  $('pmskipall').textContent = `Skip all like this (${like})`;
  $('pmcopy').textContent = 'Copy text';
  $('pmenu').hidden = false;
  $('pmnote').focus();
}
// Closing the menu ends the long press, so the reader takes taps again straight away.
const closeMenu = () => { $('pmenu').hidden = true; noClick = 0; spans.forEach(s => s.classList.remove('press')); };
$('pmcancel').onclick = closeMenu;
$('pmenu').addEventListener('click', e => { if (e.target.id === 'pmenu') closeMenu(); });
$('pmnote').onclick = () => { closeMenu(); openNote(pmAt, false); };
$('pmplay').onclick = () => { closeMenu(); if (cur !== pmAt) jump(pmAt); if (!playing) play(); };
$('pmcopy').onclick = async () => {
  try { await navigator.clipboard.writeText(S[pmAt]); $('pmcopy').textContent = 'Copied'; setTimeout(closeMenu, 500); }
  catch { $('pmcopy').textContent = "Couldn't copy"; }
};
$('pmskip').onclick = () => { closeMenu(); excludeIdx([pmAt]); };
$('pmpron').onclick = () => { closeMenu(); openPron(pmWord); };

// ---------- pronunciations (#7) ----------
let pronAt = -1;
function renderPron() {
  $('pronlist').innerHTML = pron.length ? pron.map((p, k) => `<li><span class="w">${esc(p.from)}</span><span class="s">said “${esc(p.to)}”</span><button class="x" data-pi="${k}">Edit</button></li>`).join('') : '<li class="empty">No words yet.</li>';
}
// New words change what the voices say: refresh the open reading's spoken text.
function respeak() {
  if (!doc) return;
  SP = S.map(spk);
  if (kok && prefs.voice.startsWith('k:')) kok.setVoice(prefs.voice.slice(2));   // drops audio made from the old text
  if (nat && !playing) nat.load(SP, { start: cur, title: doc.title, id: doc.id, paraEnds: [...paraEnd], alt: [...alt], open: readerOn });
}
function openPron(word, k = pron.findIndex(p => p.from.toLowerCase() === String(word || '').toLowerCase())) {
  pronAt = k;
  $('pfrom').value = k >= 0 ? pron[k].from : word || '';
  $('pto').value = k >= 0 ? pron[k].to : '';
  $('pdel').hidden = k < 0;
  $('pronsheet').hidden = false;
  (word || k >= 0 ? $('pto') : $('pfrom')).focus();
}
const closePron = () => { $('pronsheet').hidden = true; };
$('pronadd').onclick = () => openPron('', -1);
$('pronlist').addEventListener('click', e => { const b = e.target.closest('[data-pi]'); if (b) openPron('', +b.dataset.pi); });
$('pcancel').onclick = closePron;
$('pronsheet').addEventListener('click', e => { if (e.target.id === 'pronsheet') closePron(); });
$('psave').onclick = async () => {
  const from = $('pfrom').value.trim(), to = $('pto').value.trim();
  if (!from || !to) { (from ? $('pto') : $('pfrom')).focus(); return; }
  const list = pron.filter((p, k) => k !== pronAt && p.from.toLowerCase() !== from.toLowerCase());
  list.push({ from, to });
  list.sort((a, b) => a.from.localeCompare(b.from));
  closePron();
  await store.setPron(list);
};
$('pdel').onclick = async () => { const list = pron.filter((_, k) => k !== pronAt); closePron(); await store.setPron(list); };
// Listen: the current voice says it (the natural voice once it's downloaded).
$('pplay').onclick = async () => {
  const text = speakable($('pto').value.trim() || $('pfrom').value.trim());
  if (!text) return;
  if (isKokoro() && kState === 'ready') {
    try {
      const d = await kokoroGenerate(text, prefs.voice.slice(2), 1);
      const ctx = new AudioContext(), buf = ctx.createBuffer(1, d.audio.length, d.sr);
      buf.copyToChannel(d.audio, 0); const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
      src.onended = () => ctx.close();
    } catch {}
  } else if (synth) { const u = new SpeechSynthesisUtterance(text); const v = allVoices.find(x => 'd:' + vkey(x) === prefs.voice); if (v) u.voice = v; synth.cancel(); synth.speak(u); }
};
$('pmskipall').onclick = () => { closeMenu(); excludeIdx(likeSentences(S, pmAt)); };

// The same Markdown as the reading's notes.md in the library folder and the Notebook's export.
const notesMd = () => notesMarkdown(doc.title, notes, S.length);
function download(name, text, type) {
  if (nat) {
    // Web views can't download files; save to Documents and open the share sheet.
    if (typeof text === 'string') return nat.plugin.saveFile({ name, text }).catch(e => setStatus('Could not save: ' + e.message, true));
    return text.arrayBuffer().then(buf => {
      let bin = ''; const u = new Uint8Array(buf);
      for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return nat.plugin.saveFile({ name, base64: btoa(bin) });
    });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const safeName = s => (s.replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'reading');
$('ncopy').onclick = async () => {
  try { await navigator.clipboard.writeText(notesMd()); $('ncopy').textContent = 'Copied'; } catch { $('ncopy').textContent = "Couldn't copy"; }
  setTimeout(() => $('ncopy').textContent = 'Copy as Markdown', 1800);
};
$('ndl').onclick = () => download(safeName(doc.title) + ' - notes.md', notesMd(), 'text/markdown');

// ---------- Notebook (#18): every note, by folder and reading ----------
let nbAll = [], nbEdit = null, nbDel = null;
async function openNotebook() {
  $('home').hidden = true; $('reader').hidden = true; $('player').hidden = true; $('nb').hidden = false;
  readerOn = false; updateMini(); window.scrollTo(0, 0);
  await renderNotebook();
  if (!NATIVE) $('nbq').focus({ preventScroll: true });   // on the phone it would raise the keyboard
}
function closeNotebook() { $('nb').hidden = true; nbEdit = null; showLibrary(true); }
const nbFilter = () => { const v = $('nbf').value; return v === '\u0001' ? null : v; };
let nbGen = 0;
async function renderNotebook() {
  if (nbEdit) return;   // don't redraw under someone typing
  // Renders overlap (a tap, then a save's change event): only the newest one draws.
  const gen = ++nbGen;
  const all = await store.allNotes();
  if (gen !== nbGen || nbEdit) return;
  nbAll = all;
  const keep = $('nbf').value || '\u0001';
  const withNotes = new Set(nbAll.map(n => n.readingId));
  $('nbf').innerHTML = `<option value="\u0001">All folders</option>` + folders.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')
    + (lib.some(r => withNotes.has(r.id) && (!r.folder || !folders.includes(r.folder))) ? '<option value="">Unfiled</option>' : '');
  $('nbf').value = [...$('nbf').options].some(o => o.value === keep) ? keep : '\u0001';
  const q = $('nbq').value;
  const groups = groupNotes(lib, nbAll, folders, { query: q, folder: nbFilter() });
  const total = groups.reduce((a, g) => a + g.readings.reduce((b, r) => b + r.notes.length, 0), 0);
  $('nbcount').textContent = !nbAll.length ? '' : q ? `${total} note${total === 1 ? '' : 's'} match "${q}".` : `${total} note${total === 1 ? '' : 's'}.`;
  $('nbexp').hidden = !total;
  if (!nbAll.length) { $('nblist').innerHTML = `<p class="empty">No notes yet. In a reading, press and hold a sentence${NATIVE ? '' : ' (or right-click it)'} and choose Add a note${NATIVE ? '' : ', or press N'}.</p>`; return; }
  if (!groups.length) { $('nblist').innerHTML = '<p class="empty">No notes match.</p>'; return; }
  $('nblist').innerHTML = groups.map(g => `<section class="nbfold"><h3>${esc(g.label)}<button class="x" data-nbx="f" data-f="${esc(g.folder)}" aria-label="Export ${esc(g.label)} notes as Markdown">Export</button></h3>`
    + g.readings.map(({ reading: r, notes: ns }) => `<div class="nbread"><h4><button class="lnk" data-nbo="${esc(r.id)}">${esc(r.title)}</button><span class="c">${ns.length} note${ns.length === 1 ? '' : 's'}</span><button class="x" data-nbx="r" data-r="${esc(r.id)}" aria-label="Export notes from ${esc(r.title)} as Markdown">Export</button></h4><ul class="nblist">`
      + ns.map(n => `<li data-n="${esc(n.id)}"><button class="q" data-nbj="${esc(r.id)}" data-at="${+n.at}"><b>${notePct(n, r)}%</b>“${esc(n.quote || '')}”</button>`
        + `<div class="tx">${esc(n.text)}</div><div class="nm">${new Date(n.created).toLocaleDateString()}<button class="x" data-nbe="${esc(n.id)}">Edit</button><button class="x${nbDel === n.id ? ' warn' : ''}" data-nbd="${esc(n.id)}">${nbDel === n.id ? 'Sure?' : 'Delete'}</button></div></li>`).join('')
      + '</ul></div>').join('') + '</section>').join('');
}
$('gonb').onclick = openNotebook;
$('nbback').onclick = closeNotebook;
$('nbq').addEventListener('input', () => renderNotebook());
$('nbf').addEventListener('change', () => renderNotebook());
$('nbexp').onclick = () => {
  const f = nbFilter();
  const groups = groupNotes(lib, nbAll, folders, { query: $('nbq').value, folder: f });
  const title = f == null ? 'Cheepify notebook' : `${f || 'Unfiled'} notes`;
  download(`${safeName(title)}.md`, notebookMarkdown(groups, title), 'text/markdown');
};
$('nblist').addEventListener('click', async e => {
  const t = e.target.closest('[data-nbj],[data-nbo],[data-nbx],[data-nbe],[data-nbd],[data-nbs],[data-nbc]');
  if (!t) return;
  const d = t.dataset;
  if (d.nbj) { const at = +d.at; nbEdit = null; await openDoc(d.nbj); jump(at); }
  else if (d.nbo) { nbEdit = null; await openDoc(d.nbo); }
  else if (d.nbx === 'r') {
    const r = lib.find(x => x.id === d.r);
    if (r) download(`${safeName(r.title)} - notes.md`, readingMarkdown(r, nbAll.filter(n => n.readingId === r.id).sort((a, b) => a.at - b.at)), 'text/markdown');
  } else if (d.nbx === 'f') {
    const groups = groupNotes(lib, nbAll, folders, { query: $('nbq').value, folder: d.f });
    download(`${safeName((d.f || 'Unfiled') + ' notes')}.md`, notebookMarkdown(groups, `${d.f || 'Unfiled'} notes`), 'text/markdown');
  } else if (d.nbe) {
    const n = nbAll.find(x => x.id === d.nbe), li = t.closest('li');
    if (!n || !li) return;
    nbEdit = n.id;
    li.querySelector('.tx').outerHTML = `<textarea aria-label="Edit note">${esc(n.text)}</textarea>`;
    li.querySelector('.nm').innerHTML = `<button class="pill sm" data-nbs="${esc(n.id)}">Save</button><button class="x" data-nbc="1">Cancel</button>`;
    const ta = li.querySelector('textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  } else if (d.nbs) {
    const n = nbAll.find(x => x.id === d.nbs), ta = t.closest('li').querySelector('textarea');
    nbEdit = null;
    const text = ta.value.trim();
    if (n && text && text !== n.text) await store.addNote({ ...n, text }); else renderNotebook();
  } else if (d.nbc) { nbEdit = null; renderNotebook(); }
  else if (d.nbd) {
    if (nbDel !== d.nbd) { nbDel = d.nbd; renderNotebook(); return; }
    nbDel = null;
    const n = nbAll.find(x => x.id === d.nbd);
    if (n) await store.deleteNote(n);
  }
});
$('nblist').addEventListener('keydown', e => {
  if (e.target.tagName !== 'TEXTAREA') return;
  if (e.key === 'Escape') { nbEdit = null; renderNotebook(); }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.target.closest('li').querySelector('[data-nbs]').click();
});

// ---------- dialogs: focus moves into an open sheet, stays there, and returns when it closes ----------
{
  const FOCUSABLE = 'button:not([hidden]),[href],input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])';
  const back = new Map();
  const visible = el => !el.hidden && el.offsetParent !== null;
  new MutationObserver(muts => {
    for (const m of muts) {
      const sh = m.target;
      if (!sh.classList || !sh.classList.contains('sheet')) continue;   // only the sheets
      if (!sh.hidden) {
        back.set(sh, document.activeElement);
        requestAnimationFrame(() => { if (!sh.contains(document.activeElement)) { const f = [...sh.querySelectorAll(FOCUSABLE)].find(visible); f && f.focus(); } });
      } else {
        const el = back.get(sh); back.delete(sh);
        if (el && document.contains(el) && visible(el)) el.focus({ preventScroll: true });
      }
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const sh = [...document.querySelectorAll('.sheet')].find(x => !x.hidden);
    if (!sh) return;
    const f = [...sh.querySelectorAll(FOCUSABLE)].filter(visible);
    if (!f.length) return;
    // Move focus ourselves (Safari otherwise skips buttons on Tab and would leave the sheet).
    e.preventDefault();
    const i = f.indexOf(document.activeElement);
    f[(i < 0 ? 0 : i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  });
}

// ---------- inputs ----------
function setFs(d) { prefs.fs = Math.max(15, Math.min(30, prefs.fs + d)); document.documentElement.style.setProperty('--fs', prefs.fs + 'px'); savePrefs(); }
$('smaller').onclick = () => setFs(-2);
$('bigger').onclick = () => setFs(2);
$('back').onclick = () => showLibrary();

// ---------- contents ----------
function openToc() {
  if (!outline.length) return;
  const { current } = outlineAt(outline, cur);
  $('toclist').innerHTML = outline.map((o, k) => `<li><button class="l${o.level}${o === current ? ' cur' : ''}" data-k="${k}"${o === current ? ' aria-current="true"' : ''}><span>${esc(o.title)}</span><span class="p">${pctAt(o.sentence)}%</span></button></li>`).join('');
  $('tocsheet').hidden = false;
  const c = $('toclist').querySelector('.cur'); if (c) c.scrollIntoView({ block: 'center' });
}
$('tocbtn').onclick = openToc;
$('curchap').onclick = openToc;
$('tocclose').onclick = () => { $('tocsheet').hidden = true; };
$('tocsheet').addEventListener('click', e => {
  if (e.target.id === 'tocsheet') { $('tocsheet').hidden = true; return; }
  const b = e.target.closest('[data-k]'); if (!b) return;
  $('tocsheet').hidden = true;
  jump(outline[+b.dataset.k].sentence);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('pmenu').hidden) { closeMenu(); return; }
  if (e.key === 'Escape' && !$('pronsheet').hidden) { closePron(); return; }
  if (e.key === 'Escape' && !$('locksheet').hidden && !lkJob) { $('locksheet').hidden = true; return; }
  if (e.key === 'Escape' && !$('nb').hidden && !/TEXTAREA|INPUT/.test(e.target.tagName)) { closeNotebook(); return; }
  if (e.key === 'Escape' && !$('skipsheet').hidden) { closeSkip(); return; }
  if (e.key === 'Escape' && !$('sleepsheet').hidden) { $('sleepsheet').hidden = true; return; }
  if (e.key === 'Escape' && !$('tocsheet').hidden) { $('tocsheet').hidden = true; return; }
  if (e.key === 'Escape' && !$('sumsheet').hidden) { $('sumsheet').hidden = true; return; }
  if (e.key === 'Escape' && !$('expsheet').hidden && !exporting) { $('expsheet').hidden = true; return; }
  if (!$('sheet').hidden) { if (e.key === 'Escape') closeNote(false); else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) saveNote(); return; }
  if ($('reader').hidden || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openNote(cur, true); }
  else if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); }
  else if (e.key === 'j' || e.key === 'J') { e.preventDefault(); skip15(-1); }
  else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); skip15(1); }
  else if (e.key === 'ArrowRight') jump(cur + 1);
  else if (e.key === 'ArrowLeft') jump(cur - 1);
});
addEventListener('pagehide', flushPos);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushPos(); });

const MAX_MB = 300;
// Import errors in plain words: damaged, locked or scanned files, and files too big to handle.
function importError(f, e) {
  const kind = /\.pdf$/i.test(f.name) ? 'PDF' : /\.epub$/i.test(f.name) ? 'EPUB' : /\.docx$/i.test(f.name) ? 'Word file' : 'file';
  if (e && /is a scan with no text/i.test(e.message || '')) return `"${f.name}" looks like scanned pages with no text in them, so there's nothing to read aloud. Run it through text recognition (OCR) first, for example Adobe Acrobat's Scan & OCR or a free OCR app, then add the result.`;
  if (e && e.name === 'PasswordException') return `"${f.name}" is password-protected. Open it in a PDF app, save a copy without the password, and add that.`;
  if (e && /InvalidPDF|Invalid PDF|zip|central directory|corrupted|end of data/i.test((e.name || '') + ' ' + (e.message || ''))) return `Couldn't open "${f.name}". The ${kind} may be damaged, or it isn't really a ${kind}.`;
  return `Couldn't read "${f.name}": ${(e && e.message) || 'unknown error'}.`;
}
// One file opens when it's ready. Several are filed without opening each in turn, and every
// problem is still on screen at the end.
async function importFiles(files) {
  const several = files.length > 1, wrong = [];
  let added = 0;
  const say = (t, err) => { if (err) wrong.push(t); status(several && t && !err ? `${added + wrong.length + 1} of ${files.length}: ${t}` : t, err); };
  for (const f of files) {
    if (f.size > MAX_MB * 1024 * 1024) { say(`"${f.name}" is ${Math.round(f.size / 1048576)} MB. Cheepify handles files up to ${MAX_MB} MB; try splitting it, or a smaller export.`, true); continue; }
    try {
      const r = await readFile(f, cleanup(), say);
      if (!r.paras.length && /\.pdf$/i.test(f.name)) { say(`"${f.name}" looks like scanned pages with no text in them, so there's nothing to read aloud. Run it through text recognition (OCR) first, for example Adobe Acrobat's Scan & OCR or a free OCR app, then add the result.`, true); continue; }
      if (!r.paras.length) { say(`There's no readable text in "${f.name}".`, true); continue; }
      if (await addReading(bestTitle(r), r.paras, 'file', '', { open: !several, note: r.note, original: library ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null })) added++;
    }
    catch (e) { say(importError(f, e), true); }
  }
  if (several) {
    if (added) { addOpen = null; renderPanels(); }
    status([added && `Added ${added} reading${added === 1 ? '' : 's'}.`, ...wrong].filter(Boolean).join(' '), wrong.length > 0);
  }
}
$('file').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
const dz = $('drop');
// A file dropped anywhere on the library counts, not only on the box.
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
document.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); dz.classList.add('on'); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) dz.classList.remove('on'); });
document.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); dz.classList.remove('on'); importFiles([...e.dataTransfer.files]); });
$('go').onclick = () => {
  const t = $('paste').value.trim();
  if (!t) { setStatus('Paste some text first.', true); return; }
  if (/^https?:\/\/\S+$/i.test(t)) {
    // A web page can't be fetched by a browser tab; the iPhone app can.
    if (!nat) { setStatus('That\'s a link. ' + (IS_EXT ? 'Open the page, then use Add this page.' : 'Copy the article\'s text and paste it here, or add the page with the Chrome extension.'), true); return; }
    importUrl(t, $('ptitle').value.trim()).then(() => { $('paste').value = ''; $('ptitle').value = ''; }).catch(e => setStatus(e.message || 'Could not open that link.', true));
    return;
  }
  setStatus('Preparing…');
  setTimeout(async () => {
    await addReading($('ptitle').value.trim(), finishParas(textToParas(t), cleanup()), 'paste');
    $('paste').value = ''; $('ptitle').value = '';
  }, 20);
};
$('export').onclick = async () => download(`cheepify-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await store.exportAll()), 'application/json');
$('importf').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const n = await store.importAll(JSON.parse(await f.text())); setStatus(`Restored ${n} reading${n === 1 ? '' : 's'}.`); }
  catch (err) { setStatus(err.message || 'Could not restore that backup.', true); }
};

// ---------- extension: read the current page ----------
async function grabPage(selectionOnly) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/.test(tab.url || '')) throw new Error('Open a web page first.');
  const run = async () => {
    if (!selectionOnly) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['vendor/Readability.js'] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [selectionOnly],
      func: sel => {
        if (sel) return { title: document.title, text: String(getSelection()) };
        try {
          const a = new Readability(document.cloneNode(true)).parse();
          if (a && a.content) return { title: a.title || document.title, html: a.content };
        } catch {}
        return { title: document.title, text: document.body.innerText };
      },
    });
    return { ...res.result, url: tab.url };
  };
  try { return await run(); }
  catch {
    const ok = await chrome.permissions.request({ origins: ['<all_urls>'] });
    if (!ok) throw new Error('Cheepify needs permission to read this page.');
    return run();
  }
}
async function addFromPage(selectionOnly) {
  try {
    setStatus(selectionOnly ? 'Grabbing your selection…' : 'Reading this page…');
    const r = await grabPage(selectionOnly);
    const ps = r.html ? htmlParas(r.html) : textToParas(r.text || '');
    if (selectionOnly && !ps.length) throw new Error('Select some text on the page first.');
    await addReading(r.title, finishParas(ps, cleanup()), 'link', r.url);
  } catch (e) { setStatus(e.message, true); }
}
if (IS_EXT) {
  $('addpage').onclick = () => addFromPage(false);
  $('addsel').onclick = () => addFromPage(true);
  // Requests from the right-click menu, handed over by the background script.
  const takePending = async () => {
    const { pending } = await chrome.storage.session.get('pending');
    if (!pending) return;
    await chrome.storage.session.remove('pending');
    const ps = pending.html ? htmlParas(pending.html) : textToParas(pending.text || '');
    await addReading(pending.title, finishParas(ps, cleanup()), 'link', pending.url);
  };
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'session' && c.pending && c.pending.newValue) takePending(); });
  takePending();
}

// ---------- start ----------
for (const [k, v] of Object.entries(DEFAULT_CLEANUP)) { const id = 'o' + k[0].toUpperCase() + k.slice(1); if ($(id)) $(id).checked = v; }
$('oShowskip').checked = prefs.showSkips;
$('oShowskip').onchange = () => { prefs.showSkips = $('oShowskip').checked; savePrefs(); $('art').classList.toggle('noskip', !prefs.showSkips); };
setFs(0); buildVoices(); refresh().then(firstRun); renderPron();
// First visit: a welcome with the sample reading; on iPhone Safari, how to install (once each).
function firstRun() {
  $('welcome').hidden = !!prefs.welcomed || lib.length > 0 || IS_EXT;
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('a2hs').hidden = !(IOS && !NATIVE && !IS_EXT && !standalone && !prefs.a2hs);
  // Chrome, Firefox and Edge on iPhone can add to the Home Screen too (iOS 16.4 and later).
  const ua = navigator.userAgent;
  $('a2hswhere').textContent = /CriOS/.test(ua) ? "at the top right of Chrome's address bar" : /FxiOS/.test(ua) ? "in Firefox's menu" : /EdgiOS/.test(ua) ? "in Edge's menu" : 'in Safari';
}
$('updgo').onclick = () => location.reload();
$('a2hsok').onclick = () => { prefs.a2hs = true; savePrefs(); $('a2hs').hidden = true; };
$('wclose').onclick = () => { prefs.welcomed = true; savePrefs(); $('welcome').hidden = true; };
$('wsample').onclick = () => addReading(SAMPLE_TITLE, finishParas(textToParas(SAMPLE_TEXT), cleanup()), 'sample');
if (!IS_EXT && !NATIVE && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    // Look for a new version whenever the app comes back to the front.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  // The first visit isn't cross-origin isolated until the service worker serves the page (see sw.js).
  // Reload once when it takes over, but only in the first seconds, before you've done anything;
  // otherwise it applies on the next visit.
  const t0 = Date.now();
  let touched = false;
  ['pointerdown', 'keydown', 'change', 'dragenter', 'drop', 'paste'].forEach(t => addEventListener(t, () => { touched = true; }, { once: true, capture: true }));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // A new version took over: reload straight away if nothing has happened yet, otherwise offer it.
    if (globalThis.crossOriginIsolated) {
      if (!touched && Date.now() - t0 < 4000 && !doc) { location.reload(); return; }
      $('upd').hidden = false;
      return;
    }
    if (touched || Date.now() - t0 > 4000 || doc || $('paste').value || sessionStorage.getItem('coiReload')) return;
    sessionStorage.setItem('coiReload', '1');
    location.reload();
  });
}

// ---------- iPhone app: catch up with the native player ----------
async function resync() {
  if (!nat) return;
  const st = await nat.state().catch(() => null);
  if (!st) return;
  if (doc && st.loaded && st.id === doc.id) {
    cur = Math.min(st.index, S.length - 1); playing = !!st.playing; icon(); mark(true); flushPos();
    if (sleep && st.sleepUntil == null && st.sleepStopAt == null) clearSleep();
  } else if (st.loaded && st.id && !doc) {
    // The page reloaded under a running player: iOS closed the web view to free memory (often
    // while locked) and it came back on the library. Reattach to the reading without touching the audio.
    await refresh();
    await openDoc(st.id, null, null, { attach: st, show: st.open !== false });
  } else if (!st.loaded && st.id && !doc && !st.closed) {
    // iOS closed the app: keep the place the native player reached, and bring that reading back
    // (on the reader, or on the library with the mini player, wherever the reader was).
    const r = (await store.listReadings()).find(d => d.id === st.id);
    if (!r) return;
    if ((st.t || 0) > (r.updated || 0) && st.index !== r.pos) await store.patchReading(st.id, { pos: st.index, updated: Date.now() });
    await refresh(); await openDoc(st.id, null, null, { show: !!st.open });
  }
}

// ---------- iPhone app: shared to Cheepify, or "Open in Cheepify" ----------
let importing = false;
async function importInbox() {
  if (!nat || importing) return 0;
  importing = true;
  let n = 0;
  try {
    const { items } = await nat.plugin.takeInbox();
    // Oldest first, so the newest one is what's open at the end.
    for (const it of items || []) {
      try {
        if (it.kind === 'file' && it.path) await importNativeFile(it.path, it.name, it.title);
        else if (it.kind === 'url' && it.url) await importUrl(it.url, it.title);
        else if (it.text) await addReading(it.title || '', finishParas(textToParas(it.text), cleanup()), 'share');
        n++;
      } catch (e) { setStatus(e.message || 'Could not add that.', true); }
    }
  } catch (e) { setStatus('Could not read shared items: ' + (e.message || e), true); }
  importing = false;
  return n;
}
// Some apps share a file under a generic name ("PDF document", "Attachment"); the title that came
// with the share is better then.
const GENERIC_NAME = /^(pdf document|epub publication|office open xml.*|data|attachment|document|shared|untitled|original)( \d+)?$/i;
// A title for a reading whose file name says nothing ("original.pdf" in the library folder):
// the given title, the document's own (PDF metadata, then its first heading), then `hint` (the
// directory it came in), never "original".
function bestTitle(r, given, hint) {
  if (r.title && !GENERIC_NAME.test(r.title)) return r.title;
  if (given && !GENERIC_NAME.test(given)) return given;
  const ok = t => t && t.length >= 3 && t.length <= 140 && !GENERIC_NAME.test(t) && !/^(untitled|microsoft word|title)\b/i.test(t) && !/\.(docx?|pdf|indd|qxd)$/i.test(t);
  if (ok(r.docTitle)) return r.docTitle.trim();
  const h = firstHeading(r.paras || []);
  if (ok(h)) return h;
  return hint && !GENERIC_NAME.test(hint) ? hint : (h || r.title || 'Untitled');
}
function firstHeading(paras) {
  const o = toReading('', paras.slice(0, 400)).outline || [];
  return o.length ? o[0].title.trim() : '';
}
async function importNativeFile(path, name, title) {
  const res = await fetch(Capacitor.convertFileSrc(path));
  if (!res.ok) throw new Error(`Could not open ${name}.`);
  const file = new File([await res.blob()], name || 'document');
  const r = await readFile(file, cleanup(), setStatus);
  await addReading(bestTitle(r, title), r.paras, 'file', '',
    { original: library ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null });
}
async function importUrl(url, title) {
  setStatus('Getting the page…');
  const page = await nat.plugin.fetchPage({ url });
  if (page.path) return importNativeFile(page.path, page.name);
  const r = await readPage(page.html, page.url || url, cleanup(), title);
  await addReading(r.title, r.paras, 'link', page.url || url);
}
// Discover (iPhone): gets the article, with the person's own sign-in for sites they signed in to.
// 'short' means the site sent only the opening paragraphs; those are not added.
async function addArticle(it, page) {
  if (page.path) return importNativeFile(page.path, page.name, it.title);
  const r = await readPage(page.html, page.url || it.url, cleanup(), it.title);
  const words = (r.paras || []).flat().join(' ').split(/\s+/).filter(Boolean).length;
  if (words < (it.pay === 'free' || it.shown ? 80 : 350)) return 'short';
  return addReading(it.title || r.title, r.paras, 'link', it.url || page.url, { open: !it.later });
}
const discover = nat ? await createDiscover({
  plugin: nat.plugin, box: $('discover'), esc, buzz, slide, flip, readings: () => store.listReadings(),
  add: async (it, signedIn) => addArticle(it, await (signedIn ? nat.plugin.loadSignedIn({ url: it.url }) : nat.plugin.fetchPage({ url: it.url }).catch(() => nat.plugin.loadSignedIn({ url: it.url })))),
  addPage: (it, page) => addArticle({ ...it, shown: true }, page),
}).catch(e => { console.error(e); return null; }) : null;
if (nat) {
  setTab('library', true); updateMini();
  // What a tap feels like, most particular first. Firm for play, a click for moving a step or picking
  // one of several, soft for everything else. How something went (done, failed) is felt when it happens.
  const FEEL = [
    ['#pp,#mpp', 'medium'], ['.x.warn,#pdel', 'heavy', 0.8], ['[data-done]', 'success'],
    ['#back15,#fwd15,#mback,#mfwd', 'rigid', 0.6], ['#rdown,#rup,#back,#pndone', ''],
    ['.tabbar button,.caret,.chip,.seg button,.dsec,#prev,#next,#smaller,#bigger,.sheet [data-min],.sheet [data-at],.toc button,summary,article span[data-i]', 'selection'],
    ['.pill', 'light'], ['.sheet button,button,.as-btn,a', 'soft', 0.7],
  ];
  document.addEventListener('pointerdown', e => { if (!prefs.nohaptics && e.target.closest('button,summary,label,select,input[type=range],article span')) nat.plugin.haptic({ style: 'prepare' }).catch(() => {}); }, { capture: true, passive: true });
  document.addEventListener('click', e => { if (Date.now() < noClick || e.target.closest(':disabled')) return; const hit = FEEL.find(([q]) => e.target.closest(q)); if (hit && hit[1]) buzz(hit[1], hit[2]); }, true);
  document.addEventListener('change', e => { if (e.target.matches('input[type=checkbox],input[type=radio],select')) buzz('selection'); }, true);
  startMotion(); popOnChange($('ppath')); popOnChange($('mppath'));
  // Closing by dragging down does what the sheet's own Close or Hide does. A note with words in it,
  // and a question that needs an answer, stay.
  const CLOSE = { sheet: () => !$('ntext').value.trim() && 'ncancel', pronsheet: () => 'pcancel', pmenu: () => 'pmcancel', skipsheet: () => 'skcancel', sleepsheet: () => 'sleepcancel', tocsheet: () => 'tocclose',
    sumsheet: () => ($('sumhide').hidden ? !summing && 'sumcancel' : 'sumhide'), expsheet: () => ($('exhide').hidden ? !exporting && 'excancel' : 'exhide') };
  dragSheets(sh => { const id = CLOSE[sh.id] && CLOSE[sh.id](); if (!id) return false; buzzed = performance.now(); $(id).click(); return true; }, buzz);
}
if (nat) {
  if (discover) discover.wake();
  // Launch: shared items win (the newest opens); otherwise reopen where you were.
  importInbox().then(n => { if (!n) resync(); });
  natp.app.addListener('appStateChange', ({ isActive }) => {
    if (isActive) { importInbox().then(n => { if (!n) resync(); }).then(() => syncLibrary()); if (discover) discover.wake(); }
    else { flushPos(); if (library) library.flush(); }
  });
  nat.plugin.addListener('inbox', () => importInbox());
}

// ---------- library folder (iCloud Drive, Google Drive, Dropbox, or a folder on the computer) ----------
// The folder holds the library as plain files (library.js); IndexedDB is the local copy. Desktop
// Chrome and Edge use the File System Access API; the iPhone app uses a folder picked in Files.
const LIB_OK = NATIVE || webFolderSupported();
const DEVICE = NATIVE ? 'iPhone' : IS_EXT ? 'Chrome extension' : 'Browser';
$('libbox').hidden = !LIB_OK;
function libUi(note, err) {
  $('libnote').textContent = note || (library ? `Using your ${libName} folder.` : 'Your library lives on this device only.');
  $('libnote').className = 'note' + (err ? ' err' : '');
  $('libpick').textContent = library ? 'Choose another folder…' : 'Choose folder…';
  $('libsync').hidden = !library; $('liboff').hidden = !library;
  const lost = !library && prefs.libWas;
  $('libline').hidden = !(library || (NATIVE && (lost || lib.length)));
  $('libline').className = 'note' + (err ? ' err' : '');
  $('libline').innerHTML = library ? esc(note || `Using your ${libName} folder.`)
    : lost ? `Lost the connection to your ${esc(prefs.libWas)} folder, so nothing new arrives from your computer. <button class="linkish" data-connect="1">Reconnect</button>`
    : NATIVE ? 'Add files from your computer too. <button class="linkish" data-connect="1">Connect</button>' : '';
  $('pcbox').hidden = false;
  $('pch').textContent = NATIVE ? 'From your computer' : 'Listen on your phone';
  $('pcwhat').textContent = library
    ? NATIVE ? `On your computer, save or drag files into the ${libName} folder (in iCloud Drive, Google Drive or Dropbox, wherever you put it). They show up here within a minute.`
      : `Anything you add here shows up in Cheepify on your iPhone, if it uses the same ${libName} folder. You can also drop files straight into that folder.`
    : NATIVE ? 'Pick a folder in iCloud Drive, Google Drive or Dropbox. Files you put in it on your computer show up here, and your place and notes stay the same on both.'
      : 'Keep your library in a folder that iCloud Drive, Google Drive or Dropbox syncs, then pick the same folder in the iPhone app.';
  $('pcgo').textContent = lost ? 'Reconnect the folder' : 'Choose a folder';
  $('pcgo').hidden = !!library; $('pcsync').hidden = !library;
}
$('pcgo').onclick = () => $('libpick').click();
$('pcsync').onclick = () => syncLibrary(true);
$('libline').onclick = e => { if (e.target.dataset.connect) $('libpick').click(); };
// Files in the folder that couldn't become readings, with the reason and what to do.
let probHidden = '';
function showProblems(list) {
  const key = JSON.stringify(list);
  $('libprob').hidden = !list.length || key === probHidden;
  $('libprob').innerHTML = `<p><b>${list.length === 1 ? "One file in your folder couldn't be added" : `${list.length} files in your folder couldn't be added`}</b></p><ul>${list.slice(0, 5).map(f => `<li>${esc(f.why)}</li>`).join('')}</ul>${list.length > 5 ? `<p>And ${list.length - 5} more.</p>` : ''}<div class="row"><button class="ghost sm" data-again="1">Try again</button><button class="ghost sm" data-hide="1">Hide</button></div>`;
  $('libprob').onclick = e => {
    if (e.target.dataset.hide) { probHidden = key; $('libprob').hidden = true; }
    else if (e.target.dataset.again) { probHidden = ''; syncLibrary(true); }
  };
}
// A dropped file: read it like an import, without opening it.
async function importDoc(name, bytes, folder, hint, id) {
  const photo = /\.(jpe?g|png|heic|webp)$/i.test(name);
  if (photo && !canRecognize()) throw new Error(`"${name}" is a photo. The iPhone app can read it: open Cheepify on your phone.`);
  if (bytes.length > MAX_MB * 1048576) throw new Error(`"${name}" is ${Math.round(bytes.length / 1048576)} MB. Cheepify handles files up to ${MAX_MB} MB.`);
  libUi(`Adding "${name}"…`);
  let r;
  try {
    r = await readFile(new File([bytes], name), cleanup(), () => {});
    if (!r.paras.length) throw new Error(/\.pdf$/i.test(name) ? 'is a scan with no text' : 'no readable text in it');
  } catch (e) {
    if (/is a scan with no text/i.test(e.message || '') && !canRecognize()) throw new Error(`"${name}" is a scan with no text in it. The iPhone app can read it: open Cheepify on your phone.`);
    throw new Error(importError({ name }, e));
  }
  return addReading(bestTitle(r, '', hint), r.paras, 'file', '', { open: false, folder: folder || '', id });
}
// Pick the library inside what was chosen: the folder itself if it is one already (or is named
// Cheepify), otherwise a Cheepify folder inside it, so choosing "iCloud Drive" doesn't litter it.
async function libBase(fs, name) {
  if (/^cheepify$/i.test(name)) return '';
  return (await fs.list('')).some(e => e.name === 'library.json') ? '' : 'Cheepify';
}
async function connectLibrary(fs, name) {
  library = createLibrary(fs, store.quiet, { device: DEVICE, importDoc });
  libName = name; prefs.libWas = name; savePrefs();
  store.setMirror(library.mirror);
  libUi();
  await syncLibrary(true);
}
function disconnectLibrary() {
  if (library) library.flush();
  library = null; libName = ''; store.setMirror(null); libUi();
}
// While the library is on screen, look for new files now and then, so something saved on the
// computer turns up without a pull. A quick look only; a full sync when there is something.
setInterval(async () => {
  if (!library || libBusy || document.hidden || readerOn || !$('nb').hidden) return;
  try { if (await library.peek()) syncLibrary(false); } catch {}
}, 20000);
async function syncLibrary(force) {
  if (!library || libBusy || (!force && Date.now() - libLast < 5000)) return;
  libBusy = true; libLast = Date.now();
  libUi(`Syncing with ${libName}…`);
  try {
    const r = await library.scan(!!force);
    showProblems(r.failed);
    await refresh();
    if (doc && !lib.some(d => d.id === doc.id)) closeDoc();
    const bits = [(r.added + r.imported) && `${r.added + r.imported} added`, r.removed && `${r.removed} removed`, r.written && `${r.written} saved to the folder`].filter(Boolean);
    libUi(`Synced with your ${libName} folder at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.${bits.length ? ' ' + bits.join(', ') + '.' : ''}`);
    setTimeout(() => upgradeReadings().catch(e => console.warn('upgrade', e)), 1500);
  } catch (e) {
    console.error(e);
    libUi(`Couldn't sync with ${libName}: ${e.message || e}`, true);
  }
  libBusy = false;
}
async function startLibrary() {
  if (!LIB_OK) return;
  libUi();
  try {
    if (NATIVE) {
      const r = await nat.plugin.libInfo();
      if (r.name) { const raw = nativeFs(nat.plugin); await connectLibrary(nativeFs(nat.plugin, await libBase(raw, r.name)), r.name); }
      return;
    }
    const saved = await store.getKV('libHandle', null);
    if (!saved) return;
    const perm = await saved.handle.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') await connectLibrary(webFs(saved.handle, saved.base), saved.handle.name);
    else { $('libgrant').hidden = false; libUi(`Tap Reconnect to keep using ${saved.handle.name}.`); }
  } catch (e) { libUi(`Couldn't open the library folder: ${e.message || e}`, true); }
}
$('libpick').onclick = async () => {
  try {
    if (NATIVE) {
      const r = await nat.plugin.libChoose();
      if (r.cancelled) return;
      if (library) await library.flush();
      const raw = nativeFs(nat.plugin);
      await connectLibrary(nativeFs(nat.plugin, await libBase(raw, r.name)), r.name);
    } else {
      const handle = await showDirectoryPicker({ id: 'cheepify-library', mode: 'readwrite' });
      if (library) await library.flush();
      const base = await libBase(webFs(handle), handle.name);
      await store.setKV('libHandle', { handle, base });
      $('libgrant').hidden = true;
      await connectLibrary(webFs(handle, base), handle.name);
    }
  } catch (e) { if (e.name !== 'AbortError') libUi(`Couldn't use that folder: ${e.message || e}`, true); }
};
$('libgrant').onclick = async () => {
  const saved = await store.getKV('libHandle', null);
  if (!saved) return;
  if (await saved.handle.requestPermission({ mode: 'readwrite' }) !== 'granted') return;
  $('libgrant').hidden = true;
  await connectLibrary(webFs(saved.handle, saved.base), saved.handle.name);
};
$('libsync').onclick = () => syncLibrary(true);
$('liboff').onclick = async () => {
  disconnectLibrary(); prefs.libWas = ''; savePrefs(); showProblems([]);
  if (NATIVE) await nat.plugin.libForget(); else await store.setKV('libHandle', null);
  libUi('Your library lives on this device only. Your readings stay here, and the folder keeps its copy.');
};
if (!NATIVE) document.addEventListener('visibilitychange', () => { if (!document.hidden) syncLibrary(); else if (library) library.flush(); });
startLibrary();

// Pull down on the library to sync: shared items (iPhone) and the library folder.
// The pill follows the finger with resistance (half the distance, easing off), needs a deliberate
// pull to arm, and springs back when let go.
{
  const H = $('home'), P = $('ptr');
  const ARM = 110;   // finger travel, in px, that arms a sync
  let y0 = null, dy = 0, busy = false, armed = false;
  const atTop = () => (document.scrollingElement || document.documentElement).scrollTop <= 0;
  const place = (d, track) => {
    const pull = 60 * (1 - Math.exp(-d / 120));          // 0 to about 60px, slowing as it goes
    P.style.transition = track ? 'none' : '';
    P.style.transform = `translate(-50%, ${pull - 50}px)`;
    P.style.opacity = String(Math.min(1, d / 50));
  };
  const hide = () => { P.style.transition = ''; P.style.transform = 'translate(-50%, -50px)'; P.style.opacity = '0'; };
  H.addEventListener('touchstart', e => { y0 = !busy && !dragging && !readerOn && e.touches.length === 1 && atTop() ? e.touches[0].clientY : null; dy = 0; armed = false; }, { passive: true });
  H.addEventListener('touchmove', e => {
    if (y0 == null) return;
    if (dragging) { y0 = null; hide(); return; }
    dy = e.touches[0].clientY - y0;
    if (dy < 0 || !atTop()) { y0 = null; dy = 0; hide(); return; }   // scrolling, not pulling
    if (dy <= 8) { hide(); return; }
    const now = dy > ARM;
    if (now !== armed) buzz('light');
    armed = now;
    P.textContent = armed ? 'Release to sync' : 'Pull to sync';
    place(dy, true);
  }, { passive: true });
  H.addEventListener('touchend', async () => {
    if (y0 == null) return;
    y0 = null;
    if (!armed) { hide(); return; }
    busy = true; P.textContent = 'Syncing…'; place(ARM * 2, false);
    try {
      if (nat) { const n = await importInbox(); if (!n) await resync(); }
      if (library) await syncLibrary(true); else await refresh();
    } finally {
      P.textContent = library ? 'Synced' : 'Up to date'; buzz('success');
      setTimeout(() => { hide(); busy = false; }, 800);
    }
  });
}

// ---------- reader: swipe from the left edge to go back ----------
{
  let sw = null;
  const R = $('reader');
  R.addEventListener('touchstart', e => {
    const t = e.touches[0];
    sw = t.clientX < 24 && e.touches.length === 1 ? { x: t.clientX, y: t.clientY, dx: 0 } : null;
  }, { passive: true });
  R.addEventListener('touchmove', e => {
    if (!sw) return;
    const t = e.touches[0];
    sw.dx = t.clientX - sw.x;
    if (Math.abs(t.clientY - sw.y) > 60) { sw = null; R.style.transform = ''; return; }
    if ((sw.dx > 80) !== !!sw.past) { sw.past = sw.dx > 80; buzz(sw.past ? 'light' : 'soft', 0.8); }
    if (sw.dx > 0) { R.style.transition = 'none'; R.style.transform = `translateX(${Math.min(sw.dx, innerWidth) * (nat ? 0.9 : 0.6)}px)`; }
  }, { passive: true });
  R.addEventListener('touchend', () => {
    if (!sw) return;
    const go = sw.dx > 80;
    sw = null; R.style.transition = '';
    if (go) { buzzed = performance.now(); $('back').click(); if (!NATIVE) R.style.transform = ''; } else R.style.transform = '';
  });
}
