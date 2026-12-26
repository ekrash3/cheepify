import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, pieces, sectionsOf, parseTurns, lengthsFor, targetWords, summaryParas, altSentences } from '../app/js/summary.js';
import { toReading, head } from '../app/js/text.js';

const wc = t => t.split(/\s+/).filter(Boolean).length;
const sent = (n, tag) => `The ${tag} point ${n} says that firms compete on cost and on difference in many markets today.`;
const reading = (sections, per) => {
  const paras = [], outline = []; let n = 0;
  for (let s = 0; s < sections; s++) {
    outline.push({ title: `Section ${s + 1}`, level: 1, sentence: n });
    for (let p = 0; p < per; p++) { paras.push([sent(p, 's' + s), sent(p + 0.5, 's' + s)]); n += 2; }
  }
  return { paras, outline, title: 'Strategy' };
};
// A stand-in model that writes about the length asked for, in labelled turns when asked to.
const fake = (over = {}) => {
  const calls = [];
  const ask = async q => {
    calls.push(q);
    if (over.fail) { const r = over.fail(q, calls.length); if (r !== undefined) return r; }
    const n = Math.max(1, Math.round(q.words / 10)), line = 'Firms win by cost or by being different here.';
    if (!/"A:" or "B:"/.test(q.instructions)) return Array(n).fill(line).join(' ');
    const out = [];
    for (let i = 0; i < n; i += 3) out.push(`${out.length % 2 ? 'B' : 'A'}: ${Array(Math.min(3, n - i)).fill(line).join(' ')}`);
    return out.join('\n');
  };
  return { ask, calls };
};

test('each length lands near its target, for an article and for a book', async () => {
  for (const [sections, per] of [[6, 25], [12, 40], [30, 110]]) {
    const r = reading(sections, per), words = wc(r.paras.flat().join(' '));
    for (const minutes of lengthsFor(words)) {
      const { ask, calls } = fake();
      const out = await summarize({ ...r, minutes }, ask);
      const off = out.words / targetWords(minutes);
      assert.ok(off > 0.7 && off < 1.3, `${words} words, ${minutes} min: ${out.words} words`);
      assert.equal(out.left, 0);
      assert.ok(calls.every(q => wc(q.prompt) < 1500), 'every request fits the model');
      assert.ok(out.turns.some(t => t.who === 'A') && out.turns.some(t => t.who === 'B'), 'two voices');
    }
  }
});

test('only lengths clearly shorter than the reading are offered', () => {
  assert.deepEqual(lengthsFor(900), []);
  assert.deepEqual(lengthsFor(1500), [5]);
  assert.deepEqual(lengthsFor(3000), [5, 10]);
  assert.deepEqual(lengthsFor(9000), [5, 10, 20]);
});

test('pieces keep every word, in order, and fit', () => {
  const r = reading(5, 60), ps = pieces(sectionsOf(r.paras, r.outline), 400);
  assert.ok(ps.every(p => p.words <= 400));
  assert.equal(ps.map(p => p.text).join(' ').replace(/\s+/g, ' '), r.paras.flat().join(' '));
  assert.ok(pieces([{ title: '', text: 'word '.repeat(3000).trim() }], 500).every(p => p.words <= 500), 'text with no sentence ends');
});

test('turns: labels, bold labels, wrapped lines, and no labels at all', () => {
  assert.deepEqual(parseTurns('**A:** First point.\nmore of it.\n\nB: Why?\nB: Really?'), [{ who: 'A', text: 'First point. more of it.' }, { who: 'B', text: 'Why? Really?' }]);
  assert.deepEqual(parseTurns('One.\n\nTwo.\n\nThree.').map(t => t.who), ['A', 'B', 'A']);
  assert.deepEqual(parseTurns('A: "Quoted."').map(t => t.text), ['Quoted.']);
  assert.deepEqual(parseTurns('A plan is a choice.').map(t => t.text), ['A plan is a choice.']);
});

test('a part too long for the model is halved and still summarized', async () => {
  const r = reading(1, 60);
  let threw = 0;
  const { ask } = fake({ fail: q => { if (wc(q.prompt) > 800) { threw++; throw Object.assign(new Error('long'), { code: 'CONTEXT' }); } } });
  const out = await summarize({ ...r, minutes: 5 }, ask);
  assert.ok(threw > 0 && out.words > 400 && out.left === 0);
});

test('a refused part is tried again, then left out and counted', async () => {
  const r = reading(6, 25);
  const { ask } = fake({ fail: q => /from the section "Section 2"/.test(q.prompt) ? "I'm sorry, but I can't help with that." : undefined });
  const out = await summarize({ ...r, minutes: 10 }, ask);
  assert.ok(out.left >= 1);
  assert.ok(!out.turns.some(t => /sorry/i.test(t.text)));
  await assert.rejects(summarize({ ...r, minutes: 5 }, async () => 'Sorry, I can’t help with that.'), /wouldn't summarize/);
});

test('other failures stop the summary', async () => {
  await assert.rejects(summarize({ ...reading(4, 25), minutes: 5 }, async () => { throw new Error('cancelled'); }), /cancelled/);
});

test('an answer cut off by the cap ends at a full sentence', async () => {
  const out = await summarize({ ...reading(3, 25), minutes: 5 }, async () => 'A: Cost matters. Difference matters too.\nB: So a firm has to choose. And then it');
  assert.ok(out.turns.every(t => /[.?!]$/.test(t.text)));
});

test('saved: a notice first, headings in the outline, and the second voice on B turns only', () => {
  const { paras, who } = summaryParas({ turns: [{ who: 'A', text: 'One. Two.', title: 'Part one' }, { who: 'B', text: 'Three? Four.' }, { who: 'A', text: 'Five.' }] }, 'My "book"', 10, head);
  const r = toReading('t', paras), S = r.paras.flat();
  assert.match(S[0], /10 minute summary/);
  assert.equal(r.outline[0].title, 'Part one');
  assert.deepEqual(altSentences(r.paras, who).map(i => S[i]), ['Three?', 'Four.']);
});
