import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupNotes, notebookMarkdown, readingMarkdown, notePct } from '../app/js/notebook.js';

const R = [
  { id: 'a', title: 'Porter', folder: 'Strategy', n: 101 },
  { id: 'b', title: 'Netflix', folder: 'Strategy', n: 11 },
  { id: 'c', title: 'Goal', folder: 'Operations', n: 3 },
  { id: 'd', title: 'Loose', folder: '', n: 2 },
  { id: 'e', title: 'No notes', folder: 'Strategy', n: 5 },
];
const N = [
  { id: '1', readingId: 'a', at: 50, quote: 'Strategy is choice.', text: 'key idea', created: 10 },
  { id: '2', readingId: 'a', at: 10, quote: 'Operational effectiveness.', text: 'not strategy', created: 20 },
  { id: '3', readingId: 'b', at: 5, quote: 'Qwikster.', text: 'oops', created: 30 },
  { id: '4', readingId: 'c', at: 1, quote: 'Bottleneck.', text: 'Herbie', created: 5 },
  { id: '5', readingId: 'd', at: 0, quote: 'x', text: 'loose note', created: 1 },
];

test('groups by folder order, then Unfiled; newest activity first; notes in reading order', () => {
  const g = groupNotes(R, N, ['Strategy', 'Operations']);
  assert.deepEqual(g.map(x => x.label), ['Strategy', 'Operations', 'Unfiled']);
  assert.deepEqual(g[0].readings.map(r => r.reading.title), ['Netflix', 'Porter']);
  assert.deepEqual(g[0].readings[1].notes.map(n => n.id), ['2', '1']);
});

test('search matches note text, quotes and reading titles; folder filter', () => {
  assert.deepEqual(groupNotes(R, N, ['Strategy', 'Operations'], { query: 'herbie' }).map(x => x.readings[0].reading.id), ['c']);
  assert.deepEqual(groupNotes(R, N, ['Strategy'], { query: 'choice' })[0].readings[0].notes.map(n => n.id), ['1']);
  assert.equal(groupNotes(R, N, ['Strategy'], { query: 'netflix' })[0].readings[0].notes.length, 1);
  assert.deepEqual(groupNotes(R, N, ['Strategy', 'Operations'], { folder: '' }).map(x => x.label), ['Unfiled']);
  // A reading whose folder no longer exists counts as Unfiled.
  assert.deepEqual(groupNotes(R, N, ['Strategy']).map(x => x.label), ['Strategy', 'Unfiled']);
});

test('Markdown: one reading matches notes.md; a folder or everything nests headings', () => {
  assert.equal(notePct(N[0], R[0]), 50);
  assert.match(readingMarkdown(R[0], [N[0]]), /^# Notes: Porter\n\n## 50%\n\n> Strategy is choice\.\n\nkey idea/);
  const all = notebookMarkdown(groupNotes(R, N, ['Strategy', 'Operations']));
  assert.match(all, /^# Cheepify notebook\n\n## Strategy\n\n### Netflix\n\n\*\*50%\*\*/);
  assert.match(all, /## Unfiled\n\n### Loose/);
  const one = notebookMarkdown(groupNotes(R, N, ['Strategy'], { folder: 'Strategy' }), 'Strategy notes');
  assert.match(one, /^# Strategy notes\n\n### Netflix/);
});
