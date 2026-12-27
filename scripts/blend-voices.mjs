// Adds Cheepify's own voices to Kokoro's voices.bin. A blend is a weighted average of two voices'
// style vectors; it takes the place of a voice the app doesn't use (the Chinese ones).
//   node scripts/blend-voices.mjs voices.bin
import fs from 'node:fs';
const SIZE = 510 * 256;   // float32 per voice
const BLENDS = [
  { slot: 45, mix: [[3, 0.6], [2, 0.4]] },     // Hazel: Heart and Bella
  { slot: 47, mix: [[16, 0.6], [14, 0.4]] },   // Miles: Michael and Fenrir
];
const file = process.argv[2], b = fs.readFileSync(file);
const v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
if (v.length !== 54 * SIZE) throw new Error('unexpected size for ' + file);
for (const { slot, mix } of BLENDS) for (let i = 0; i < SIZE; i++) v[slot * SIZE + i] = mix.reduce((s, [sid, w]) => s + w * v[sid * SIZE + i], 0);
fs.writeFileSync(file, Buffer.from(v.buffer));
console.log(BLENDS.length + ' blended voices added');
