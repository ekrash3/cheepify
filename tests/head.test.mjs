import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headOf } from '../app/js/speech.js';

test('a long first sentence starts with a short head, cut at a comma or a space', () => {
  assert.equal(headOf('A short sentence stays whole.'), null);
  const [h, rest] = headOf('Strategy is about combining activities so that they fit and reinforce each other, which locks out imitators.');
  assert.ok(h.length <= 50 && h.length >= 15, h);
  assert.equal(h + ' ' + rest, 'Strategy is about combining activities so that they fit and reinforce each other, which locks out imitators.');
  assert.deepEqual(headOf('In the beginning, the firm sold only shoes and then branched out into many other things.'), ['In the beginning, the firm sold only shoes', 'and then branched out into many other things.']);
});
