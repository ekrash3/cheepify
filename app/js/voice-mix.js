// The mix every natural voice goes through, the same as VoicePolish.swift in the iPhone app (keep
// the two in step: tests/voice-mix.test.mjs checks the numbers): this voice's own tone corrected,
// harshness and "s" sounds held down only when they appear, light compression in stages, warmth,
// bass harmonics for small speakers, a small quiet room, an even level. No DOM.
const TARGET = -17, CEILING = 0.89, TAIL = 0.22, ROOM = 0.13;

// EQ per voice in dB at 200, 500, 1000, 2000, 3200 and 5600 Hz, then a shelf from 7.5 kHz up.
const VOICE = {
  af_bella: [-1.5, 0.1, 0.3, 3.0, 2.5, -0.4, -4.1],
  af_heart: [-1.5, 1.0, -0.9, 0.4, 0.6, -0.4, -3.6],
  af_nicole: [-1.5, 1.4, -0.7, -1.9, -4, -4, -4.3],
  af_sarah: [-1.2, -0.3, 0.6, -0.1, -1.1, -1.4, -2.1],
  am_eric: [-1.5, 0.4, -0.7, -1.9, -2.3, -1.5, 0],
  am_fenrir: [0.1, 0.7, -0.3, -0.9, 0.0, 1.0, 0],
  am_michael: [0.8, 0.0, 0.0, 1.4, -1.8, -3.6, 0],
  am_puck: [-0.8, 0.3, -0.2, 0.9, 1.2, -0.5, -2.2],
  bf_emma: [-1.2, -1.6, 0.1, -2.5, -3.3, -2.4, -5.3],
  bf_isabella: [-1.5, 0.7, -0.9, -0.6, -1.5, -0.4, -6],
  bm_fable: [-1.3, 0.8, -1.3, -0.4, -1.6, -4, -6],
  bm_george: [-1.5, 0.6, -0.0, -1.0, -2.4, -3.4, -0.5],
  af_hazel: [-1.5, 0.6, -0.4, 1.4, 1.4, -0.4, -3.8],
  am_miles: [0.5, 0.3, -0.1, 0.5, -1.1, -1.8, 0],
};
const lin = d => Math.pow(10, d / 20), db = v => 20 * Math.log10(Math.max(v, 1e-6));

function biquad(x, [b0, b1, b2, a0, a1, a2]) {
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; x[i] = y; }
}
const wa = (f, q, sr) => { const w = 2 * Math.PI * f / sr; return [Math.cos(w), Math.sin(w) / (2 * q)]; };
const highPass = (f, sr) => { const [c, a] = wa(f, 0.7, sr); return [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a]; };
const lowPass = (f, sr) => { const [c, a] = wa(f, 0.7, sr); return [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a]; };
const peak = (f, d, q, sr) => { const [c, a] = wa(f, q, sr), A = Math.pow(10, d / 40); return [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A]; };
const shelf = (f, d, sr, h) => {   // h: 1 low shelf, -1 high shelf
  const [c0, a] = wa(f, 0.707, sr), c = c0 * h, A = Math.pow(10, d / 40), s = 2 * Math.sqrt(A) * a;
  return [A * ((A + 1) - (A - 1) * c + s), h * 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - s), (A + 1) + (A - 1) * c + s, h * -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - s];
};

// Gain that brings the speech (10 ms frames above the floor) to a level; 0 when there is none.
function gainTo(x, target, floor) {
  let sum = 0, n = 0;
  for (let s = 0; s < x.length - 240; s += 240) {
    let e = 0;
    for (let i = s; i < s + 240; i++) e += x[i] * x[i];
    if (e / 240 > floor * floor) { sum += e; n += 240; }
  }
  return n ? Math.min(lin(target) / Math.sqrt(sum / n), 12) : 0;
}
// Turns down one band, and only while it is strong for the voice around it.
function tame(x, lo, hi, limit, amount, most, sr) {
  const low = x.slice(), band = new Float32Array(x.length);
  biquad(low, lowPass(lo, sr));
  for (let i = 0; i < x.length; i++) band[i] = x[i] - low[i];
  if (hi) biquad(band, lowPass(hi, sr));
  const att = Math.exp(-1 / (0.0015 * sr)), rel = Math.exp(-1 / (0.050 * sr)), slow = Math.exp(-1 / (0.150 * sr));
  let eh = 0, ea = 0.05;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(band[i]);
    eh = a > eh ? att * eh + (1 - att) * a : rel * eh + (1 - rel) * a;
    ea = slow * ea + (1 - slow) * Math.abs(x[i]);
    const over = db(eh) - db(Math.max(ea, 0.01)) - limit;
    if (over > 0) x[i] -= band[i] * (1 - lin(-Math.min(over * amount, most)));
  }
}
function compress(x, t, ratio, knee, attack, release, sr) {
  const a = Math.exp(-1 / (attack * sr)), r = Math.exp(-1 / (release * sr)), det = Math.exp(-1 / (0.008 * sr)), k1 = 1 - 1 / ratio;
  let p = 0, cut = 0;
  for (let i = 0; i < Math.min(x.length, Math.floor(sr * 0.05)); i++) p = Math.max(p, x[i] * x[i] * 0.5);
  for (let i = 0; i < x.length; i++) {
    p = det * p + (1 - det) * x[i] * x[i];
    const over = 10 * Math.log10(Math.max(p, 1e-10)) - t;
    const want = over > knee / 2 ? over * k1 : over > -knee / 2 ? k1 * (over + knee / 2) ** 2 / (2 * knee) : 0;
    cut = want > cut ? a * cut + (1 - a) * want : r * cut + (1 - r) * want;
    x[i] *= lin(-cut);
  }
}
function bassHarmonics(x, sr) {
  const b = x.slice();
  biquad(b, lowPass(230, sr)); biquad(b, lowPass(230, sr));
  for (let i = 0; i < b.length; i++) b[i] = (Math.tanh(b[i] * 5 + 0.6) - 0.537) / 5;
  biquad(b, highPass(220, sr)); biquad(b, lowPass(750, sr));
  for (let i = 0; i < x.length; i++) x[i] += 1.5 * b[i];
}
function room(x, sr) {
  const n = x.length, pre = Math.floor(0.012 * sr), send = new Float32Array(n), wet = new Float32Array(n), late = new Float32Array(n);
  for (let i = pre; i < n; i++) send[i] = x[i - pre];
  biquad(send, highPass(260, sr)); biquad(send, lowPass(4200, sr));
  for (const [ms, g] of [[3.1, 0.5], [7.3, -0.38], [11.9, 0.3], [17.7, -0.22]]) { const d = Math.floor(ms / 1000 * sr); for (let i = d; i < n; i++) wet[i] += g * send[i - d]; }
  for (const ms of [23.3, 27.1, 31.7, 35.9, 40.3, 43.7]) {
    const d = Math.floor(ms / 1000 * sr), fb = Math.pow(10, -3 * ms / 1000 / 0.34), buf = new Float32Array(d);
    let p = 0, lp = 0;
    for (let i = 0; i < n; i++) { const y = buf[p]; lp = 0.62 * y + 0.38 * lp; buf[p] = send[i] + fb * lp; late[i] += y / 6; if (++p === d) p = 0; }
  }
  for (const ms of [5, 1.7]) {
    const d = Math.floor(ms / 1000 * sr), buf = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < n; i++) { const y = buf[p], v = late[i] + 0.6 * y; buf[p] = v; late[i] = y - 0.6 * v; if (++p === d) p = 0; }
  }
  for (let i = 0; i < n; i++) x[i] += ROOM * (0.6 * wet[i] + late[i]);
}
// Looks 4 ms ahead and eases down before a peak, instead of flattening it.
function limit(x, sr) {
  const n = x.length, step = 1 / Math.floor(sr * 0.004), rel = Math.exp(-1 / (0.060 * sr)), g = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) { const a = Math.abs(x[i]), need = a > CEILING ? CEILING / a : 1; g[i] = i === n - 1 ? need : Math.min(need, g[i + 1] + step); }
  let cur = 1;
  for (let i = 0; i < n; i++) { cur = g[i] < cur ? g[i] : Math.min(g[i], rel * cur + (1 - rel)); x[i] *= cur; }
}

// The web's model leaves about a second of silence around each sentence (the iPhone's doesn't):
// keep 60 ms before the speech and 120 ms after it, so pauses are the ones the app chooses.
export function trim(x, sr) {
  const n = Math.floor(sr / 100), e = [];
  for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let k = i; k < i + n; k++) s += x[k] * x[k]; e.push(Math.sqrt(s / n)); }
  if (!e.length) return x;
  const floor = 0.03 * [...e].sort((a, b) => a - b)[Math.floor(e.length * 0.95)];
  const a = e.findIndex(v => v > floor), b = e.findLastIndex(v => v > floor);
  return a < 0 ? x : x.slice(Math.max(0, a * n - Math.floor(0.06 * sr)), Math.min(x.length, (b + 1) * n + Math.floor(0.12 * sr)));
}

// tail: let the room ring on after a whole sentence (the result is 0.22 s longer).
export function mix(input, sr = 24000, { voice = 'af_heart', tail = false, trimmed = false } = {}) {
  if (trimmed) input = trim(input, sr);
  const g0 = input.length > 240 ? gainTo(input, -24, 0.01) : 0;
  if (!g0) return new Float32Array(input);
  let x = new Float32Array(input.length + (tail ? Math.floor(TAIL * sr) : 0));
  const v = x.subarray(0, input.length), eq = VOICE[voice] || [0, 0, 0, 0, 0, 0, -2];
  for (let i = 0; i < input.length; i++) v[i] = input[i] * g0;
  biquad(v, highPass(75, sr));
  [200, 500, 1000, 2000, 3200, 5600].forEach((f, k) => { if (Math.abs(eq[k]) >= 0.3) biquad(v, peak(f, eq[k], 1, sr)); });
  biquad(v, shelf(7500, eq[6] - 1.5, sr, -1));
  if (trimmed) biquad(v, shelf(1300, -2, sr, -1));   // the web's compressed model is brighter than the iPhone's
  tame(v, 2400, 5000, 1, 0.5, 4, sr);
  tame(v, 5000, 0, -2, 0.6, 8, sr);
  compress(v, -30, 1.6, 10, 0.030, 0.350, sr);
  compress(v, -26, 1.8, 8, 0.011, 0.110, sr);
  biquad(v, shelf(210, 3.5, sr, 1));
  biquad(v, peak(2600, 2, 0.8, sr));
  const dense = v.slice();
  compress(dense, -38, 6, 6, 0.003, 0.080, sr);
  for (let i = 0; i < v.length; i++) v[i] += 0.35 * dense[i];
  bassHarmonics(v, sr);
  room(x, sr);
  const g = gainTo(x, TARGET, 0.02);
  if (g) for (let i = 0; i < x.length; i++) x[i] *= g;
  limit(x, sr);
  const f = Math.min(x.length >> 1, Math.floor(sr * 0.006)), out = Math.min(x.length >> 1, Math.floor(sr * (tail ? 0.08 : 0.006)));
  for (let k = 0; k < f; k++) x[k] *= k / f;
  for (let k = 0; k < out; k++) x[x.length - 1 - k] *= k / out;
  return x;
}
// A whole sentence, not a piece cut from the middle of one.
export const endsSentence = t => /[.!?…:]["'”’)\]]*\s*$/.test(String(t));
