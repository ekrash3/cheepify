import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockLayout, isOcrText } from '../app/js/pdf-blocks.js';

// Synthetic OCR pages: one fragment per line, as a scan's text layer gives them after joining
// words. Widths are about half the line height per character.
const frag = (s, x, y, h = 10, w) => ({ s, x, y, h, end: x + (w || s.length * h * 0.5) });
const WORDS = 'the company performs different activities from rivals and chooses what not to do so its position stays unique over time while others copy best practice'.split(' ');
const line = (k, n = 7) => Array.from({ length: n }, (_, i) => WORDS[(k * 3 + i) % WORDS.length]).join(' ');
// A column of body lines, all the column's width.
const column = (x, top, n, { h = 10, w = 194, pitch = 13.4, from = 0 } = {}) =>
  Array.from({ length: n }, (_, k) => frag(line(from + k), x, top - k * pitch, h, w));
const header = page => [frag('WHAT IS STRATEGY', 20, 790, 7, 80), frag(`PAGE ${page}`, 560, 790, 7, 30)];
const read = pages => pages.flat().filter(l => ['body', 'heading', 'summary'].includes(l.label));

test('OCR text layers are recognised by their glyphless font metrics', () => {
  assert.equal(isOcrText({ a: { ascent: 1, descent: 0 }, b: { ascent: 1, descent: -0.0001 } }), true);
  assert.equal(isOcrText({ a: { ascent: 0.9, descent: -0.2 } }), false);
});

test('a boxed two-column sidebar stays apart from the body and from itself', () => {
  const pages = [1, 2, 3].map(p => [...header(p), ...column(40, 740, 50, { from: p * 7 }), ...column(260, 740, 50, { from: p * 11 })]);
  // Page 2: the right column stops for a sidebar with a big title and two narrow columns of
  // small type, 31 pt apart, whose lines sit on the same baselines.
  pages[1] = [
    ...header(2), ...column(40, 740, 50),
    ...column(260, 740, 20),
    frag('Japanese Companies Rarely Have Strategies', 260, 450, 18, 300),
    ...Array.from({ length: 12 }, (_, k) => frag(`sidebar left ${line(k, 5)}`, 260, 425 - k * 13.4, 8, 140)),
    ...Array.from({ length: 12 }, (_, k) => frag(`sidebar right ${line(k + 2, 5)}`, 431, 425 - k * 13.4, 8, 140)),
  ];
  const { pages: out } = blockLayout(pages);
  const p2 = out[1];
  const side = p2.filter(l => /^sidebar/.test(l.s) || /Japanese/.test(l.s));
  assert.ok(side.length >= 25, 'all sidebar lines found');
  assert.ok(side.every(l => l.label === 'sidebar'), side.filter(l => l.label !== 'sidebar').map(l => l.label + ': ' + l.s).join('\n'));
  // Never merged line by line: no line holds both sidebar columns.
  assert.ok(!p2.some(l => /sidebar left/.test(l.s) && /sidebar right/.test(l.s)));
  // The left sidebar column is read through before the right one starts.
  const order = side.filter(l => /^sidebar/.test(l.s)).map(l => l.s.split(' ')[1]);
  assert.equal(order.join(' '), [...Array(12).fill('left'), ...Array(12).fill('right')].join(' '));
  // Body: left column first, and no sidebar words in it; headers and page numbers are skipped.
  const body = read([p2]);
  assert.ok(body.every(l => !/sidebar|Japanese/.test(l.s)));
  assert.ok(p2.filter(l => /PAGE|WHAT IS/.test(l.s)).every(l => l.label === 'header/footer'));
  assert.ok(body.findIndex(l => l.x > 200) > body.findLastIndex(l => l.x < 200));
});

test('a numbered heading merged into its paragraph is split off, wrapped line and all', () => {
  const pages = [1, 2, 3].map(p => [...header(p), ...column(40, 740, 50), ...column(260, 740, 50)]);
  pages[1] = [
    ...header(2), ...column(40, 740, 50),
    ...column(260, 740, 10),
    frag('ll. Strategy Rests on Unique', 260, 590, 11, 150),
    frag('Activities', 260, 576.6, 11, 50),
    ...column(260, 563.2, 30, { from: 3 }),
  ];
  const { pages: out } = blockLayout(pages);
  const heads = out[1].filter(l => l.marks).flatMap(l => l.marks.map(m => m.head));
  assert.deepEqual(heads, ['ll. Strategy Rests on Unique Activities']);
  const h = out[1].filter(l => /Strategy Rests|^Activities$/.test(l.s));
  assert.ok(h.every(l => l.label === 'heading' && l.solo));
});

test('a footnote at the foot of the page and banner garbage are not read', () => {
  const pages = [1, 2, 3].map(p => [...header(p), ...column(40, 740, 50), ...column(260, 740, 50)]);
  pages[1] = [
    ...header(2),
    frag('yaw Xe aU ei', 40, 760, 12, 110),
    ...column(40, 740, 44), ...column(260, 740, 44),
    frag('3 Michael Porter, Competitive Strategy (New York: Free Press, 1980), chapter two.', 40, 60, 8, 400),
  ];
  const { pages: out } = blockLayout(pages);
  const note = out[1].find(l => /Free Press/.test(l.s)), junk = out[1].find(l => /yaw Xe/.test(l.s));
  assert.equal(note.label, 'footnote');
  assert.notEqual(junk.label, 'heading');
  assert.ok(!read([out[1]]).some(l => /Free Press|yaw Xe/.test(l.s)));
});
