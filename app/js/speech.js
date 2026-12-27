// Two speech engines behind one interface:
//   device: the browser's built-in voices (Web Speech API)
//   kokoro: an open neural voice that runs on this device (opt-in download)
// Each engine reads S[i], S[i+1], ... and reports progress through hooks.

import { batches, splitParts, pauseAfter } from './locked.js';
import { mix, endsSentence } from './voice-mix.js';

export const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;

export function createDeviceEngine(hooks) {
  let tok = 0, errs = 0, voice = null, rate = 1;
  return {
    name: 'device',
    maxRate: 3,
    setVoice(v) { voice = v; },
    setRate(r) { rate = r; },
    start(S, i) {
      const t = ++tok;
      synth.cancel();
      if (i >= S.length) return hooks.onEnd();
      const u = new SpeechSynthesisUtterance(S[i]);
      u.rate = rate;
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.onstart = () => { if (t === tok) hooks.onStart && hooks.onStart(i); };
      u.onend = () => {
        if (t !== tok) return;
        errs = 0;
        if (i >= S.length - 1) return hooks.onEnd();
        if (hooks.onSentence(i + 1) === false) return; // e.g. the sleep timer stopped here
        this.start(S, i + 1);
      };
      u.onerror = e => {
        if (t !== tok || /interrupted|canceled/.test(e.error)) return;
        if (++errs > 3) return hooks.onError('The voice stopped responding. Try another voice or reload the page.');
        if (hooks.onSentence(i + 1) === false) return;
        this.start(S, i + 1);
      };
      this.u = u; // keep a reference so Chrome doesn't garbage-collect it mid-sentence
      setTimeout(() => { if (t === tok) synth.speak(u); }, 20);
    },
    pause() { tok++; synth && synth.cancel(); },
    stop() { tok++; synth && synth.cancel(); },
  };
}

// ---------- Kokoro ----------
export const KOKORO_DEFAULT_VOICE = 'af_hazel';
// Miles and Hazel are Cheepify's own blends (kokoro-worker.js).
export const KOKORO_VOICES = [
  ['af_hazel', 'Hazel', 'US'], ['am_miles', 'Miles', 'US'], ['af_heart', 'Heart', 'US'], ['af_bella', 'Bella', 'US'], ['af_nicole', 'Nicole', 'US'], ['af_sarah', 'Sarah', 'US'],
  ['am_michael', 'Michael', 'US'], ['am_fenrir', 'Fenrir', 'US'], ['am_puck', 'Puck', 'US'], ['am_eric', 'Eric', 'US'],
  ['bf_emma', 'Emma', 'UK'], ['bf_isabella', 'Isabella', 'UK'], ['bm_george', 'George', 'UK'], ['bm_fable', 'Fable', 'UK'],
];

// The second voice of a two-voice reading (a summary): one that contrasts with the first.
export const partnerVoice = v => /^.m_/.test(v) ? 'af_hazel' : 'am_miles';

// The mix, off the main thread where workers are available.
let mixer = null, mixSeq = 0;
const mixing = new Map();
export function mixVoice(audio, sr, opts) {
  if (!mixer && typeof Worker !== 'undefined') {
    mixer = new Worker(new URL('./mix-worker.js', import.meta.url), { type: 'module' });
    mixer.onmessage = ({ data }) => { const p = mixing.get(data.id); mixing.delete(data.id); p && p.ok(data.audio); };
    mixer.onerror = () => { mixer = null; for (const p of mixing.values()) p.ok(mix(p.audio, p.sr, p.opts)); mixing.clear(); };
  }
  if (!mixer) return Promise.resolve(mix(audio, sr, opts));
  return new Promise(ok => { const id = ++mixSeq; mixing.set(id, { ok, audio, sr, opts }); mixer.postMessage({ id, audio, sr, opts }); });
}

let worker = null, ready = null, seq = 0, loadOpts = {};
const pending = new Map();
// What the running model reports, and how fast it generates (seconds of work per second of
// audio, recent average and last call). Shown by "Show natural voice speed".
export const kokoroStats = { status: 'none', threads: 0, isolated: false, cores: 0, rtf: 0, lastRtf: 0, calls: 0 };

export function kokoroSupported() {
  // Extension pages can't load the model runtime from a CDN, so Kokoro is web-app only.
  return typeof Worker !== 'undefined' && !(globalThis.chrome && chrome.runtime && chrome.runtime.id);
}

// opts.threads: 1 forces a single thread (the fallback after a stall).
export function loadKokoro(onProgress, opts = {}) {
  if (ready) return ready;
  loadOpts = opts;
  kokoroStats.status = 'loading';
  worker = new Worker(new URL('./kokoro-worker.js', import.meta.url), { type: 'module' });
  ready = new Promise((ok, no) => {
    // Never wait forever: starting the model can stall silently on a phone (the worker hangs
    // without an error). Any message from the worker resets the clock; none for `quietMs` and
    // the load fails with 'stalled', so the caller can retry on one thread or give up.
    let quiet = null;
    const awake = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => { if (kokoroStats.status !== 'loading') return; resetKokoro(); kokoroStats.status = 'failed'; no(new Error('stalled')); }, opts.quietMs || 60000);
    };
    awake();
    worker.onmessage = ({ data }) => {
      if (kokoroStats.status === 'loading') awake(); else clearTimeout(quiet);
      if (data.type === 'progress') onProgress && onProgress(data);
      else if (data.type === 'ready') { clearTimeout(quiet); Object.assign(kokoroStats, { status: 'ready', threads: data.threads, isolated: data.isolated, cores: data.cores }); ok(); }
      else if (data.type === 'load-error') { clearTimeout(quiet); ready = null; kokoroStats.status = 'failed'; no(new Error(data.message)); }
      else if (data.type === 'audio' || data.type === 'gen-error') {
        const p = pending.get(data.id);
        if (!p) return;
        pending.delete(data.id);
        data.type === 'audio' ? p.ok(data) : p.no(new Error(data.message));
      }
    };
    worker.onerror = e => {
      // The worker died (often memory on a phone): fail what's waiting so nothing hangs.
      for (const p of pending.values()) p.no(new Error('the voice stopped'));
      pending.clear();
      clearTimeout(quiet); ready = null; kokoroStats.status = 'failed';
      no(new Error(e.message || 'Kokoro failed to start'));
    };
    worker.postMessage({ type: 'load', threads: opts.threads });
  });
  return ready;
}
// Throw the running model away (a stall or a crash); the next loadKokoro starts a fresh one.
export function resetKokoro() {
  if (worker) try { worker.terminate(); } catch {}
  for (const p of pending.values()) p.no(new Error('the voice was restarted'));
  pending.clear();
  worker = null; ready = null; kokoroStats.status = 'none';
}

// Raw audio for one sentence: { audio: Float32Array, sr }. Used by MP3 export.
export async function kokoroGenerate(text, voice, speed) {
  if (!ready) throw new Error('Kokoro is not loaded');
  await ready;
  return generate(text, voice, speed);
}

// One Kokoro call, with a watchdog: a call that takes far longer than the speech it makes is
// stalled (seen on phones), so it fails with 'stalled' instead of waiting forever. The limit is
// generous: 25 s plus 3 s of work per second of expected speech (about 15 characters a second).
function generate(text, voice, speed) {
  const id = ++seq, t0 = performance.now();
  const limit = 25000 + 3000 * text.length / 15;
  return new Promise((ok, no) => {
    const timer = setTimeout(() => { if (pending.delete(id)) no(new Error('stalled')); }, limit);
    pending.set(id, {
      ok: d => {
        clearTimeout(timer);
        const r = (performance.now() - t0) / 1000 / Math.max(0.3, d.audio.length / d.sr);
        kokoroStats.lastRtf = r; kokoroStats.rtf = kokoroStats.calls ? kokoroStats.rtf * 0.7 + r * 0.3 : r; kokoroStats.calls++;
        ok(d);
      },
      no: e => { clearTimeout(timer); no(e); },
    });
    worker.postMessage({ type: 'gen', id, text, voice, speed });
  });
}

// A quick opening for the first sentence after play: up to the first comma or semicolon between
// 25 and 95 characters, or the last space before 60. The rest is generated meanwhile.
// The first sentence plays in two parts when it's long: a short head (about 3 seconds of audio,
// under 2 seconds' work on a computer) starts the voice quickly, well inside the 3-second rule.
export function headOf(t) {
  if (t.length <= 55) return null;
  const m = t.slice(18, 50).search(/[,;:]\s/);
  let cut = m >= 0 ? 18 + m + 1 : t.lastIndexOf(' ', 42);
  if (cut < 15) return null;
  return [t.slice(0, cut).trim(), t.slice(cut).trim()];
}

export function createKokoroEngine(hooks) {
  let ctx = null, src = null, tok = 0, voice = KOKORO_DEFAULT_VOICE, rate = 1, cache = new Map(), S = [];
  const key = i => `${i}|${voice}|${rate}`;
  const voiceAt = i => this_.alt && this_.alt.has(i) ? partnerVoice(voice) : voice;
  const toBuffer = (y, d, gapSec) => {
    const gap = Math.round(d.sr * gapSec);
    const buf = ctx.createBuffer(1, y.length + gap, d.sr);
    buf.copyToChannel(y, 0);
    return buf;
  };
  // Each sentence is a list of buffer promises, played in order. Usually one; a long first
  // sentence after play is two (a quick opening, then the rest). Short sentences are generated
  // two or three per Kokoro call (#4) and split at the pause between them; each is loudness-
  // normalized with faded ends and carries its pause (#8).
  const get = (i, first) => {
    if (cache.has(key(i))) return cache.get(key(i));
    const paraEnd = this_.paraEnd || new Set();
    const head = first ? headOf(S[i]) : null;
    if (head) {
      const a = generate(head[0], voiceAt(i), rate).then(async d => toBuffer(await mixVoice(d.audio, d.sr, { voice: voiceAt(i), trimmed: true }), d, 0.04));
      const b = a.then(() => generate(head[1], voiceAt(i), rate)).then(async d => toBuffer(await mixVoice(d.audio, d.sr, { voice: voiceAt(i), tail: endsSentence(S[i]), trimmed: true }), d, pauseAfter(S[i], paraEnd.has(i)) / rate));
      cache.set(key(i), [a, b]);
      return cache.get(key(i));
    }
    const ids = first ? [i] : batches(S, i, Math.min(S.length, i + 6), paraEnd)[0];
    const p = generate(ids.map(j => S[j]).join(' '), voiceAt(i), rate).then(d => {
      const parts = splitParts(d.audio, d.sr, ids.map(j => S[j]));
      let off = 0;
      return Promise.all(ids.map(async (j, k) => {
        const cut = d.audio.slice(off, off + parts[k]);
        off += parts[k];
        return toBuffer(await mixVoice(cut, d.sr, { voice: voiceAt(j), tail: endsSentence(S[j]), trimmed: true }), d, pauseAfter(S[j], paraEnd.has(j)) / rate);
      }));
    });
    ids.forEach((j, k) => { if (!cache.has(key(j))) cache.set(key(j), [p.then(b => b[k])]); });
    return cache.get(key(i));
  };
  const prune = i => { for (const k of cache.keys()) { const n = +k.split('|')[0]; if (n < i - 1 || n > i + 6) cache.delete(k); } };
  const this_ = {
    name: 'kokoro',
    paraEnd: null,   // the reading's paragraph ends (main.js sets it), for pauses and batching
    alt: null,       // sentences the second voice speaks (never sharing a batch: turns are paragraphs)
    maxRate: 2,
    setVoice(v) { voice = v; cache.clear(); },
    setRate(r) { rate = r; cache.clear(); },
    // Call from the play tap itself: iPhones only start audio inside a user gesture, and the
    // first play may start minutes later, after the model downloads.
    unlock() {
      try {
        ctx = ctx || new AudioContext();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const b = ctx.createBufferSource(); b.buffer = ctx.createBuffer(1, 1, 22050); b.connect(ctx.destination); b.start();
      } catch {}
    },
    clearCache() { cache.clear(); },
    async start(text, i) {
      const t = ++tok;
      S = text;
      if (src) { try { src.onended = null; src.stop(); } catch {} src = null; }
      ctx = ctx || new AudioContext();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});   // never wait on it: it can hang outside a tap
      if (i >= S.length) return hooks.onEnd();
      if (!ready) return hooks.onError('The natural voice is not loaded yet.');
      prune(i);
      const fresh = !cache.has(key(i));
      hooks.onBusy && hooks.onBusy(fresh);
      let parts;
      try { await ready; parts = get(i, fresh); await parts[0]; }
      catch (e) { if (t === tok) { cache.delete(key(i)); hooks.onError(e.message === 'stalled' ? 'stalled' : 'Kokoro voice failed: ' + e.message, e); } return; }
      if (t !== tok) return;
      hooks.onBusy && hooks.onBusy(false);
      for (let j = i + 1; j <= Math.min(i + 3, S.length - 1); j++) get(j)[0].catch(() => {});
      const playPart = async k => {
        let buf;
        try { buf = await parts[k]; } catch (e) { if (t === tok) { cache.delete(key(i)); hooks.onError(e.message === 'stalled' ? 'stalled' : 'Kokoro voice failed: ' + e.message, e); } return; }
        if (t !== tok) return;
        src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.onended = () => {
          if (t !== tok) return;
          if (k + 1 < parts.length) return playPart(k + 1);
          if (i >= S.length - 1) return hooks.onEnd();
          if (hooks.onSentence(i + 1) === false) return;
          this_.start(S, i + 1);
        };
        src.start();
        if (k === 0) hooks.onStart && hooks.onStart(i);
      };
      playPart(0);
    },
    pause() { tok++; if (src) { try { src.onended = null; src.stop(); } catch {} src = null; } },
    stop() { this_.pause(); },
  };
  return this_;
}

// ---------- iPhone app ----------
// In the Capacitor build, a native plugin owns playback so it keeps reading with the
// screen locked. JS hands it the whole reading once and follows its progress events.
export const NATIVE = !!(globalThis.Capacitor && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform());

export async function nativePlugins() {
  if (!Capacitor.registerPlugin) {
    // The native bridge alone doesn't expose plugins; Capacitor's core runtime (vendored) does.
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = new URL('../vendor/capacitor.js', import.meta.url).href;
      s.onload = ok; s.onerror = () => no(new Error('Could not load the Capacitor runtime'));
      document.head.appendChild(s);
    });
  }
  return { speech: Capacitor.registerPlugin('CheepifySpeech'), app: Capacitor.registerPlugin('App') };
}

// Kokoro voices (bundled model) first, then every voice iOS offers. `kokoro` is the model's
// status: { status: 'ready' | 'failed' | 'loading', error }.
export async function nativeVoices(plugin) {
  const { voices, kokoro } = await plugin.voices();
  return {
    voices: voices.map(v => ({ id: v.id, name: v.name, lang: v.lang, quality: v.quality, backend: v.backend || 'system', novelty: v.novelty, localService: true })),
    kokoro: kokoro || { status: 'failed', error: '' },
  };
}

export function createNativeEngine(plugin, hooks) {
  // Calls run in order, so play never overtakes the load before it.
  let chain = Promise.resolve();
  const q = f => (chain = chain.then(f).catch(e => hooks.onError('The voice failed: ' + (e.message || e))));
  plugin.addListener('sentence', d => hooks.onSentence(d.index));
  plugin.addListener('state', d => hooks.onNativeState(d));
  let kokoro = false;
  return {
    name: 'native',
    // Kokoro sounds natural up to about 2x; device voices go to 3x.
    get maxRate() { return kokoro ? 2 : 3; },
    get isKokoro() { return kokoro; },
    plugin,
    load(S, info) { q(() => plugin.load({ sentences: S, ...info })); },
    setVoice(v) { kokoro = !!(v && v.backend === 'kokoro'); q(() => plugin.setVoice({ id: v ? v.id : '' })); },
    setRate(r) { q(() => plugin.setRate({ rate: r })); },
    start(S, i) { q(() => plugin.play({ index: i })); },
    seek(i) { q(() => plugin.seek({ index: i })); },
    pause() { q(() => plugin.pause()); },
    stop() { q(() => plugin.stop()); },
    setSleep(o) { q(() => plugin.setSleep(o)); },
    clearSleep() { q(() => plugin.clearSleep()); },
    state() { return chain.then(() => plugin.state()); },
  };
}
