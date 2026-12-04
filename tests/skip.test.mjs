import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skipTarget } from '../app/js/text.js';

// Ten-word sentences: 15 s at 175 wpm is about 44 words, so about four sentences.
const cum = Array.from({ length: 21 }, (_, i) => i * 10);
test('15 s skips land on the sentence about 15 seconds away, scaled by speed', () => {
  assert.equal(skipTarget(cum, 10, 1), 14);
  assert.equal(skipTarget(cum, 10, -1), 6);
  assert.equal(skipTarget(cum, 10, 1, 15, 2), 19);   // twice as fast: twice as many words
  assert.equal(skipTarget(cum, 18, 1), 19);           // clamped to the last sentence
  assert.equal(skipTarget(cum, 1, -1), 0);
});
test('never less than one sentence, even past a very long one', () => {
  const long = [0, 200, 210, 220];
  assert.equal(skipTarget(long, 0, 1), 1);
  assert.equal(skipTarget(long, 1, -1), 0);
  assert.equal(skipTarget(long, 2, -1), 1);
});
