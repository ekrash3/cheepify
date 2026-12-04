// Library folder sync (app/js/library.js) with two fake devices sharing one in-memory folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slug, mergeNotes, notesMarkdown, createLibrary } from '../app/js/library.js';
import { memoryFs } from '../app/js/library-fs.js';

// The quiet half of store.js, in memory.
function fakeStore() {
  const readings = new Map(), texts = new Map(), notes = new Map(), kv = new Map();
  return {
    readings, notes,
    async listReadings() { return [...readings.values()].map(r => ({ ...r })); },
    async getTextRow(id) { return texts.get(id) || { paras: [], skips: [] }; },
    async notesFor(id) { return [...notes.values()].filter(n => n.readingId === id).sort((a, b) => a.at - b.at); },
    async getFolders() { return kv.get('folders') || []; },
    async getKV(k, d) { return kv.has(k) ? kv.get(k) : d; },
    async addReading(meta, paras, skips) { readings.set(meta.id, { ...meta }); texts.set(meta.id, { paras, skips }); },
    async saveText(id, paras, skips) { texts.set(id, { paras, skips }); },
    async removeReading(id) { readings.delete(id); texts.delete(id); for (const [k, n] of notes) if (n.readingId === id) notes.delete(k); },
    async patchReading(id, f) { if (readings.has(id)) readings.set(id, { ...readings.get(id), ...f }); },
    async addNote(n) { notes.set(n.id, { ...n }); },
    async deleteNote(n) { notes.delete(n.id); },
    async setFolders(list, t) { kv.set('folders', list); kv.set('foldersT', t); },
  };
}
const meta = (id, extra = {}) => ({ id, title: 'What Is Strategy?', folder: '', n: 3, words: 9, chapters: [], pos: 0, notes: 0, updated: 1, st: 1, source: 'file', url: '', created: 1, ...extra });
const paras = [['One sentence.', 'Two sentences.'], ['Three.']];

function devices() {
  const fs = memoryFs();
  let clock = 1000;
  const now = () => (clock += 1000);
  const A = fakeStore(), B = fakeStore();
  const a = createLibrary(fs, A, { device: 'A', now }), b = createLibrary(fs, B, { device: 'B', now });
  return { fs, A, B, a, b };
}

test('slug: short, filesystem-safe, unique by id', () => {
  assert.equal(slug('What Is Strategy? (Porter, 1996)', 'k1'), 'what-is-strategy-porter-1996-k1');
  assert.equal(slug('Économie & Société', 'x'), 'economie-societe-x');
  assert.equal(slug('', 'x'), 'x');
  assert.ok(slug('a'.repeat(100), 'x').length <= 42);
});

test('mergeNotes: union, newer edit wins, deletions stick, old tombstones expire', () => {
  const now = Date.now();
  const a = { notes: [{ id: '1', at: 0, text: 'old', created: 1, t: 1 }, { id: '2', at: 1, text: 'b', created: 2 }], deleted: {} };
  const b = { notes: [{ id: '1', at: 0, text: 'new', created: 1, t: 5 }, { id: '3', at: 2, text: 'c', created: 3 }], deleted: { 2: now - 1000, 9: now - 40 * 864e5 } };
  const m = mergeNotes(a, b, now);
  assert.deepEqual(m.notes.map(n => [n.id, n.text]), [['1', 'new'], ['3', 'c']]);
  assert.deepEqual(Object.keys(m.deleted), ['2']);
});

test('notes.md is readable', () => {
  const md = notesMarkdown('Porter', [{ id: '1', at: 1, quote: 'Strategy is choice.', text: 'key idea', created: Date.UTC(2026, 11, 3) }], 3);
  assert.match(md, /^# Notes: Porter/);
  assert.match(md, /## 50%\n\n> Strategy is choice\.\n\nkey idea\n\n_2026-12-03_/);
});

test('a reading added on one device shows up on the other, with notes', async () => {
  const { fs, A, B, a, b } = devices();
  await A.addReading(meta('r1'), paras, []);
  await A.addNote({ id: 'n1', readingId: 'r1', at: 1, quote: 'Two sentences.', text: 'hm', created: 5, t: 5 });
  const ra = await a.scan();
  assert.equal(ra.written, 1);
  const dir = A.readings.get('r1').dir;
  assert.equal(dir, 'what-is-strategy-r1');
  for (const f of ['reading.json', 'state.json', 'notes.json', 'notes.md']) assert.ok(fs.files.has(`Readings/${dir}/${f}`), f);
  assert.ok(fs.files.has('library.json') && fs.files.has('README.txt'));

  const rb = await b.scan();
  assert.equal(rb.added, 1);
  assert.deepEqual((await B.getTextRow('r1')).paras, paras);
  assert.equal((await B.notesFor('r1'))[0].text, 'hm');
  assert.equal(B.readings.get('r1').dir, dir);
});

test('position and folder follow the device that changed them last', async () => {
  const { A, B, a, b } = devices();
  await A.addReading(meta('r1'), paras, []);
  await a.scan(); await b.scan();
  await B.patchReading('r1', { pos: 2, folder: 'Strategy', updated: 50, st: 9e12 });
  await b.mirror.state('r1', true);
  await a.scan();
  assert.equal(A.readings.get('r1').pos, 2);
  assert.equal(A.readings.get('r1').folder, 'Strategy');
  assert.deepEqual(await A.getFolders(), ['Strategy'], 'a folder first seen on a reading joins the folders list');
});

test('a note deleted on one device is deleted on the other; new notes merge', async () => {
  const { A, B, a, b } = devices();
  await A.addReading(meta('r1'), paras, []);
  await A.addNote({ id: 'n1', readingId: 'r1', at: 0, text: 'x', created: 1, t: 1 });
  await a.scan(); await b.scan();
  await B.deleteNote({ id: 'n1', readingId: 'r1' });
  await b.mirror.notes('r1', 'n1');
  await A.addNote({ id: 'n2', readingId: 'r1', at: 2, text: 'y', created: 2, t: 2 });
  await a.mirror.notes('r1');
  await b.scan();
  assert.deepEqual((await A.notesFor('r1')).map(n => n.id), ['n2']);
  assert.deepEqual((await B.notesFor('r1')).map(n => n.id), ['n2']);
});

test('a reading deleted on one device is removed on the other', async () => {
  const { A, B, a, b } = devices();
  await A.addReading(meta('r1'), paras, []);
  await A.addReading(meta('r2', { title: 'Netflix' }), paras, []);
  await a.scan(); await b.scan();
  const m = A.readings.get('r1');
  await A.removeReading('r1');
  await a.mirror.remove(m);
  const r = await b.scan();
  assert.equal(r.removed, 1);
  assert.deepEqual([...B.readings.keys()], ['r2']);
});

test('an empty or unavailable folder never wipes the local library', async () => {
  const { fs, A, a } = devices();
  await A.addReading(meta('r1'), paras, []);
  await a.scan();
  for (const k of [...fs.files.keys()]) if (k.startsWith('Readings/')) fs.files.delete(k);
  const r = await a.scan();
  assert.equal(r.removed, 0);
  assert.ok(A.readings.has('r1'));
});

test('a file dropped into the folder becomes a reading, and moves into its folder', async () => {
  const fs = memoryFs();
  const S = fakeStore();
  const seen = [];
  const lib = createLibrary(fs, S, {
    importDoc: async (name, bytes) => { seen.push([name, bytes.length]); await S.addReading(meta('d1', { title: 'Beleza Natural' }), paras, []); return 'd1'; },
  });
  await fs.writeBytes('beleza.pdf', new Uint8Array([37, 80, 68, 70]));
  await fs.writeText('notes-to-self.rtf', 'ignored');
  const r = await lib.scan();
  assert.equal(r.imported, 1);
  assert.deepEqual(seen, [['beleza.pdf', 4]]);
  assert.ok(!fs.files.has('beleza.pdf'));
  assert.ok(fs.files.has('Readings/beleza-natural-d1/original.pdf'));
  assert.ok(fs.files.has('notes-to-self.rtf'));
  assert.equal((await lib.scan()).imported, 0);
});

test('folders list: the newer change wins', async () => {
  const { A, B, a, b } = devices();
  await A.setFolders(['Strategy'], 5);
  await a.scan();
  await b.scan();
  assert.deepEqual(await B.getFolders(), ['Strategy']);
  await B.setFolders(['Strategy', 'Ops'], 9e12);
  await b.mirror.folders();
  await a.scan();
  assert.deepEqual(await A.getFolders(), ['Strategy', 'Ops']);
});
