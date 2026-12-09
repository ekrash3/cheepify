// Builds app/data/words.bin: a Bloom filter of English words for the OCR cleanup in
// app/js/ocr-fix.js ("is this a real word?"). Source: the web2 word list that ships with macOS
// and the BSDs (Webster's Second International, 1934; copyright lapsed). Lowercase entries only,
// so proper names are left out. About 1 in 100 non-words tests as a word; that only means an
// OCR error is left as it is.
//   node scripts/build-words.mjs [/usr/share/dict/words]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bloomParams, bloomAdd } from '../app/js/ocr-fix.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2] || '/usr/share/dict/words';
const words = [...new Set(fs.readFileSync(src, 'utf8').split('\n').map(w => w.trim()).filter(w => /^[a-z]{2,24}$/.test(w)))];
const { m, k } = bloomParams(words.length, 0.01);
const bits = new Uint8Array(Math.ceil(m / 8));
for (const w of words) bloomAdd(bits, m, k, w);
// Header: "CHW1", bit count, hash count (little-endian uint32s), then the bits.
const head = new Uint8Array(12);
new TextEncoder().encodeInto('CHW1', head);
const dv = new DataView(head.buffer);
dv.setUint32(4, m, true); dv.setUint32(8, k, true);
const out = path.join(ROOT, 'app', 'data', 'words.bin');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([head, bits]));
console.log(`${words.length} words -> ${path.relative(ROOT, out)} (${Math.round((bits.length + 12) / 1024)} KB, ${k} hashes)`);
