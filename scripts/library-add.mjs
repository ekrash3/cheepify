// Add files to a library folder from the computer, imported with the app's own importers (in
// headless Chrome) and filed into a Cheepify folder. Faster than dropping them in for the phone to
// import, and they arrive sorted. Skips titles the library already has.
//   node scripts/library-add.mjs <library dir> [--folder Name] [--strip-numbers] <file>...
// Several --folder groups in one call: --folder Strategy a.pdf b.pdf --folder Operations c.pdf
import fs from 'node:fs';
import path from 'node:path';
import { serve, browser } from './headless.mjs';
import { createLibrary } from '../app/js/library.js';

const args = process.argv.slice(2);
const dir = args.shift();
if (!dir || !fs.existsSync(path.join(dir, 'library.json'))) {
  console.error('Usage: node scripts/library-add.mjs <library dir with library.json> [--folder Name] [--strip-numbers] <file>...');
  process.exit(1);
}
let folder = '', strip = false;
const jobs = [];
for (const a of args) {
  if (a === '--strip-numbers') strip = true;
  else if (a.startsWith('--folder=')) folder = a.slice(9);
  else if (a === '--folder') folder = null;
  else if (folder === null) folder = a;
  else jobs.push({ file: path.resolve(a), folder });
}

// The library folder on disk.
const abs = p => { const a = p.split('/').filter(Boolean); if (a.includes('..')) throw new Error(p); return path.join(dir, ...a); };
const nodeFs = {
  async list(d) { try { return fs.readdirSync(abs(d), { withFileTypes: true }).filter(e => !e.name.startsWith('.')).map(e => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
  async read(p) { try { return fs.readFileSync(abs(p), 'utf8'); } catch { return null; } },
  async writeText(p, s) { fs.mkdirSync(path.dirname(abs(p)), { recursive: true }); fs.writeFileSync(abs(p), s); },
  async readBytes(p) { try { return new Uint8Array(fs.readFileSync(abs(p))); } catch { return null; } },
  async writeBytes(p, b) { fs.mkdirSync(path.dirname(abs(p)), { recursive: true }); fs.writeFileSync(abs(p), b); },
  async remove(p) { fs.rmSync(abs(p), { recursive: true, force: true }); },
};

// A throwaway in-memory store standing in for this computer's library.
const readings = new Map(), texts = new Map(), notes = new Map(), kv = new Map();
const store = {
  async listReadings() { return [...readings.values()].map(r => ({ ...r })); },
  async getTextRow(id) { return texts.get(id) || { paras: [], skips: [] }; },
  async notesFor(id) { return [...notes.values()].filter(n => n.readingId === id); },
  async getFolders() { return kv.get('folders') || []; },
  async getKV(k, d) { return kv.has(k) ? kv.get(k) : d; },
  async addReading(m, paras, skips) { readings.set(m.id, { ...m }); texts.set(m.id, { paras, skips }); },
  async saveText(id, paras, skips) { texts.set(id, { paras, skips }); },
  async removeReading(id) { readings.delete(id); },
  async patchReading(id, f) { if (readings.has(id)) readings.set(id, { ...readings.get(id), ...f }); },
  async addNote(n) { notes.set(n.id, n); },
  async deleteNote(n) { notes.delete(n.id); },
  async setFolders(list, t) { kv.set('folders', list); kv.set('foldersT', t); },
};

const lib = createLibrary(nodeFs, store, { device: 'Mac (library-add)' });
await lib.scan(); // reads what's there: existing readings and folders
const have = new Set((await store.listReadings()).map(r => r.title.toLowerCase()));

const { server, url } = await serve('/');
const b = await browser();
const page = await b.newPage();
await page.goto(url + '/tests/harness.html');
await page.waitForFunction('window.harnessReady');

const now = Date.now();
const added = [];
for (const [i, j] of jobs.entries()) {
  const name = path.basename(j.file);
  process.stdout.write(`${name} ... `);
  try {
    const r = await page.evaluate((u, n) => window.importForTest(u, n), `${url}/corpus${j.file.split('/').map(encodeURIComponent).join('/')}`, name);
    let title = r.title;
    if (strip) title = title.replace(/^\d+\s*[-.]\s*/, '');
    if (have.has(title.toLowerCase())) { console.log('already there'); continue; }
    const id = (now + i).toString(36) + Math.random().toString(36).slice(2, 6);
    // Staggered times keep the given order in the library (newest first = first given).
    const t = now - i * 1000;
    await store.addReading({ id, title, folder: j.folder || '', n: r.n, words: r.words, chapters: r.chapters, outline: r.outline,
      pos: 0, notes: 0, updated: t, created: t, st: t, source: 'file', url: '' }, r.paras, r.skips);
    added.push({ id, file: j.file });
    have.add(title.toLowerCase());
    console.log(`${title} (${r.n} sentences)`);
  } catch (e) { console.log('FAILED: ' + e.message); }
}
await b.close(); server.close();

const folders = await store.getFolders();
const want = [...new Set([...folders, ...jobs.map(j => j.folder).filter(Boolean)])];
if (want.length !== folders.length) await store.setFolders(want, Date.now());
await lib.scan(); // writes the new readings and the folders list
for (const a of added) {
  const m = (await store.listReadings()).find(d => d.id === a.id);
  await nodeFs.writeBytes(`Readings/${m.dir}/original${path.extname(a.file).toLowerCase()}`, fs.readFileSync(a.file));
}
console.log(`\nAdded ${added.length} reading(s) to ${dir}`);
