// Locked listening for the web app (#16, docs/web-sharing-plan.md section 2). iPhone Safari stops
// live speech when the phone locks, but keeps playing an ordinary <audio> element. So a stretch of
// the reading is prepared ahead with Kokoro, encoded as one MP3 with a timing map
// ([{ i: sentence, t: seconds }]), and played like a podcast with lock-screen controls.
// Audio is rendered at 1x; speed changes use the element's playbackRate with pitch preserved,
// so prepared audio never needs re-rendering (#3).

// ---------- pieces that don't touch the DOM (unit-tested) ----------

// The sentence range to prepare: from `cur` to the end of the chapter, or for `minutes` of audio
// at 1x (words at about 175 a minute), never past `stopAt` (the sleep timer's stop point).
export function planRange({ words, cur, mode, minutes, chapters, stopAt }) {
  const n = words.length;
  let b = n;
  if (mode === 'chapter') { const next = (chapters || []).find(c => c > cur); b = next == null ? n : next; }
  else {
    let w = 0, budget = minutes * 175;
    b = cur;
    while (b < n && (w < budget || b === cur)) w += words[b++];
  }
  if (stopAt != null) b = Math.min(b, stopAt);
  return { a: cur, b: Math.max(b, Math.min(cur + 1, n)) };
}

// Audio minutes for a range at 1x, and the time to prepare it at a measured real-time factor
// (seconds of work per second of audio; generation plus about 10% for encoding).
export function estimate(words, a, b, rtf) {
  let w = 0; for (let i = a; i < b; i++) w += words[i];
  const audio = (w / 175) * 60;
  return { audioSec: audio, prepSec: audio * rtf * 1.1 };
}

// Which sentence is playing at time t: the last map entry at or before t (binary search).
export function sentenceAt(map, t) {
  let lo = 0, hi = map.length - 1, ans = map.length ? map[0].i : 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (map[mid].t <= t + 1e-3) { ans = map[mid].i; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
export const timeOf = (map, i) => { const m = map.find(x => x.i === i); return m ? m.t : null; };

// Pause after a sentence, by how it ends (#8): a paragraph end is longest, then a colon or
// semicolon, then a full stop; a sentence that ends mid-thought (comma, dash) gets a short breath.
export function pauseAfter(text, paraEnd) {
  if (paraEnd) return 0.5;
  const end = String(text).trim().slice(-1);
  if (end === ':' || end === ';') return 0.28;
  if (end === '?' || end === '!' || end === '.' || end === '"' || end === '”' || end === ')') return 0.18;
  return 0.1;
}

// Loudness (#8): bring a sentence to a common loudness (RMS of its voiced part, -16 dBFS: Kokoro's
// raw voiced level is about -22) instead of a fixed boost, then a soft limiter for peaks. Short
// fades remove clicks at the joins. The iPhone app does the same (Loudness in CheepifyKokoro.swift).
export function polish(x, sr, { targetDb = -16, maxGainDb = 12, fadeMs = 6 } = {}) {
  const y = new Float32Array(x);
  let s = 0, c = 0;
  for (let k = 0; k < y.length; k++) { const a = Math.abs(y[k]); if (a > 0.01) { s += y[k] * y[k]; c++; } }
  if (c) {
    const rms = Math.sqrt(s / c), target = Math.pow(10, targetDb / 20);
    const g = Math.min(Math.pow(10, maxGainDb / 20), target / rms);
    for (let k = 0; k < y.length; k++) y[k] *= g;
  }
  const knee = 0.8;
  for (let k = 0; k < y.length; k++) {
    const a = Math.abs(y[k]);
    if (a > knee) y[k] = Math.sign(y[k]) * (knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee)));
  }
  const f = Math.min(y.length >> 1, Math.round(sr * fadeMs / 1000));
  for (let k = 0; k < f; k++) { const g = k / f; y[k] *= g; y[y.length - 1 - k] *= g; }
  return y;
}

// Where each text's audio ends when several were spoken in one call: start from the share of
// characters, then move each cut to the quietest 20 ms within 350 ms (the pause between them).
export function splitParts(audio, sr, texts) {
  if (texts.length < 2) return [audio.length];
  const total = texts.reduce((s, t) => s + t.length, 0), win = Math.round(sr * 0.02), reach = Math.round(sr * 0.35);
  const cuts = [];
  let acc = 0;
  for (let k = 0; k < texts.length - 1; k++) {
    acc += texts[k].length;
    const guess = Math.round(audio.length * acc / total);
    let best = guess, bestE = Infinity;
    for (let c = Math.max(win, guess - reach); c <= Math.min(audio.length - win, guess + reach); c += Math.round(win / 2)) {
      let e = 0; for (let q = c - win; q < c; q++) e += audio[q] * audio[q];
      if (e < bestE) { bestE = e; best = c; }
    }
    cuts.push(Math.max(cuts.length ? cuts[cuts.length - 1] + 1 : 1, best));
  }
  return [...cuts, audio.length].map((c, k) => c - (k ? cuts[k - 1] : 0));
}

// ---------- rendering ----------

// Renders sentences [a, b) to one MP3. `gen(texts)` returns { audio, sr, parts } for one Kokoro
// call (parts: how the audio splits between the texts). Calls `onProgress(done, total)`; throws
// 'cancelled' when job.cancel is set.
export async function renderSegment({ SP, a, b, paraEnd, gen, Mp3Encoder, job = {}, onProgress = () => {} }) {
  let enc = null, sr = 24000, t = 0;
  const out = [], map = [];
  const push = pcm => { for (let k = 0; k < pcm.length; k += 1152) { const m = enc.encodeBuffer(pcm.subarray(k, k + 1152)); if (m.length) out.push(new Uint8Array(m)); } };
  for (const batch of batches(SP, a, b, paraEnd)) {
    if (job.cancel) throw new Error('cancelled');
    const d = await gen(batch.map(i => SP[i]), batch[0]);
    sr = d.sr;
    if (!enc) enc = new Mp3Encoder(1, sr, 64);
    const parts = d.parts || [d.audio.length];
    let off = 0;
    batch.forEach((i, k) => {
      const len = k === batch.length - 1 ? d.audio.length - off : parts[k];
      const voice = polish(d.audio.subarray(off, off + len), sr);
      off += len;
      const gap = Math.round(sr * pauseAfter(SP[i], paraEnd.has(i)));
      const pcm = new Int16Array(voice.length + gap);
      for (let q = 0; q < voice.length; q++) { const v = Math.max(-1, Math.min(1, voice[q])); pcm[q] = v < 0 ? v * 0x8000 : v * 0x7fff; }
      map.push({ i, t });
      t += pcm.length / sr;
      push(pcm);
    });
    onProgress(batch[batch.length - 1] - a + 1, b - a);
  }
  if (enc) { const m = enc.flush(); if (m.length) out.push(new Uint8Array(m)); }
  return { blob: new Blob(out, { type: 'audio/mpeg' }), map, duration: t };
}

// Kokoro calls (#4): two or three short sentences together (fewer, longer calls are faster),
// never across a paragraph end, and long sentences alone.
export function batches(SP, a, b, paraEnd, { short = 80, max = 3, chars = 200 } = {}) {
  const out = [];
  let cur = [], len = 0;
  for (let i = a; i < b; i++) {
    const l = SP[i].length;
    if (cur.length && (l > short || cur.length >= max || len + l > chars)) { out.push(cur); cur = []; len = 0; }
    cur.push(i); len += l;
    if (l > short || paraEnd.has(i)) { out.push(cur); cur = []; len = 0; }
  }
  if (cur.length) out.push(cur);
  return out;
}

// ---------- prepared-audio cache (IndexedDB, least recently used first out) ----------

const DB = 'cheepify-audio';
let dbp = null;
function db() {
  return dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('seg', { keyPath: 'key' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
}
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
// The key covers what changes the audio: the reading, voice, text (hashed) and the format.
export async function segKey(readingId, voice, texts) {
  const data = new TextEncoder().encode(`v1|${voice}|${texts.join('\n')}`);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return `${readingId}|${voice}|` + [...h.slice(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function cacheGet(key) {
  const d = await db();
  const row = await req(d.transaction('seg').objectStore('seg').get(key));
  if (!row) return null;
  row.used = Date.now(); d.transaction('seg', 'readwrite').objectStore('seg').put(row);
  // WebKit can't play a blob that came out of IndexedDB ("operation not supported"): copy it into
  // a fresh in-memory blob first.
  try { row.blob = new Blob([await row.blob.arrayBuffer()], { type: 'audio/mpeg' }); } catch { return null; }
  return row;
}
export async function cachePut(key, seg, capBytes = 500 * 1024 * 1024) {
  const d = await db();
  const row = { key, blob: seg.blob, map: seg.map, duration: seg.duration, size: seg.blob.size, used: Date.now() };
  await req(d.transaction('seg', 'readwrite').objectStore('seg').put(row));
  // Trim to the cap, oldest-used first (metadata only, so it's cheap).
  const all = await req(d.transaction('seg').objectStore('seg').getAll());
  let total = all.reduce((s, r) => s + (r.size || 0), 0);
  const st = d.transaction('seg', 'readwrite').objectStore('seg');
  for (const r of all.sort((x, y) => x.used - y.used)) {
    if (total <= capBytes) break;
    if (r.key === key) continue;
    st.delete(r.key); total -= r.size || 0;
  }
}
export async function cacheSize() {
  const all = await req((await db()).transaction('seg').objectStore('seg').getAll());
  return all.reduce((s, r) => s + (r.size || 0), 0);
}
export async function cacheClear() { await req((await db()).transaction('seg', 'readwrite').objectStore('seg').clear()); }
