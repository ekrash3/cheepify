// Library storage in IndexedDB. Everything stays on this device.
// Stores: readings (metadata), texts (sentences), notes, kv (folders and settings).

const DB_NAME = 'cheepify', VERSION = 1;
let dbp = null;
const listeners = new Set();
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('cheepify') : null;
if (chan) chan.onmessage = () => listeners.forEach(f => f());

function open() {
  return dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('readings', { keyPath: 'id' });
      db.createObjectStore('texts', { keyPath: 'id' });
      db.createObjectStore('notes', { keyPath: 'id' }).createIndex('readingId', 'readingId');
      db.createObjectStore('kv', { keyPath: 'k' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
}
const done = req => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
async function tx(stores, mode, fn) {
  const db = await open();
  const t = db.transaction(stores, mode);
  const out = await fn(...[].concat(stores).map(s => t.objectStore(s)));
  await new Promise((ok, no) => { t.oncomplete = ok; t.onerror = () => no(t.error); t.onabort = () => no(t.error); });
  return out;
}
function changed() { listeners.forEach(f => f()); chan && chan.postMessage('changed'); }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const onChange = f => { listeners.add(f); return () => listeners.delete(f); };

export async function listReadings() {
  const all = await tx('readings', 'readonly', s => done(s.getAll()));
  return all.sort((a, b) => (b.updated || 0) - (a.updated || 0));
}
export async function addReading(meta, paras, skips = []) {
  await tx(['readings', 'texts'], 'readwrite', (r, t) => { r.put(meta); t.put({ id: meta.id, paras, skips }); });
  changed();
}
export async function getText(id) {
  const row = await tx('texts', 'readonly', s => done(s.get(id)));
  return row ? row.paras : [];
}
// The text plus its skipped text (readings saved before skips have none).
export async function getTextRow(id) {
  const row = await tx('texts', 'readonly', s => done(s.get(id)));
  return { paras: row ? row.paras : [], skips: (row && row.skips) || [] };
}
export async function saveText(id, paras, skips) {
  await tx('texts', 'readwrite', s => { s.put({ id, paras, skips }); });
}
export async function patchReading(id, fields, quiet) {
  await tx('readings', 'readwrite', async s => {
    const cur = await done(s.get(id));
    if (cur) s.put({ ...cur, ...fields });
  });
  if (!quiet) changed();
}
export async function removeReading(id) {
  await tx(['readings', 'texts', 'notes'], 'readwrite', async (r, t, n) => {
    r.delete(id); t.delete(id);
    const keys = await done(n.index('readingId').getAllKeys(id));
    keys.forEach(k => n.delete(k));
  });
  changed();
}

export async function getKV(k, d) { const row = await tx('kv', 'readonly', s => done(s.get(k))); return row ? row.v : d; }
export async function setKV(k, v) { await tx('kv', 'readwrite', s => { s.put({ k, v }); }); changed(); }
export const getFolders = () => getKV('folders', []);
export const setFolders = list => setKV('folders', list);

export async function notesFor(readingId) {
  const l = await tx('notes', 'readonly', s => done(s.index('readingId').getAll(readingId)));
  return l.sort((a, b) => a.at - b.at || a.created - b.created);
}
export async function addNote(note) {
  await tx('notes', 'readwrite', s => { s.put(note); });
  const count = (await notesFor(note.readingId)).length;
  await patchReading(note.readingId, { notes: count }, true);
  changed();
}
export async function deleteNote(note) {
  await tx('notes', 'readwrite', s => { s.delete(note.id); });
  const count = (await notesFor(note.readingId)).length;
  await patchReading(note.readingId, { notes: count }, true);
  changed();
}

// Backup and restore as one JSON file.
export async function exportAll() {
  const [readings, texts, notes, kv] = await Promise.all(['readings', 'texts', 'notes', 'kv'].map(s => tx(s, 'readonly', st => done(st.getAll()))));
  return { app: 'cheepify', version: 1, exported: new Date().toISOString(), readings, texts, notes, kv };
}
export async function importAll(data) {
  if (!data || data.app !== 'cheepify') throw new Error('That file is not a Cheepify backup.');
  await tx(['readings', 'texts', 'notes', 'kv'], 'readwrite', (r, t, n, k) => {
    (data.readings || []).forEach(x => r.put(x));
    (data.texts || []).forEach(x => t.put(x));
    (data.notes || []).forEach(x => n.put(x));
    const f = (data.kv || []).find(x => x.k === 'folders');
    if (f) k.put(f);
  });
  changed();
  return (data.readings || []).length;
}
