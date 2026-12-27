import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mix, trim, endsSentence } from '../app/js/voice-mix.js';

// A voice-like buzz: a 120 Hz fundamental with falling harmonics, in 0.3 s syllables.
const buzz = (amp, n = 48000) => Float32Array.from({ length: n }, (_, i) => {
  const t = i / 24000, on = Math.sin(Math.PI * ((t % 0.4) / 0.3)) * (t % 0.4 < 0.3);
  let v = 0; for (let h = 1; h < 30; h++) v += Math.sin(2 * Math.PI * 120 * h * t) / h;
  return amp * on * v;
});
const rms = y => Math.sqrt(y.reduce((s, v) => s + v * v, 0) / y.length), dB = v => 20 * Math.log10(v);

test('quiet and loud speech come out at one level, never clip, and start and end at zero', () => {
  const q = mix(buzz(0.05)), l = mix(buzz(0.3));
  assert.ok(Math.abs(dB(rms(q) / rms(l))) < 1);
  for (const y of [q, l]) { assert.ok(y.every(v => Number.isFinite(v) && Math.abs(v) <= 0.9)); assert.equal(Math.abs(y[0]), 0); assert.equal(Math.abs(y.at(-1)), 0); }
});
test('the room rings on after a whole sentence only', () => {
  const x = buzz(0.2);
  assert.equal(mix(x).length, x.length);
  const y = mix(x, 24000, { tail: true });
  assert.equal(y.length, x.length + 5280);
  assert.ok(rms(y.subarray(x.length, x.length + 1200)) > 1e-5);
  assert.ok(endsSentence('He said "yes."') && !endsSentence('and then,'));
});
test('silence and scraps pass through', () => { assert.equal(rms(mix(new Float32Array(2400))), 0); assert.equal(mix(new Float32Array(10)).length, 10); });
test('the voice table and settings match the iPhone app', () => {
  const sw = fs.readFileSync(new URL('../ios/App/App/VoicePolish.swift', import.meta.url), 'utf8'), js = fs.readFileSync(new URL('../app/js/voice-mix.js', import.meta.url), 'utf8');
  const ids = { af_bella: 2, af_heart: 3, af_nicole: 6, af_sarah: 9, am_eric: 13, am_fenrir: 14, am_michael: 16, am_puck: 18, bf_emma: 21, bf_isabella: 22, bm_fable: 25, bm_george: 26, af_hazel: 45, am_miles: 47 };
  for (const [k, sid] of Object.entries(ids)) assert.equal(new RegExp(`${k}: \\[(.*?)\\]`).exec(js)[1], new RegExp(`^ +${sid}: \\[(.*?)\\]`, 'm').exec(sw)[1], k);
});
test('silence around a sentence is cut to a breath, the speech is kept whole', () => {
  const s = buzz(0.2, 24000), x = new Float32Array(24000 * 2); x.set(s, 12000);
  const y = trim(x, 24000);
  assert.ok(y.length < 24000 + 24000 * 0.2 && y.length > 24000 * 0.65, String(y.length));
  assert.ok(Math.abs(dB(y.reduce((a, v) => a + v * v, 0) / s.reduce((a, v) => a + v * v, 0))) < 0.05);
});
