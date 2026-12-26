// The library folder: Cheepify's readings as plain files in a folder the user picks (iCloud Drive,
// Google Drive, Dropbox, or any folder on the computer), so the same library shows up on the phone
// and the computer. The folder is the source of truth; IndexedDB stays as the fast local copy.
// Layout and sync rules: docs/storage-plan.md. Pure logic, run in Node by tests/library.test.mjs.
//
// `fs` is a small adapter (library-fs.js) with paths relative to the library root, '/' separated:
//   list(dir) -> [{ name, dir }]   ([] when missing)
//   read(path) -> string | null    writeText(path, s)    (parent folders are created)
//   readBytes(path) -> Uint8Array | null    writeBytes(path, bytes)    remove(path) (recursive)

export const FORMAT = 2;  // 1: everything under Readings/. 2: one folder per Cheepify folder.
export const DOC_EXT = /\.(pdf|epub|docx|html?|txt|md)$/i;
// A reading's kept original can also be a photo or screenshot (read with text recognition).
const ORIG_EXT = /\.(pdf|epub|docx|html?|txt|md|jpe?g|png|heic|webp)$/i;

// What a directory's listing says it is: 'reading' (has reading.json), { original } (a reading's
// directory without reading.json: still syncing, or made by hand; `original` names its original
// file when that is all there is), or null (a Cheepify folder).
export function readingDir(sub) {
  const names = sub.filter(x => !x.dir).map(x => x.name);
  if (names.includes('reading.json')) return 'reading';
  const orig = names.find(n => /^original\./i.test(n) && ORIG_EXT.test(n));
  const parts = ['state.json', 'notes.md', 'notes.json'].some(n => names.includes(n));
  if (!orig && !parts) return null;
  return { original: orig && !parts && !sub.some(x => x.dir) ? orig : '' };
}
const DROP_EXT = /\.(pdf|epub|docx|html?|txt|md|jpe?g|png|heic|webp)$/i;
const isDrop = name => DROP_EXT.test(name) && !/^readme\.txt$/i.test(name) && !name.startsWith('~$');
// The same file gets the same id on every device, so two that import it at once make one reading.
export function contentId(bytes) {
  let a = 0xdeadbeef ^ bytes.length, b = 0x41c6ce57 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) { a = Math.imul(a ^ bytes[i], 2654435761); b = Math.imul(b ^ bytes[i], 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 'f' + (a >>> 0).toString(36).padStart(7, '0') + (b >>> 0).toString(36).padStart(7, '0');
}
const TOMB_DAYS = 30;

// A Finder-friendly name for a reading's or a folder's directory.
export function dirName(name) {
  const s = String(name || '').replace(/[\/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = s.length > 80 ? s.slice(0, 80).replace(/\s+\S*$/, '') : s; // at a word break
  return cut.replace(/[. ]+$/, '') || 'Untitled';
}

export function slug(title, id) {
  const s = String(title || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return (s ? s + '-' : '') + id;
}

// What reading.json holds: written at import, rewritten only when the text changes.
const TEXT_KEYS = ['id', 'title', 'source', 'url', 'created', 'n', 'words', 'chapters', 'outline', 'alt', 'imp'];
export function readingDoc(meta, paras, skips) {
  const out = { format: FORMAT };
  for (const k of TEXT_KEYS) if (meta[k] !== undefined) out[k] = meta[k];
  out.paras = paras; out.skips = skips || [];
  return out;
}
// What state.json holds: small and written often. `st` orders changes across devices.
export function stateDoc(meta, device) {
  return { pos: meta.pos || 0, folder: meta.folder || '', title: meta.title, done: !!meta.done, doneAt: meta.doneAt || 0, updated: meta.updated || 0, st: meta.st || 0, device: device || '' };
}

const noteRow = n => ({ id: n.id, at: n.at, quote: n.quote, text: n.text, created: n.created, t: n.t || n.created });
export function notesDoc(notes, deleted = {}) {
  return { notes: notes.map(noteRow).sort((a, b) => a.at - b.at || a.created - b.created), deleted };
}

// Union by id (the newer edit wins), minus notes deleted on any device. Tombstones expire after 30 days.
export function mergeNotes(a, b, now = Date.now()) {
  const deleted = {};
  for (const d of [a.deleted || {}, b.deleted || {}]) for (const [id, t] of Object.entries(d)) {
    if (now - t < TOMB_DAYS * 864e5) deleted[id] = Math.max(deleted[id] || 0, t);
  }
  const byId = new Map();
  for (const n of [...(a.notes || []), ...(b.notes || [])]) {
    if (deleted[n.id]) continue;
    const cur = byId.get(n.id);
    if (!cur || (n.t || n.created || 0) > (cur.t || cur.created || 0)) byId.set(n.id, noteRow(n));
  }
  return notesDoc([...byId.values()], deleted);
}
const sameNotes = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// notes.md: the same notes, readable in Finder, Drive or any text editor.
export function notesMarkdown(title, notes, n) {
  const lines = [`# Notes: ${title}`, ''];
  if (!notes.length) lines.push('No notes yet.', '');
  for (const x of notes) {
    const pct = n ? Math.round((x.at / Math.max(1, n - 1)) * 100) : 0;
    lines.push(`## ${pct}%`, '');
    if (x.quote) lines.push(`> ${String(x.quote).replace(/\n/g, ' ')}`, '');
    if (x.text) lines.push(x.text, '');
    lines.push(`_${new Date(x.created).toISOString().slice(0, 10)}_`, '');
  }
  return lines.join('\n');
}

const README = `This is a Cheepify library.

Each folder here is a Cheepify folder (Strategy, Operations...), and each folder inside it is one
reading: its text, your place in it, your notes (notes.md) and the original file. Readings that
aren't in a folder sit at the top level.

Drop a PDF, EPUB, Word, HTML or text file into a folder and Cheepify adds it to that folder. Open
Cheepify on your phone and it appears within a minute, or pull down to sync. If a file can't be read,
it stays where you put it and Cheepify says why. Make a new folder here and it shows up in the app.
Move or delete readings in the app; moving reading folders between folders here works too.
`;

const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const json = o => JSON.stringify(o);
const parentOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = p => p.slice(p.lastIndexOf('/') + 1);
const join = (a, b) => (a ? a + '/' + b : b);

// The sync engine. `store` is the quiet half of store.js (writes that don't echo back here),
// `importDoc(name, bytes, folder)` turns a dropped file into a new reading and returns its id.
//
// Layout (format 2): a reading lives at `<folder dir>/<reading dir>` or, with no folder, at
// `<reading dir>`; a reading dir is one holding reading.json. A top-level dir without one is a
// folder, and where a reading sits is the truth about its folder.
export function createLibrary(fs, store, { device = '', importDoc, now = () => Date.now() } = {}) {
  let info = null;          // library.json
  let chain = Promise.resolve();
  const pending = new Map(); // id -> timer, for state writes
  // Whether a reading's directory is still there. Writing into one that moved would leave a stray behind.
  const alive = async dir => (await fs.list(dir)).some(e => e.name === 'reading.json');
  const run = f => (chain = chain.then(f, f));

  async function libInfo() {
    if (info) return info;
    info = parse(await fs.read('library.json'));
    if (!info || !info.id) {
      info = { format: FORMAT, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), folders: await store.getFolders(), foldersT: now() };
      await fs.writeText('library.json', json(info));
      await fs.writeText('README.txt', README);
    }
    return info;
  }

  // Copy a whole directory, then remove the old one (or use the adapter's own move).
  async function move(from, to) {
    if (from === to) return;
    if (fs.move) return fs.move(from, to);
    const copy = async (a, b) => {
      for (const e of await fs.list(a)) {
        if (e.dir) await copy(join(a, e.name), join(b, e.name));
        else await fs.writeBytes(join(b, e.name), await fs.readBytes(join(a, e.name)));
      }
    };
    await copy(from, to);
    await fs.remove(from);
  }

  // A free name for a reading dir in `parent` (the title, or the title plus the id if taken).
  async function freePath(parent, name, id) {
    const taken = new Set((await fs.list(parent)).map(e => e.name));
    return join(parent, taken.has(name) ? `${name} (${id})` : name);
  }

  async function writeReading(meta) {
    const lib = await libInfo();
    const dir = meta.lib === lib.id && meta.dir ? meta.dir : await freePath(meta.folder ? dirName(meta.folder) : '', dirName(meta.title), meta.id);
    const m = { ...meta, dir, lib: lib.id };
    const { paras, skips } = await store.getTextRow(meta.id);
    await fs.writeText(`${dir}/reading.json`, json(readingDoc(m, paras, skips)));
    await fs.writeText(`${dir}/state.json`, json(stateDoc(m, device)));
    const notes = notesDoc(await store.notesFor(meta.id));
    await fs.writeText(`${dir}/notes.json`, json(notes));
    await fs.writeText(`${dir}/notes.md`, notesMarkdown(m.title, notes.notes, m.n));
    if (meta.dir !== dir || meta.lib !== lib.id) await store.patchReading(meta.id, { dir, lib: lib.id });
    return m;
  }

  async function linked(id) {
    const lib = await libInfo();
    const m = (await store.listReadings()).find(d => d.id === id);
    return m && m.lib === lib.id && m.dir ? m : null;
  }

  // Moved to another folder in the app: move its directory to match.
  async function place(m) {
    const want = m.folder ? dirName(m.folder) : '';
    if (parentOf(m.dir) === want) return m;
    const to = await freePath(want, baseOf(m.dir), m.id);
    await move(m.dir, to);
    await store.patchReading(m.id, { dir: to });
    return { ...m, dir: to };
  }

  // Merge this reading's notes with the folder's copy and write back whatever changed on either side.
  async function syncNotes(m, extraDeleted) {
    const path = `${m.dir}/notes.json`;
    const remote = parse(await fs.read(path)) || { notes: [], deleted: {} };
    const local = await store.notesFor(m.id);
    const merged = mergeNotes({ notes: local, deleted: extraDeleted || {} }, remote, now());
    const ids = new Set(merged.notes.map(n => n.id));
    const localIds = new Set(local.map(n => n.id));
    let changedLocal = false;
    for (const n of local) if (!ids.has(n.id)) { await store.deleteNote(n); changedLocal = true; }
    for (const n of merged.notes) {
      const l = local.find(x => x.id === n.id);
      if (!localIds.has(n.id) || (n.t || 0) > (l.t || l.created || 0)) { await store.addNote({ ...n, readingId: m.id }); changedLocal = true; }
    }
    if (!sameNotes(merged, notesDoc(remote.notes || [], remote.deleted || {}))) {
      await fs.writeText(path, json(merged));
      await fs.writeText(`${m.dir}/notes.md`, notesMarkdown(m.title, merged.notes, m.n));
    }
    return changedLocal;
  }

  // Position and title follow the newer `st`. The folder comes from where the reading sits.
  async function syncState(m) {
    const path = `${m.dir}/state.json`;
    const remote = parse(await fs.read(path));
    if (remote && (remote.st || 0) > (m.st || 0)) {
      const f = {};
      for (const k of ['pos', 'title', 'done', 'doneAt', 'updated', 'st']) if (remote[k] !== undefined && remote[k] !== m[k]) f[k] = remote[k];
      if (Object.keys(f).length) { await store.patchReading(m.id, f); return true; }
      return false;
    }
    if (!remote || (m.st || 0) > (remote.st || 0)) await fs.writeText(path, json(stateDoc(m, device)));
    return false;
  }

  // Readings added on another device: read their whole folder once.
  async function adopt(dir, folder) {
    const rj = parse(await fs.read(`${dir}/reading.json`));
    if (!rj || !rj.id || !Array.isArray(rj.paras)) return null;
    const st = parse(await fs.read(`${dir}/state.json`)) || {};
    const lib = await libInfo();
    const meta = { id: rj.id, title: st.title || rj.title, folder, n: rj.n, words: rj.words, chapters: rj.chapters, outline: rj.outline, ...(rj.alt ? { alt: rj.alt } : {}),
      pos: st.pos || 0, done: !!st.done, doneAt: st.doneAt || 0, notes: 0, updated: st.updated || rj.created || now(), st: st.st || 0, source: rj.source || '', url: rj.url || '', created: rj.created, imp: rj.imp || 0, dir, lib: lib.id };
    await store.addReading(meta, rj.paras, rj.skips || []);
    const nj = parse(await fs.read(`${dir}/notes.json`));
    for (const n of (nj && nj.notes) || []) await store.addNote({ ...n, readingId: meta.id });
    return meta;
  }

  // fromApp: the app just changed its folders list, so don't add back a folder it removed.
  async function syncFolders(onDisk = [], fromApp = false, strays = []) {
    const lib = await libInfo();
    let local = await store.getFolders(), localT = await store.getKV('foldersT', 0);
    const fresh = parse(await fs.read('library.json')) || lib;
    info = { ...lib, ...fresh };
    let changed = false;
    if ((fresh.foldersT || 0) > localT && json(fresh.folders || []) !== json(local)) {
      local = fresh.folders || []; localT = fresh.foldersT;
      await store.setFolders(local, localT); changed = true;
    }
    // A reading's leftover directory is not a folder, unless readings are filed under its name.
    const wrong = new Set(strays.map(s => s.path));
    if (!fromApp && local.some(f => wrong.has(dirName(f)))) {
      const used = new Set((await store.listReadings()).map(m => m.folder));
      const kept = local.filter(f => used.has(f) || !wrong.has(dirName(f)));
      if (kept.length < local.length) { local = kept; localT = now(); await store.setFolders(local, localT); changed = true; }
    }
    // A folder made in Finder (or by another device's reading) joins the list.
    const known = new Set(local.map(dirName));
    const extra = fromApp ? [] : onDisk.filter(d => !known.has(d));
    if (extra.length) { local = [...local, ...extra]; localT = now(); await store.setFolders(local, localT); changed = true; }
    if (localT > (fresh.foldersT || 0)) {
      info = { ...info, folders: local, foldersT: localT };
      await fs.writeText('library.json', json(info));
    }
    // The pronunciation list (#7) is per library: the newer change wins, like the folders list.
    if (store.setPron) {
      const lp = await store.getKV('pron', []), lpT = await store.getKV('pronT', 0);
      if ((fresh.pronT || 0) > lpT) { await store.setPron(fresh.pron || [], fresh.pronT); changed = true; }
      else if (lpT > (fresh.pronT || 0)) { info = { ...info, pron: lp, pronT: lpT }; await fs.writeText('library.json', json(info)); }
    }
    // A folder removed in the app: remove its directory if nothing is left in it.
    const keep = new Set(local.map(dirName));
    for (const d of onDisk) if (!keep.has(d)) {
      const left = (await fs.list(d)).filter(e => !e.name.startsWith('.'));
      if (!left.length) await fs.remove(d);
    }
    return changed;
  }

  // Format 1 kept every reading in Readings/<slug>: move each into its folder.
  async function migrate() {
    const lib = await libInfo();
    if ((lib.format || 1) >= 2) return;
    for (const e of await fs.list('Readings')) {
      if (!e.dir) continue;
      const from = `Readings/${e.name}`;
      const st = parse(await fs.read(`${from}/state.json`)) || {};
      const rj = st.title ? null : parse(await fs.read(`${from}/reading.json`));
      const id = e.name.slice(e.name.lastIndexOf('-') + 1);
      await move(from, await freePath(st.folder ? dirName(st.folder) : '', dirName(st.title || (rj && rj.title) || e.name), id));
    }
    if (!(await fs.list('Readings')).length) await fs.remove('Readings');
    info = { ...lib, format: FORMAT };
    await fs.writeText('library.json', json(info));
    await fs.writeText('README.txt', README);
  }

  // Everything in the library folder: readings (with their folder), folder dirs, dropped files.
  async function survey() {
    const found = [], folders = [], drops = [], strays = [];
    for (const e of await fs.list('')) {
      if (e.name.startsWith('.')) continue;
      if (!e.dir) { if (isDrop(e.name)) drops.push({ path: e.name, folder: '' }); continue; }
      const sub = await fs.list(e.name);
      // A reading's directory, even one whose reading.json hasn't arrived yet: never a folder.
      const kind = readingDir(sub);
      if (kind === 'reading') { found.push({ path: e.name, folder: '' }); continue; }
      if (kind) { if (kind.original) drops.push({ path: `${e.name}/${kind.original}`, folder: '', hint: e.name, dir: e.name }); else strays.push({ path: e.name }); continue; }
      folders.push(e.name);
      for (const x of sub) {
        if (x.name.startsWith('.')) continue;
        if (x.dir) found.push({ path: `${e.name}/${x.name}`, folder: e.name });
        else if (isDrop(x.name)) drops.push({ path: `${e.name}/${x.name}`, folder: e.name });
      }
    }
    return { found, folders, drops, strays };
  }

  // Files in a subfolder of a Cheepify folder (Strategy/Week 1/case.pdf) go to that folder.
  async function nested(dir, folder, drops, depth = 0) {
    for (const e of await fs.list(dir)) {
      if (e.name.startsWith('.')) continue;
      if (!e.dir) { if (isDrop(e.name)) drops.push({ path: `${dir}/${e.name}`, folder, sub: dir }); }
      else if (depth < 3) {
        const kind = readingDir(await fs.list(`${dir}/${e.name}`));
        if (!kind) await nested(`${dir}/${e.name}`, folder, drops, depth + 1);
      }
    }
  }

  // A quick look for new files or readings, for checking often while the app is open.
  async function peek() {
    const { found, drops } = await survey(), lib = await libInfo();
    const failed = await store.getKV('dropFails', {});
    if (drops.some(d => !failed[d.path])) return true;
    const known = new Set((await store.listReadings()).filter(m => m.lib === lib.id).map(m => m.dir));
    for (const f of found) {
      if (known.has(f.path)) continue;
      if (await alive(f.path)) return true;
      const more = [];
      if (!readingDir(await fs.list(f.path))) await nested(f.path, f.folder, more);
      if (more.some(d => !failed[d.path])) return true;
    }
    return false;
  }

  // retry: also try files that couldn't be read before.
  async function scan(retry = true) {
    const out = { added: 0, removed: 0, updated: 0, imported: 0, written: 0, duplicates: 0, failed: [], unread: 0 };
    const lib = await libInfo();
    await migrate();
    // Finish moves the app asked for first, so a rename isn't undone by where things still sit.
    for (const id of [...pending.keys()]) { clearTimeout(pending.get(id)); await writeStateNow(id); }
    const { found, folders, drops, strays } = await survey();
    if (await syncFolders(folders, false, strays)) out.updated++;
    // App folder names by their directory name.
    const folderName = new Map((await store.getFolders()).map(f => [dirName(f), f]));
    const nameOf = d => (d ? folderName.get(d) || d : '');

    let local = await store.listReadings();
    const byDir = new Map(local.filter(m => m.lib === lib.id && m.dir).map(m => [m.dir, m]));
    const seen = new Set();
    // One reading that can't be read right now (still downloading, damaged) never stops the rest.
    for (const f of found) try {
      let m = byDir.get(f.path), was = f.path;
      if (!m) {
        const rj = parse(await fs.read(`${f.path}/reading.json`));
        if (!rj || !rj.id) {
          // Only the original file (a reading folder made by hand): import it, titled from the
          // document or this directory. Anything else is still downloading, or not a reading.
          const kind = readingDir(await fs.list(f.path));
          if (!kind) { await nested(f.path, f.folder, drops); continue; }
          if (!kind.original) strays.push({ path: f.path });
          if (kind.original) drops.push({ path: `${f.path}/${kind.original}`, folder: f.folder, hint: baseOf(f.path), dir: f.path });
          continue;
        }
        const known = local.find(d => d.id === rj.id);
        // The same reading twice (two devices imported it at once): keep the one already in use.
        if (seen.has(rj.id) || (known && known.lib === lib.id && known.dir && known.dir !== f.path && found.some(x => x.path === known.dir) && await alive(known.dir))) {
          if (/^f[0-9a-z]{14}$/.test(rj.id)) { await fs.remove(f.path); out.duplicates++; }
          continue;
        }
        if (!known) { if (await adopt(f.path, nameOf(f.folder))) { out.added++; seen.add(rj.id); } continue; }
        // Moved (in Finder or by another device), or not linked to this library yet.
        if (known.lib === lib.id && known.dir) was = known.dir;
        await store.patchReading(known.id, { dir: f.path, lib: lib.id });
        m = { ...known, dir: f.path, lib: lib.id };
      }
      seen.add(m.id);
      if (m.folder !== nameOf(f.folder)) {
        // Moved here on another device or in Finder, unless this device moved it since (its folder
        // in the app already differed from where the app last knew it to be).
        const st = parse(await fs.read(`${m.dir}/state.json`)) || {};
        const mine = parentOf(was) !== (m.folder ? dirName(m.folder) : '');
        if (mine && (m.st || 0) > (st.st || 0)) m = await place(m);
        else { await store.patchReading(m.id, { folder: nameOf(f.folder) }); m = { ...m, folder: nameOf(f.folder) }; out.updated++; }
      }
      if (await syncState(m)) out.updated++;
      if (await syncNotes(m)) out.updated++;
    } catch (e) { out.unread++; const m = byDir.get(f.path); if (m) seen.add(m.id); console.warn('library', f.path, e); }

    // Linked readings whose folder is gone were deleted on another device. A library with no
    // readings at all while some are linked means the folder is unavailable, not emptied: skip.
    local = await store.listReadings();
    const linkedHere = local.filter(m => m.lib === lib.id && m.dir);
    const gone = linkedHere.filter(m => !seen.has(m.id));
    if (!out.unread && (found.length || !linkedHere.length)) for (const m of gone) { await store.removeReading(m.id); out.removed++; }

    // Readings only on this device (added before the library was chosen, or while it was offline).
    for (const m of await store.listReadings()) {
      if (m.lib === lib.id && m.dir) continue;
      await writeReading(m); out.written++;
    }

    // Files dropped into the library or one of its folders become readings in that folder.
    // One that can't be read stays where it is, is reported, and is tried again on a sync asked for.
    const before = await store.getKV('dropFails', {}), fails = {};
    for (const d of drops) {
      if (!importDoc) break;
      if (!retry && before[d.path]) { fails[d.path] = before[d.path]; continue; }
      const name = baseOf(d.path);
      let id;
      try {
        const bytes = await fs.readBytes(d.path);
        if (!bytes) continue;
        id = contentId(bytes);
        const have = await linked(id);
        if (have && await alive(have.dir)) {
          // Already in the library with this very file kept beside it: the copy goes.
          const kept = await readOriginal(id);
          if (kept && kept.bytes.length === bytes.length) { await clear(d); out.duplicates++; continue; }
        }
        if ((await store.listReadings()).some(x => x.id === id)) id = '';   // same file, but its original is missing: keep both
        id = await importDoc(name, bytes, nameOf(d.folder), d.hint || '', id);
        if (!id) throw new Error('No readable text found in it.');
        await adoptDrop(d, id, name, bytes);
        out.imported++;
      } catch (e) { fails[d.path] = String((e && e.message) || e).slice(0, 200); }
    }
    if (json(fails) !== json(before)) await store.setKV('dropFails', fails);
    out.failed = Object.entries(fails).map(([path, why]) => ({ path, name: baseOf(path), why }));

    // A reading's leftover directory (its place saved after it moved) goes once the reading is safe elsewhere.
    local = await store.listReadings();
    for (const s of strays) {
      const id = (/\((\w+)\)$/.exec(s.path) || [])[1], m = id && local.find(x => x.id === id);
      if (m && m.lib === lib.id && m.dir && m.dir !== s.path && await alive(m.dir)) await fs.remove(s.path);
    }
    return out;
  }

  // Take a dropped file out of the folder, and its subfolder if that leaves it empty.
  async function clear(d) {
    await fs.remove(d.dir || d.path);
    for (let p = d.sub; p && p.includes('/'); p = parentOf(p)) {
      if ((await fs.list(p)).length) break;
      await fs.remove(p);
    }
  }
  // The new reading's directory is written, original included, before the dropped file goes.
  async function adoptDrop(d, id, name, bytes) {
    // A hand-made reading directory goes first, so the new one can take its name.
    if (d.dir) await fs.remove(d.dir);
    const m = await linked(id) || await writeReading((await store.listReadings()).find(x => x.id === id));
    await fs.writeBytes(`${m.dir}/original.${name.split('.').pop().toLowerCase()}`, bytes);
    if (!d.dir) await clear(d);
  }

  async function writeStateNow(id) {
    pending.delete(id);
    let m = await linked(id);
    if (!m || !(await alive(m.dir))) return;   // moved or not downloaded: the next sync sorts it out
    m = await place(m);
    await fs.writeText(`${m.dir}/state.json`, json(stateDoc(m, device)));
  }

  // Hooks store.js calls after each local change.
  const mirror = {
    reading: id => run(async () => { const m = (await store.listReadings()).find(d => d.id === id); if (m) await writeReading(m); }),
    state: (id, soon) => {
      clearTimeout(pending.get(id));
      if (soon) return run(() => writeStateNow(id));
      pending.set(id, setTimeout(() => run(() => writeStateNow(id)), 1500));
    },
    notes: (readingId, deletedId) => run(async () => {
      const m = await linked(readingId);
      if (m && await alive(m.dir)) await syncNotes(m, deletedId ? { [deletedId]: now() } : null);
    }),
    remove: meta => run(async () => { const lib = await libInfo(); if (meta && meta.lib === lib.id && meta.dir) await fs.remove(meta.dir); }),
    folders: () => run(async () => {
      // Moves out of a removed or renamed folder first, so its directory is empty by then.
      for (const id of [...pending.keys()]) { clearTimeout(pending.get(id)); await writeStateNow(id); }
      await syncFolders((await survey()).folders, true);
    }),
    original: (id, name, bytes) => run(async () => { const m = await linked(id); if (m) await fs.writeBytes(`${m.dir}/original.${name.split('.').pop().toLowerCase()}`, bytes); }),
  };

  // The original file kept with a reading ({ name, bytes }), or null.
  async function readOriginal(id) {
    const m = await linked(id);
    if (!m) return null;
    const name = (await fs.list(m.dir)).map(e => e.name).find(n => !n.dir && /^original\./i.test(n) && ORIG_EXT.test(n));
    const bytes = name && await fs.readBytes(`${m.dir}/${name}`);
    return bytes ? { name, bytes } : null;
  }

  return {
    scan: retry => run(() => scan(retry)),
    peek: () => run(peek),
    readOriginal: id => run(() => readOriginal(id)),
    mirror,
    flush: () => { for (const id of [...pending.keys()]) mirror.state(id, true); return chain; },
    info: libInfo,
  };
}
