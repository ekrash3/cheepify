// Halves an ONNX model's size without changing how it sounds: large float32 weights are stored as
// float16, each followed by a Cast back to float32, which ONNX Runtime does once at load.
//   node scripts/half-model.mjs in.onnx out.onnx
// Edits the protobuf directly, so it needs no Python or packages.
import fs from 'node:fs';
const [src, dst] = process.argv.slice(2);
const B = fs.readFileSync(src);
const varint = (b, p) => { let v = 0, m = 1; for (;;) { const x = b[p++]; v += (x & 127) * m; if (x < 128) return [v, p]; m *= 128; } };
const enc = v => { const o = []; do { const x = v % 128; v = Math.floor(v / 128); o.push(v ? x + 128 : x); } while (v); return Buffer.from(o); };
const lenField = (n, b) => Buffer.concat([enc(n * 8 + 2), enc(b.length), b]);
const intField = (n, v) => Buffer.concat([enc(n * 8), enc(v)]);
// The fields of one message: number, raw bytes (tag included), and the payload or value.
function* fields(b) {
  for (let p = 0; p < b.length;) {
    const at = p; let t, v, data; [t, p] = varint(b, p);
    const wire = t & 7, n = Math.floor(t / 8);
    if (wire === 0) [v, p] = varint(b, p);
    else if (wire === 2) { let l; [l, p] = varint(b, p); data = b.subarray(p, p + l); p += l; }
    else if (wire === 5) p += 4;
    else if (wire === 1) p += 8;
    else throw new Error('unexpected protobuf wire type ' + wire);
    yield { n, raw: b.subarray(at, p), v, data };
  }
}
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function half(x) {   // round to nearest, ties to even
  f32[0] = x; const b = u32[0], s = (b >>> 16) & 0x8000, e = (b >>> 23) & 255, m = b & 0x7fffff;
  if (e === 0) return s;
  let E = e - 112, M = m;
  if (E >= 31) throw new Error('weight out of range');
  let shift = 13;
  if (E <= 0) { if (E < -10) return s; M |= 0x800000; shift = 14 - E; E = 0; }
  const q = M >>> shift, r = M & ((1 << shift) - 1), h = 1 << (shift - 1);
  return s + (E << 10) + q + (r > h || (r === h && q & 1) ? 1 : 0);
}
const FLOAT = 1, FLOAT16 = 10;   // TensorProto.DataType
let count = 0;
function graph(g) {
  const casts = [], rest = [];
  for (const f of fields(g)) {
    if (f.n !== 5) { rest.push(f.raw); continue; }   // 5: initializer
    let type, name, raw; const dims = [];
    for (const t of fields(f.data)) { if (t.n === 1) dims.push(t.raw); if (t.n === 2) type = t.v; if (t.n === 8) name = t.data.toString(); if (t.n === 9) raw = t.data; }
    if (type !== FLOAT || !raw || raw.length < 1024) { rest.push(f.raw); continue; }
    const n = raw.length / 4, out = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) out.writeUInt16LE(half(raw.readFloatLE(i * 4)), i * 2);
    const hn = Buffer.from(name + '_half');
    rest.push(lenField(5, Buffer.concat([...dims, intField(2, FLOAT16), lenField(8, hn), lenField(9, out)])));
    const to = Buffer.concat([lenField(1, Buffer.from('to')), intField(3, FLOAT), intField(20, 2)]);   // attribute: name, i, type INT
    casts.push(lenField(1, Buffer.concat([lenField(1, hn), lenField(2, Buffer.from(name)), lenField(3, Buffer.from(name + '_cast')), lenField(4, Buffer.from('Cast')), lenField(5, to)])));
    count++;
  }
  return Buffer.concat([...casts, ...rest]);
}
const parts = [];
for (const f of fields(B)) parts.push(f.n === 7 ? lenField(7, graph(f.data)) : f.raw);
if (!count) throw new Error('no weights found in ' + src);
fs.writeFileSync(dst, Buffer.concat(parts));
console.log(`${count} weights halved: ${(B.length / 1e6).toFixed(0)} MB -> ${(fs.statSync(dst).size / 1e6).toFixed(0)} MB`);
