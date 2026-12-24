import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutPage, findGutter } from '../app/js/pdf-layout.js';

// Synthetic page builder: words laid out left to right from x on baseline y.
const words = (text, x, y, h = 10, extra = {}) => {
  const out = [];
  for (const w of text.split(' ')) { const width = w.length * h * 0.5; out.push({ s: w, x, y, w: width, h, rot: false, font: 'f', ...extra }); x += width + h * 0.25; }
  return out;
};
const col = (prefix, n, x, top) => Array.from({ length: n }, (_, k) => words(`${prefix} line ${k + 1} of the column text`, x, top - k * 13)).flat();

test('two columns are read left column first, then right', () => {
  // Content stream interleaves the columns row by row, as some PDFs do.
  const L = col('left', 10, 50, 700), R = col('right', 10, 320, 700);
  const items = [];
  for (let k = 0; k < 10; k++) items.push(...L.filter(i => i.y === 700 - k * 13), ...R.filter(i => i.y === 700 - k * 13));
  const { lines, columns } = layoutPage(items, { width: 612 });
  assert.equal(columns, 2);
  assert.deepEqual(lines.map(l => l.s.split(' ')[0] + l.s.split(' ')[2]), [...Array(10)].map((_, k) => 'left' + (k + 1)).concat([...Array(10)].map((_, k) => 'right' + (k + 1))));
  assert.ok(lines[0].top && lines[10].top && !lines[1].top);
});

test('a full-width title and a full-width figure split the page into bands', () => {
  const items = [
    ...words('A Title That Spans Both Columns Of The Whole Page Easily', 60, 760, 18),
    ...col('a', 6, 50, 700), ...col('b', 6, 320, 700),
    ...words('Figure 1. A wide caption that runs across both of the columns here', 60, 600),
    ...col('c', 6, 50, 560), ...col('d', 6, 320, 560),
  ];
  const { lines } = layoutPage(items, { width: 612 });
  const first = lines.map(l => l.s.split(' ')[0]);
  const order = first.filter((x, i) => x !== first[i - 1]);
  assert.deepEqual(order, ['A', 'a', 'b', 'Figure', 'c', 'd']);
});

test('single column pages keep top-to-bottom order and count table cells', () => {
  const items = [
    ...words('Revenue', 50, 500), ...words('1,234.5', 250, 500), ...words('2,345.6', 350, 500), ...words('3,456.7', 450, 500),
    ...words('Some ordinary body text that runs across the page from margin to margin', 50, 480),
  ];
  const { lines, columns } = layoutPage(items, { width: 612 });
  assert.equal(columns, 1);
  assert.equal(lines[0].cells, 4);
  assert.equal(lines[1].cells, 1);
});

test('rotated margin text is set aside', () => {
  const items = [...col('body', 12, 50, 700), { s: 'ALL RIGHTS RESERVED', x: 20, y: 300, w: 80, h: 6, rot: true, font: 'f' }];
  const r = layoutPage(items, { width: 612 });
  assert.equal(r.margin, 'ALL RIGHTS RESERVED');
  assert.ok(!r.lines.some(l => /RESERVED/.test(l.s)));
});

test('no gutter for a single column with a ragged right edge', () => {
  const items = col('only', 20, 50, 700);
  assert.equal(findGutter(layoutPage(items, { width: 612 }).lines, 612), null);
});

import { classifyLines, stripLineNumbers, isEquation } from '../app/js/pdf-layout.js';
const L = (s, y, h = 10, extra = {}) => ({ s, x: 50, end: 50 + s.length * 5, y, h, cells: 1, cellXs: [50], font: 'f', ...extra });

test('small notes at the foot of a page are footnotes', () => {
  const page = [...Array(20)].map((_, k) => L(`Body text line number ${k} that runs along the page normally`, 700 - k * 13));
  page.push(L('1 Smith, The Book of Things, 2001, p. 4. A longer note follows here.', 120, 8), L('continued note text on another line', 110, 8));
  classifyLines([page]);
  assert.deepEqual(page.slice(-2).map(x => x.kind), ['footnote', 'footnote']);
  assert.ok(page.slice(0, 20).every(x => !x.kind));
});

test('captions start fresh; a sentence that wraps onto "Exhibit 11 for" is not one', () => {
  const page = [L('This is a body sentence that ends here.', 500), L('Figure 3. Adoption over time', 480), L('The receptionist pointed (see', 440), L('Exhibit 11 for an example of the layout). She then', 427)];
  classifyLines([page]);
  assert.equal(page[1].kind, 'caption');
  assert.equal(page[3].kind, undefined);
});

test('aligned rows are a table; justified prose with wide gaps is not', () => {
  const row = (s, y) => L(s, y, 10, { cells: 4, cellXs: [50, 200, 300, 400] });
  const table = [row('Revenue 1.0 2.0 3.0', 500), row('Costs 0.5 0.6 0.7', 487), row('Profit 0.5 1.4 2.3', 474)];
  const prose = [L('the company had grown in an ex- panding market', 400, 10, { cells: 3, cellXs: [50, 170, 260] }), L('and its managers wanted to keep that going', 387, 10, { cells: 3, cellXs: [50, 120, 330] })];
  classifyLines([[...table, ...prose]]);
  assert.deepEqual(table.map(x => x.kind), ['table', 'table', 'table']);
  assert.deepEqual(prose.map(x => x.kind), [undefined, undefined]);
});

test('equations', () => {
  assert.ok(isEquation({ s: 'Q* = √(2DS / H)', font: 'f' }));
  assert.ok(isEquation({ s: 'x + y = z', font: 'CMMI10' }));
  assert.ok(!isEquation({ s: 'Profit = revenue minus costs, as the text explains in some detail.', font: 'f' }));
});

test('line numbers in the margin are removed', () => {
  const items = [];
  for (let k = 0; k < 10; k++) {
    items.push({ s: String(k + 1), x: 20, y: 700 - k * 13, w: 8, h: 10, rot: false, font: 'f' });
    items.push({ s: `Body text of line ${k + 1} in a numbered draft`, x: 60, y: 700 - k * 13, w: 220, h: 10, rot: false, font: 'f' });
  }
  const r = stripLineNumbers(items);
  assert.equal(r.text, '1 2 3 4 5 6 7 8 9 10');
  assert.equal(r.items.length, 10);
});

test('recognized lines become layout items in page units, baseline up', async () => {
  const { ocrToItems } = await import('../app/js/importers.js');
  const [a, b] = ocrToItems([{ s: 'Top line', x: 0.1, y: 0.1, w: 0.5, h: 0.02 }, { s: 'Below', x: 0.1, y: 0.5, w: 0.2, h: 0.02 }, { s: ' ', x: 0, y: 0, w: 0, h: 0 }], 600, 800);
  assert.equal(a.x, 60); assert.equal(a.w, 300); assert.ok(a.y > b.y); assert.ok(Math.abs(a.h - 12.8) < 0.01); assert.equal(a.rot, false);
});
