// Notebook (#18): every note in one place, a section per reading, grouped by library folder.
// Pure functions (unit-tested in tests/notebook.test.mjs); main.js draws them.
import { notesMarkdown } from './library.js';

const last = n => n.t || n.created || 0;

// Folders in library order, then Unfiled; in each, readings with notes, most recent note first.
// `query` matches note text, quote or reading title; `folder` limits to one folder ('' = Unfiled,
// null = all).
export function groupNotes(readings, notes, folders, { query = '', folder = null } = {}) {
  const q = query.trim().toLowerCase();
  const byReading = new Map();
  for (const n of notes) {
    if (!byReading.has(n.readingId)) byReading.set(n.readingId, []);
    byReading.get(n.readingId).push(n);
  }
  const known = new Set(folders);
  const fold = r => (r.folder && known.has(r.folder) ? r.folder : '');
  const groups = new Map([...folders, ''].map(f => [f, []]));
  for (const r of readings) {
    let list = byReading.get(r.id);
    if (!list) continue;
    if (folder != null && fold(r) !== folder) continue;
    if (q && !r.title.toLowerCase().includes(q)) list = list.filter(n => (n.text + ' ' + (n.quote || '')).toLowerCase().includes(q));
    if (!list.length) continue;
    list = [...list].sort((a, b) => a.at - b.at || a.created - b.created);
    groups.get(fold(r)).push({ reading: r, notes: list, last: Math.max(...list.map(last)) });
  }
  return [...groups].filter(([, rs]) => rs.length)
    .map(([f, rs]) => ({ folder: f, label: f || 'Unfiled', readings: rs.sort((a, b) => b.last - a.last) }));
}

export const notePct = (n, reading) => (reading.n > 1 ? Math.round((n.at / (reading.n - 1)) * 100) : 0);

// One reading: the same Markdown as that reading's notes.md in the library folder.
export const readingMarkdown = (reading, notes) => notesMarkdown(reading.title, notes, reading.n);

// A folder or everything: one document, a heading per folder and per reading.
export function notebookMarkdown(groups, title = 'Cheepify notebook') {
  const out = [`# ${title}`, ''];
  for (const g of groups) {
    if (groups.length > 1 || title === 'Cheepify notebook') out.push(`## ${g.label}`, '');
    for (const { reading, notes } of g.readings) {
      out.push(`### ${reading.title}`, '');
      for (const n of notes) {
        out.push(`**${notePct(n, reading)}%** · _${new Date(n.created).toISOString().slice(0, 10)}_`, '');
        if (n.quote) out.push(`> ${String(n.quote).replace(/\n/g, ' ')}`, '');
        if (n.text) out.push(n.text, '');
      }
    }
  }
  return out.join('\n');
}
