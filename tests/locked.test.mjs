import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRange, estimate, sentenceAt, timeOf, pauseAfter, polish, batches, splitParts } from '../app/js/locked.js';

const words = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10]; // 100 words

test('planRange: rest of chapter, minutes, and the sleep stop point', () => {
  assert.deepEqual(planRange({ words, cur: 2, mode: 'chapter', chapters: [0, 5, 8] }), { a: 2, b: 5 });
  assert.deepEqual(planRange({ words, cur: 8, mode: 'chapter', chapters: [0, 5, 8] }), { a: 8, b: 10 });
  // 175 words a minute: 0.2 min is 35 words, so 4 sentences of 10 words.
  assert.deepEqual(planRange({ words, cur: 0, mode: 'minutes', minutes: 0.2 }), { a: 0, b: 4 });
  assert.deepEqual(planRange({ words, cur: 0, mode: 'minutes', minutes: 60 }), { a: 0, b: 10 });
  assert.deepEqual(planRange({ words, cur: 0, mode: 'minutes', minutes: 60, stopAt: 3 }), { a: 0, b: 3 });
  assert.deepEqual(planRange({ words, cur: 9, mode: 'minutes', minutes: 0.001 }), { a: 9, b: 10 });
});

test('estimate and timing lookups', () => {
  const e = estimate(words, 0, 10, 0.5);
  assert.ok(Math.abs(e.audioSec - 100 / 175 * 60) < 1e-9);
  assert.ok(Math.abs(e.prepSec - e.audioSec * 0.55) < 1e-9);
  const map = [{ i: 4, t: 0 }, { i: 5, t: 2.5 }, { i: 6, t: 5 }];
  assert.equal(sentenceAt(map, 0), 4); assert.equal(sentenceAt(map, 2.49), 4); assert.equal(sentenceAt(map, 2.5), 5); assert.equal(sentenceAt(map, 99), 6);
  assert.equal(timeOf(map, 5), 2.5); assert.equal(timeOf(map, 9), null);
});

test('pauses follow punctuation; paragraphs pause longest', () => {
  assert.ok(pauseAfter('A list:', false) > pauseAfter('A sentence.', false));
  assert.ok(pauseAfter('A sentence.', false) > pauseAfter('and then,', false));
  assert.ok(pauseAfter('End.', true) > pauseAfter('A list:', false));
});

test('polish: quiet and loud sentences come out at the same loudness, no clipping, faded ends', () => {
  const tone = (amp, n = 24000) => Float32Array.from({ length: n }, (_, k) => amp * Math.sin(k / 5));
  const rms = y => Math.sqrt(y.reduce((s, v) => s + v * v, 0) / y.length);
  const q = polish(tone(0.05), 24000), l = polish(tone(0.4), 24000);
  assert.ok(Math.abs(20 * Math.log10(rms(q) / rms(l))) < 1, 'loudness differs');
  assert.ok(Math.max(...l.map(Math.abs)) <= 1);
  assert.equal(q[0], 0);
});

test('batches: short sentences together, long ones alone, never across a paragraph', () => {
  const SP = ['Short one.', 'Short two.', 'Short three.', 'Short four.', 'x'.repeat(120), 'Tail.'];
  assert.deepEqual(batches(SP, 0, 6, new Set([5])), [[0, 1, 2], [3], [4], [5]]);
  assert.deepEqual(batches(SP, 0, 3, new Set([0])), [[0], [1, 2]]);
});

test('splitParts finds the pause between sentences', () => {
  const sr = 24000, tone = n => Float32Array.from({ length: n }, (_, k) => 0.3 * Math.sin(k / 3));
  const a = new Float32Array(sr * 2.2);
  a.set(tone(sr * 1.0), 0);            // first sentence: 0 to 1.0 s
  a.set(tone(sr * 1.0), sr * 1.2);     // pause 1.0-1.2 s, then the second
  const [first, second] = splitParts(a, sr, ['Hello there friend.', 'Second one here.']);
  assert.ok(first > sr * 1.0 && first < sr * 1.2, 'cut at ' + first / sr);
  assert.equal(first + second, a.length);
});
