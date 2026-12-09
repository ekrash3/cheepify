import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishParas, toReading, skip, DEFAULT_CLEANUP, clean, CHAPTER, head } from '../app/js/text.js';

const O = DEFAULT_CLEANUP;
const read = ps => toReading('t', finishParas(ps, O));

test('decimals and thousands are not taken for footnote numbers', () => {
  assert.equal(clean('Revenue was 35.4 and 1,234 units, up 2.5%.', O), 'Revenue was 35.4 and 1,234 units, up 2.5%.');
  assert.equal(clean('See doi:10.1515/abc for more.', O), 'See doi:10.1515/abc for more.');
});

test('citations and footnote numbers become inline skips at the right offsets', () => {
  const r = read(['Strategy matters (Porter, 1996). Units sold were up.12 Next sentence here.']);
  assert.deepEqual(r.paras, [['Strategy matters.', 'Units sold were up.', 'Next sentence here.']]);
  assert.deepEqual(r.skips, [
    { at: 0, off: 16, kind: 'cite', text: ' (Porter, 1996)' },
    { at: 1, off: 19, kind: 'footnum', text: '12' },
  ]);
  // Putting each skip back gives the original text.
  const s = r.paras[0][0];
  assert.equal(s.slice(0, 16) + r.skips[0].text + s.slice(16), 'Strategy matters (Porter, 1996).');
  // "1,234.12" could be a decimal, so it is left alone.
  assert.equal(read(['Units sold were 1,234.12 last year.']).skips.length, 0);
});

test('block skips sit before the sentence they precede and are not read', () => {
  const r = read(['First paragraph here.', skip('table', 'A 1 2 3'), skip('caption', 'Figure 1. A chart'), 'Second paragraph here.']);
  assert.equal(r.n, 2);
  assert.deepEqual(r.skips.map(s => [s.at, s.kind]), [[1, 'table'], [1, 'caption']]);
});

test('a skip kind whose option is off is read as ordinary text', () => {
  const r = toReading('t', finishParas(['Body text here.', skip('table', 'A 1 2 3')], { ...O, tables: false }));
  assert.equal(r.n, 2);
  assert.equal(r.skips.length, 0);
});

test('a references section is skipped up to the next chapter, not to the end', () => {
  const ps = ['One.', 'Two.', 'Three.', 'Four.', 'Notes', '1. Smith 2001.', '2. Jones 2002.', CHAPTER, head('Appendix A'), 'Appendix text is read.'];
  const r = read(ps);
  assert.deepEqual(r.paras.flat(), ['One.', 'Two.', 'Three.', 'Four.', 'Appendix text is read.']);
  assert.equal(r.skips.length, 1);
  assert.equal(r.skips[0].kind, 'references');
  assert.equal(r.skips[0].at, 4);
});

test('a sentence that is only a citation is dropped and its skip moves on', () => {
  const r = read(['Claim one is true. (Smith, 2001) Claim two follows.']);
  assert.ok(r.paras.flat().every(s => /Claim/.test(s)));
  assert.equal(r.skips[0].kind, 'cite');
});

import { includeSkips } from '../app/js/text.js';

test('including an inline citation puts the original text back', () => {
  const r = read(['Strategy matters (Porter, 1996). It is about choices (Porter, 1996; Rivkin, 2000).']);
  const all = includeSkips(r, r.skips.map((_, k) => k));
  assert.deepEqual(all.paras.flat(), ['Strategy matters (Porter, 1996).', 'It is about choices (Porter, 1996; Rivkin, 2000).']);
  assert.equal(all.skips.length, 0);
  assert.equal(all.shift(1), 1);
});

test('two inline skips in one sentence, included one at a time, keep their offsets', () => {
  const r = read(['A claim (Smith, 2001) and another (Jones, 2002) here.']);
  const one = includeSkips(r, [0]);
  assert.equal(one.paras[0][0], 'A claim (Smith, 2001) and another here.');
  const two = includeSkips({ ...one, skips: one.skips }, [0]);
  assert.equal(two.paras[0][0], 'A claim (Smith, 2001) and another (Jones, 2002) here.');
});

test('including a block shifts later sentences, skips, outline and chapters', () => {
  const ps = ['Intro one. Intro two.', skip('table', 'Row A. Row B. Row C.'), head('Section'), 'Body one.', skip('caption', 'Figure 1. Chart.'), 'Body two.'];
  const r = read(ps);
  assert.equal(r.n, 4);
  const t = r.skips.findIndex(s => s.kind === 'table');
  const out = includeSkips(r, [t]);
  assert.deepEqual(out.paras.map(p => p.length), [2, 3, 1, 1]);
  assert.equal(out.n, 7);
  assert.equal(out.shift(1), 1);   // before the table
  assert.equal(out.shift(2), 5);   // "Body one." moved past the 3 new sentences
  assert.deepEqual(out.skips.map(s => [s.kind, s.at]), [['caption', 6]]);
  // The table came before the heading in the source, so the section still starts at "Body one."
  assert.equal(out.outline.find(o => o.title === 'Section').sentence, 5);
});

test('several blocks at once, including two at the same place, keep their order', () => {
  const r = read(['Before.', skip('table', 'T one.'), skip('caption', 'C one.'), 'After.']);
  const out = includeSkips(r, [0, 1]);
  assert.deepEqual(out.paras.flat(), ['Before.', 'T one.', 'C one.', 'After.']);
  assert.equal(out.shift(1), 3);
});

test('a run of bibliography entries late in a page is a references section', () => {
  const body = [...Array(8)].map((_, k) => `Body paragraph ${k} says something useful.`);
  const refs = ['↑ Porter, M. (1979). How competitive forces shape strategy. Harvard Business Review. 57 (2): 137–145.', '↑ Smith, J. (2001). A book. Oxford University Press. ISBN 978-0-19.', 'Jones, K. et al. (2010). Journal of Things. doi:10.1/abc.'];
  const r = read([...body, ...refs]);
  assert.equal(r.n, 8);
  assert.deepEqual(r.skips.map(s => s.kind), ['references']);
});

test('excludeSentences: skipped sentences become a block that includeSkips puts back', async () => {
  const { excludeSentences, includeSkips, likeSentences } = await import('../app/js/text.js');
  const r = { paras: [['Page 1 of 9', 'Alpha one.', 'Alpha two.'], ['Page 2 of 9', 'Beta one.']], skips: [{ at: 4, kind: 'footnote', text: 'A note.' }], outline: [{ title: 'B', level: 1, sentence: 4 }], chapters: [4] };
  const like = likeSentences(r.paras.flat(), 0);
  assert.deepEqual(like, [0, 3]);
  const x = excludeSentences(r, like);
  assert.deepEqual(x.paras, [['Alpha one.', 'Alpha two.'], ['Beta one.']]);
  assert.equal(x.n, 3);
  assert.deepEqual(x.skips.filter(s => s.kind === 'manual').map(s => [s.at, s.text]), [[0, 'Page 1 of 9'], [2, 'Page 2 of 9']]);
  assert.equal(x.skips.find(s => s.kind === 'footnote').at, 2);
  assert.deepEqual(x.outline, [{ title: 'B', level: 1, sentence: 2 }]);
  assert.deepEqual(x.chapters, [2]);
  assert.equal(x.shift(4), 2); assert.equal(x.shift(0), 0); assert.equal(x.shift(1), 0);
  const back = includeSkips({ paras: x.paras, skips: x.skips, outline: x.outline, chapters: x.chapters }, x.skips.map((s, k) => s.kind === 'manual' ? k : -1).filter(k => k >= 0));
  assert.deepEqual(back.paras.flat(), r.paras.flat());
  assert.deepEqual(back.chapters, [4], 'the chapter still starts at its heading');
  assert.equal(back.outline[0].sentence, 4);
});

test('the inferred outline leaves out table titles and table cells', async () => {
  const { inferOutline } = await import('../app/js/text.js');
  const o = inferOutline([['Defining the Objectives'], ['Body text here.', 'More body.'], ['Table 2: Five Dimensions of Quality'], ['1'], ['Measurements'], ['More body.']]);
  assert.deepEqual(o.map(x => x.title), ['Defining the Objectives', 'Measurements']);
});
