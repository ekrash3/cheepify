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
    async setKV(k, v) { kv.set(k, v); },
    async addReading(meta, paras, skips) { readings.set(meta.id, { ...meta }); texts.set(meta.id, { paras, skips }); },
    async saveText(id, paras, skips) { texts.set(id, { paras, skips }); },
    async removeReading(id) { readings.delete(id); texts.delete(id); for (const [k, n] of notes) if (n.readingId === id) notes.delete(k); },
    async patchReading(id, f) { if (readings.has(id)) readings.set(id, { ...readings.get(id), ...f }); },
    async addNote(n) { notes.set(n.id, { ...n }); },
    async deleteNote(n) { notes.delete(n.id); },
    async setFolders(list, t) { kv.set('folders', list); kv.set('foldersT', t); },
    async setPron(list, t) { kv.set('pron', list); kv.set('pronT', t); },
    kv,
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
  assert.equal(dir, 'What Is Strategy');
  for (const f of ['reading.json', 'state.json', 'notes.json', 'notes.md']) assert.ok(fs.files.has(`${dir}/${f}`), f);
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
  for (const k of [...fs.files.keys()]) if (k.startsWith('What Is Strategy/')) fs.files.delete(k);
  const r = await a.scan();
  assert.equal(r.removed, 0);
  assert.ok(A.readings.has('r1'));
});

test('a file dropped into the folder becomes a reading, and moves into its folder', async () => {
  const fs = memoryFs();
  const S = fakeStore();
  const seen = [];
  const lib = createLibrary(fs, S, {
    importDoc: async (name, bytes, folder) => { seen.push([name, bytes.length]); await S.addReading(meta('d1', { title: 'Beleza Natural', folder }), paras, []); return 'd1'; },
  });
  await fs.writeBytes('beleza.pdf', new Uint8Array([37, 80, 68, 70]));
  await fs.writeText('notes-to-self.rtf', 'ignored');
  const r = await lib.scan();
  assert.equal(r.imported, 1);
  assert.deepEqual(seen, [['beleza.pdf', 4]]);
  assert.ok(!fs.files.has('beleza.pdf'));
  assert.ok(fs.files.has('Beleza Natural/original.pdf'));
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

test('folders are directories: moving in the app moves the reading folder, and the other device follows', async () => {
  const { fs, A, B, a, b } = devices();
  await A.addReading(meta('r1'), paras, []);
  await a.scan(); await b.scan();
  await B.patchReading('r1', { folder: 'Strategy', st: 9e12 });
  await b.mirror.state('r1', true);
  assert.ok(fs.files.has('Strategy/What Is Strategy/reading.json'), [...fs.files.keys()].join(' '));
  assert.ok(![...fs.files.keys()].some(k => k.startsWith('What Is Strategy/')));
  await a.scan();
  assert.equal(A.readings.get('r1').folder, 'Strategy');
  assert.equal(A.readings.get('r1').dir, 'Strategy/What Is Strategy');
  assert.deepEqual(await A.getFolders(), ['Strategy']);
});

test('a folder made in Finder shows up, and a file dropped into it is filed there', async () => {
  const fs = memoryFs();
  const S = fakeStore();
  const lib = createLibrary(fs, S, {
    importDoc: async (name, bytes, folder) => { await S.addReading(meta('d2', { title: 'Netflix in 2011', folder }), paras, []); return 'd2'; },
  });
  await lib.scan();
  await fs.writeBytes('Strategy/14 - Netflix.pdf', new Uint8Array([1, 2]));
  const r = await lib.scan();
  assert.equal(r.imported, 1);
  assert.equal(S.readings.get('d2').folder, 'Strategy');
  assert.ok(fs.files.has('Strategy/Netflix in 2011/original.pdf'));
  assert.ok(!fs.files.has('Strategy/14 - Netflix.pdf'));
  assert.deepEqual(await S.getFolders(), ['Strategy']);
});

test('a folder removed in the app loses its empty directory and stays removed', async () => {
  const { fs, A, a } = devices();
  await A.addReading(meta('r1', { folder: 'Old' }), paras, []);
  await A.setFolders(['Old'], 5);
  await a.scan();
  assert.ok(fs.files.has('Old/What Is Strategy/reading.json'));
  await A.patchReading('r1', { folder: '', st: 9e12 });
  a.mirror.state('r1');            // debounced, like the app
  await A.setFolders([], 9e12);
  await a.mirror.folders();
  assert.ok(fs.files.has('What Is Strategy/reading.json'), [...fs.files.keys()].join(' '));
  assert.ok(![...fs.files.keys()].some(k => k.startsWith('Old/')));
  await a.scan();
  assert.deepEqual(await A.getFolders(), []);
});

test('format 1 libraries (everything in Readings/) move into folders', async () => {
  const fs = memoryFs();
  await fs.writeText('library.json', JSON.stringify({ format: 1, id: 'L', folders: ['Strategy'], foldersT: 1 }));
  await fs.writeText('Readings/porter-r1/reading.json', JSON.stringify({ format: 1, id: 'r1', title: 'Porter', paras, skips: [] }));
  await fs.writeText('Readings/porter-r1/state.json', JSON.stringify({ pos: 1, folder: 'Strategy', title: 'Porter', st: 3 }));
  await fs.writeText('Readings/loose-r2/reading.json', JSON.stringify({ format: 1, id: 'r2', title: 'Loose', paras, skips: [] }));
  const S = fakeStore();
  const r = await createLibrary(fs, S).scan();
  assert.equal(r.added, 2);
  assert.ok(fs.files.has('Strategy/Porter/reading.json') && fs.files.has('Loose/reading.json'));
  assert.ok(![...fs.files.keys()].some(k => k.startsWith('Readings/')));
  assert.equal(JSON.parse(fs.files.get('library.json')).format, 2);
  assert.equal(S.readings.get('r1').folder, 'Strategy');
  assert.equal(S.readings.get('r1').pos, 1);
});

test('renaming a folder in the app survives a sync that runs before the moves are written', async () => {
  const { fs, A, a } = devices();
  await A.setFolders(['Strategy'], 5);
  await A.addReading(meta('r1', { folder: 'Strategy' }), paras, []);
  await A.addReading(meta('r2', { title: 'Netflix', folder: 'Strategy' }), paras, []);
  await a.scan();
  // What the app does: patch each reading (debounced state writes), then save the list.
  for (const id of ['r1', 'r2']) { await A.patchReading(id, { folder: 'Business Strategy', st: 9e12 }); a.mirror.state(id); }
  await a.scan();                                   // a sync sneaks in first
  await A.setFolders(['Business Strategy'], 9e12);
  await a.mirror.folders();
  await a.scan();
  assert.deepEqual([...A.readings.values()].map(r => r.folder), ['Business Strategy', 'Business Strategy']);
  assert.deepEqual(await A.getFolders(), ['Business Strategy']);
  const keys = [...fs.files.keys()];
  assert.ok(keys.includes('Business Strategy/What Is Strategy/reading.json') && keys.includes('Business Strategy/Netflix/reading.json'), keys.join(' '));
  assert.ok(!keys.some(k => k.startsWith('Strategy/')), keys.join(' '));
});

test('a reading moved in the app wins over its old location even without the debounce', async () => {
  const { fs, A, a } = devices();
  await A.addReading(meta('r1', { folder: 'Ops' }), paras, []);
  await a.scan();
  await A.patchReading('r1', { folder: '', st: 9e12 });   // no mirror call at all
  await a.scan();
  assert.equal(A.readings.get('r1').folder, '');
  assert.ok(fs.files.has('What Is Strategy/reading.json'));
});

test('completed follows the device that changed it last', async () => {
  const { A, B, a, b } = devices();
  await A.addReading(meta('r1'), paras, []);
  await a.scan(); await b.scan();
  await B.patchReading('r1', { done: true, doneAt: 77, st: 9e12 });
  await b.mirror.state('r1', true);
  await a.scan();
  assert.equal(A.readings.get('r1').done, true);
  assert.equal(A.readings.get('r1').doneAt, 77);
});

test('the pronunciation list syncs like the folders list', async () => {
  const { A, B, a, b } = devices();
  await A.setPron([{ from: 'Bourdieu', to: 'boor-DYUH' }], 5);
  await a.scan(); await b.scan();
  assert.deepEqual(await B.getKV('pron'), [{ from: 'Bourdieu', to: 'boor-DYUH' }]);
});

test('a reading directory with only its original file is imported under the directory name, never as a folder', async () => {
  const fs = memoryFs();
  const S = fakeStore();
  const calls = [];
  const lib = createLibrary(fs, S, {
    importDoc: async (name, bytes, folder, hint) => { calls.push([name, folder, hint]); await S.addReading(meta('h' + calls.length, { title: hint, folder }), paras, []); return 'h' + calls.length; },
  });
  await lib.scan();
  await fs.writeBytes('Strategy/Netflix in 2011/original.pdf', new Uint8Array([1]));
  await fs.writeBytes('Matching Dell/original.pdf', new Uint8Array([2]));
  // Still syncing (state.json came first): left alone, and not a folder either.
  await fs.writeText('Ryanair/state.json', '{}');
  await fs.writeBytes('Ryanair/original.pdf', new Uint8Array([3]));
  const r = await lib.scan();
  assert.equal(r.imported, 2);
  assert.deepEqual(calls.sort(), [['original.pdf', '', 'Matching Dell'], ['original.pdf', 'Strategy', 'Netflix in 2011']]);
  assert.ok(fs.files.has('Strategy/Netflix in 2011/original.pdf') && fs.files.has('Strategy/Netflix in 2011/reading.json'));
  assert.ok(fs.files.has('Matching Dell/reading.json'));
  assert.ok(fs.files.has('Ryanair/original.pdf') && !fs.files.has('Ryanair/reading.json'));
  assert.deepEqual(await S.getFolders(), ['Strategy']);
});

// Importing by content id, like the app: a name with "bad" can't be read.
function importer(S) {
  return async (name, bytes, folder, hint, id) => {
    if (/bad/.test(name)) throw new Error(`"${name}" may be damaged.`);
    if (/empty/.test(name)) return undefined;
    id = id || 'x' + S.readings.size;
    await S.addReading(meta(id, { title: name.replace(/\.\w+$/, ''), folder }), paras, []);
    return id;
  };
}
const bytes = (...x) => new Uint8Array(x);

test('one unreadable file never stops the others; it stays put, is reported, and is retried only when asked', async () => {
  const fs = memoryFs(), S = fakeStore(), lib = createLibrary(fs, S, { importDoc: importer(S) });
  await fs.writeBytes('a bad.pdf', bytes(1)); await fs.writeBytes('b empty.pdf', bytes(2)); await fs.writeBytes('c good.pdf', bytes(3));
  let r = await lib.scan();
  assert.equal(r.imported, 1);
  assert.deepEqual(r.failed.map(f => f.name), ['a bad.pdf', 'b empty.pdf']);
  assert.ok(fs.files.has('a bad.pdf') && fs.files.has('c good/original.pdf'));
  assert.equal(await lib.peek(), false, 'known failures are not news');
  let reads = 0; const rb = fs.readBytes; fs.readBytes = p => { if (/bad|empty/.test(p)) reads++; return rb(p); };
  r = await lib.scan(false);
  assert.equal(reads, 0); assert.equal(r.failed.length, 2);
  await fs.remove('a bad.pdf'); await fs.remove('b empty.pdf');
  assert.equal((await lib.scan(false)).failed.length, 0);
});

test('files in subfolders are filed in the folder above, and emptied subfolders go', async () => {
  const fs = memoryFs(), S = fakeStore(), lib = createLibrary(fs, S, { importDoc: importer(S) });
  await fs.writeBytes('Strategy/Week 1/case.pdf', bytes(1)); await fs.writeBytes('Strategy/Week 2/Extra/page.jpg', bytes(2)); await fs.writeBytes('Strategy/Week 2/slides.pptx', bytes(3));
  assert.equal(await lib.peek(), true);
  assert.equal((await lib.scan()).imported, 2);
  assert.deepEqual([...S.readings.values()].map(m => m.folder), ['Strategy', 'Strategy']);
  assert.ok(![...fs.files.keys()].some(k => k.startsWith('Strategy/Week 1')));
  assert.ok(fs.files.has('Strategy/Week 2/slides.pptx'), 'files it does not know are left alone');
  assert.equal(await lib.peek(), false);
});

test('the same file twice, or on two devices at once, is one reading', async () => {
  const fs = memoryFs(), A = fakeStore(), B = fakeStore();
  const a = createLibrary(fs, A, { importDoc: importer(A) }), b = createLibrary(fs, B, { importDoc: importer(B) });
  await fs.writeBytes('case.pdf', bytes(7, 8)); await a.scan();
  const [id] = A.readings.keys();
  await fs.writeBytes('case copy.pdf', bytes(7, 8));
  const r = await a.scan();
  assert.equal(r.duplicates, 1); assert.equal(A.readings.size, 1); assert.ok(!fs.files.has('case copy.pdf'));
  // The other device had imported it before the cloud caught up: its copy arrives as a second directory.
  for (const [k, v] of [...fs.files]) if (k.startsWith('case/')) fs.files.set(k.replace('case/', 'case 2/'), v);
  await a.scan(); await b.scan();
  assert.deepEqual([...B.readings.keys()], [id]); assert.equal(A.readings.size, 1);
  assert.ok(![...fs.files.keys()].some(k => k.startsWith('case 2/')) && fs.files.has('case/reading.json'));
});

test("a reading's leftover directory goes, and is not a folder", async () => {
  const { fs, A, a } = devices();
  await A.addReading(meta('mx5t2', { title: 'Philosophy', folder: 'School' }), paras, []);
  await A.setFolders(['School', 'Philosophy (mx5t2)'], 5);
  await a.scan();
  await fs.writeText('Philosophy (mx5t2)/state.json', '{"pos":0}');
  await a.scan();
  assert.deepEqual(await A.getFolders(), ['School']);
  assert.ok(!fs.files.has('Philosophy (mx5t2)/state.json'));
  assert.ok(fs.files.has('School/Philosophy/reading.json'));
});

test('saving your place never recreates a directory that moved', async () => {
  const { fs, A, a } = devices();
  await A.addReading(meta('r1'), paras, []); await a.scan();
  await fs.move('What Is Strategy', 'Strategy/What Is Strategy');
  await A.patchReading('r1', { pos: 2, st: 5 });
  await a.mirror.state('r1', true); await a.mirror.notes('r1');
  assert.ok(!fs.files.has('What Is Strategy/state.json'));
  await a.scan();
  assert.equal(A.readings.get('r1').dir, 'Strategy/What Is Strategy');
});

test('a reading that cannot be read right now is skipped, and nothing is removed that sync', async () => {
  const { fs, A, a } = devices();
  await A.addReading(meta('r1'), paras, []); await A.addReading(meta('r2', { title: 'Two' }), paras, []); await A.addReading(meta('r3', { title: 'Three' }), paras, []);
  await a.scan();
  const read = fs.read; fs.read = p => { if (p.startsWith('Two/')) throw new Error('still downloading'); return read(p); };
  await fs.remove('Three');
  let r = await a.scan();
  assert.equal(r.unread, 1); assert.equal(A.readings.size, 3);
  fs.read = read; r = await a.scan();
  assert.equal(r.removed, 1); assert.ok(A.readings.has('r2'));
});
