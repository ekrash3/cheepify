// The library folder: Cheepify's readings as plain files in a folder the user picks (iCloud Drive,
// Google Drive, Dropbox, or any folder on the computer), so the same library shows up on the phone
// and the computer. The folder is the source of truth; IndexedDB stays as the fast local copy.
// Layout and sync rules: docs/storage-plan.md. Pure logic, run in Node by tests/library.test.mjs.
//
// `fs` is a small adapter (library-fs.js) with paths relative to the library root, '/' separated:
//   list(dir) -> [{ name, dir }]   ([] when missing)
//   read(path) -> string | null    writeText(path, s)    (parent folders are created)
//   readBytes(path) -> Uint8Array | null    writeBytes(path, bytes)    remove(path) (recursive)

export const FORMAT = 1;
export const DOC_EXT = /\.(pdf|epub|docx|html?|txt|md)$/i;
const TOMB_DAYS = 30;

export function slug(title, id) {
  const s = String(title || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return (s ? s + '-' : '') + id;
}

// What reading.json holds: written at import, rewritten only when the text changes.
const TEXT_KEYS = ['id', 'title', 'source', 'url', 'created', 'n', 'words', 'chapters', 'outline'];
export function readingDoc(meta, paras, skips) {
  const out = { format: FORMAT };
  for (const k of TEXT_KEYS) if (meta[k] !== undefined) out[k] = meta[k];
  out.paras = paras; out.skips = skips || [];
  return out;
}
// What state.json holds: small and written often. `st` orders changes across devices.
export function stateDoc(meta, device) {
  return { pos: meta.pos || 0, folder: meta.folder || '', title: meta.title, updated: meta.updated || 0, st: meta.st || 0, device: device || '' };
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

Each folder in Readings is one reading: its text, your place in it, your notes (notes.md) and the
original file. Drop a PDF, EPUB, Word, HTML or text file into this folder and Cheepify adds it the
next time it opens (or when you tap Sync now). Delete readings in the app, not here.
`;

const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const json = o => JSON.stringify(o);

// The sync engine. `store` is the quiet half of store.js (writes that don't echo back here),
// `importDoc(name, bytes)` turns a dropped file into a new reading and returns its id.
export function createLibrary(fs, store, { device = '', importDoc, now = () => Date.now() } = {}) {
  let info = null;          // library.json
  let chain = Promise.resolve();
  const pending = new Map(); // id -> timer, for state writes
  const run = f => (chain = chain.then(f, f));
  const dirOf = m => 'Readings/' + m.dir;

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

  async function writeReading(meta) {
    const lib = await libInfo();
    const dir = meta.lib === lib.id && meta.dir ? meta.dir : slug(meta.title, meta.id);
    const m = { ...meta, dir, lib: lib.id };
    const { paras, skips } = await store.getTextRow(meta.id);
    await fs.writeText(`Readings/${dir}/reading.json`, json(readingDoc(m, paras, skips)));
    await fs.writeText(`Readings/${dir}/state.json`, json(stateDoc(m, device)));
    const notes = notesDoc(await store.notesFor(meta.id));
    await fs.writeText(`Readings/${dir}/notes.json`, json(notes));
    await fs.writeText(`Readings/${dir}/notes.md`, notesMarkdown(m.title, notes.notes, m.n));
    if (meta.dir !== dir || meta.lib !== lib.id) await store.patchReading(meta.id, { dir, lib: lib.id });
    return m;
  }

  async function linked(id) {
    const lib = await libInfo();
    const m = (await store.listReadings()).find(d => d.id === id);
    return m && m.lib === lib.id && m.dir ? m : null;
  }

  // Merge this reading's notes with the folder's copy and write back whatever changed on either side.
  async function syncNotes(m, extraDeleted) {
    const path = `${dirOf(m)}/notes.json`;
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
      await fs.writeText(`${dirOf(m)}/notes.md`, notesMarkdown(m.title, merged.notes, m.n));
    }
    return changedLocal;
  }

  async function syncState(m) {
    const path = `${dirOf(m)}/state.json`;
    const remote = parse(await fs.read(path));
    if (remote && (remote.st || 0) > (m.st || 0)) {
      const f = {};
      for (const k of ['pos', 'folder', 'title', 'updated', 'st']) if (remote[k] !== undefined && remote[k] !== m[k]) f[k] = remote[k];
      if (f.folder) {
        // A folder this device hasn't heard of yet (its folders list may sync later): add it.
        const fl = await store.getFolders();
        if (!fl.includes(f.folder)) await store.setFolders([...fl, f.folder], await store.getKV('foldersT', 0));
      }
      if (Object.keys(f).length) { await store.patchReading(m.id, f); return true; }
      return false;
    }
    if (!remote || (m.st || 0) > (remote.st || 0)) await fs.writeText(path, json(stateDoc(m, device)));
    return false;
  }

  // Readings added on another device: read their whole folder once.
  async function adopt(dir) {
    const rj = parse(await fs.read(`Readings/${dir}/reading.json`));
    if (!rj || !rj.id || !Array.isArray(rj.paras)) return null;
    const st = parse(await fs.read(`Readings/${dir}/state.json`)) || {};
    const lib = await libInfo();
    const meta = { id: rj.id, title: st.title || rj.title, folder: st.folder || '', n: rj.n, words: rj.words, chapters: rj.chapters, outline: rj.outline,
      pos: st.pos || 0, notes: 0, updated: st.updated || rj.created || now(), st: st.st || 0, source: rj.source || '', url: rj.url || '', created: rj.created, dir, lib: lib.id };
    await store.addReading(meta, rj.paras, rj.skips || []);
    const nj = parse(await fs.read(`Readings/${dir}/notes.json`));
    for (const n of (nj && nj.notes) || []) await store.addNote({ ...n, readingId: meta.id });
    return meta;
  }

  async function syncFolders() {
    const lib = await libInfo();
    const local = await store.getFolders(), localT = await store.getKV('foldersT', 0);
    const fresh = parse(await fs.read('library.json')) || lib;
    info = { ...lib, ...fresh };
    if ((fresh.foldersT || 0) > localT && json(fresh.folders || []) !== json(local)) {
      await store.setFolders(fresh.folders || [], fresh.foldersT);
      return true;
    }
    if (localT > (fresh.foldersT || 0)) {
      info = { ...info, folders: local, foldersT: localT };
      await fs.writeText('library.json', json(info));
    }
    return false;
  }

  async function scan() {
    const out = { added: 0, removed: 0, updated: 0, imported: 0, written: 0 };
    const lib = await libInfo();
    if (await syncFolders()) out.updated++;
    const entries = await fs.list('Readings');
    const dirs = new Set(entries.filter(e => e.dir).map(e => e.name));
    let local = await store.listReadings();
    const byDir = new Map(local.filter(m => m.lib === lib.id && m.dir).map(m => [m.dir, m]));

    for (const dir of dirs) {
      const m = byDir.get(dir);
      if (m) {
        if (await syncState(m)) out.updated++;
        if (await syncNotes(m)) out.updated++;
      } else {
        const rj = parse(await fs.read(`Readings/${dir}/reading.json`));
        const known = rj && local.find(d => d.id === rj.id);
        if (known) { await store.patchReading(known.id, { dir, lib: lib.id }); const k = { ...known, dir, lib: lib.id }; await syncState(k); await syncNotes(k); }
        else if (await adopt(dir)) out.added++;
      }
    }

    // Linked readings whose folder is gone were deleted on another device. A listing with no
    // readings at all while some are linked means the folder is unavailable, not emptied: skip.
    const gone = [...byDir.values()].filter(m => !dirs.has(m.dir));
    if (dirs.size || !byDir.size) for (const m of gone) { await store.removeReading(m.id); out.removed++; }

    // Readings only on this device (added before the library was chosen, or while it was offline).
    local = await store.listReadings();
    for (const m of local.filter(d => d.lib !== lib.id || !d.dir || !dirs.has(d.dir))) {
      if (m.lib === lib.id && m.dir && !dirs.has(m.dir)) continue; // just removed above
      await writeReading(m); out.written++;
    }

    // Files dropped into the library folder become readings.
    for (const e of await fs.list('')) {
      if (e.dir || !DOC_EXT.test(e.name) || /^readme\.txt$/i.test(e.name) || !importDoc) continue;
      const bytes = await fs.readBytes(e.name);
      if (!bytes) continue;
      const id = await importDoc(e.name, bytes);
      if (!id) continue;
      const m = await linked(id) || await writeReading((await store.listReadings()).find(d => d.id === id));
      await fs.writeBytes(`${dirOf(m)}/original.${e.name.split('.').pop().toLowerCase()}`, bytes);
      await fs.remove(e.name);
      out.imported++;
    }
    return out;
  }

  async function writeStateNow(id) {
    pending.delete(id);
    const m = await linked(id);
    if (m) await fs.writeText(`${dirOf(m)}/state.json`, json(stateDoc(m, device)));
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
      if (m) await syncNotes(m, deletedId ? { [deletedId]: now() } : null);
    }),
    remove: meta => run(async () => { const lib = await libInfo(); if (meta && meta.lib === lib.id && meta.dir) await fs.remove('Readings/' + meta.dir); }),
    folders: () => run(syncFolders),
    original: (id, name, bytes) => run(async () => { const m = await linked(id); if (m) await fs.writeBytes(`${dirOf(m)}/original.${name.split('.').pop().toLowerCase()}`, bytes); }),
  };

  return {
    scan: () => run(scan),
    mirror,
    flush: () => { for (const id of [...pending.keys()]) mirror.state(id, true); return chain; },
    info: libInfo,
  };
}
