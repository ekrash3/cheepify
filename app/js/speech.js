// Two speech engines behind one interface:
//   device: the browser's built-in voices (Web Speech API)
//   kokoro: an open neural voice that runs on this device (opt-in download)
// Each engine reads S[i], S[i+1], ... and reports progress through hooks.

import { batches, splitParts, polish, pauseAfter } from './locked.js';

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
export const KOKORO_VOICES = [
  ['af_heart', 'Heart', 'US'], ['af_bella', 'Bella', 'US'], ['af_nicole', 'Nicole', 'US'], ['af_sarah', 'Sarah', 'US'],
  ['am_michael', 'Michael', 'US'], ['am_fenrir', 'Fenrir', 'US'], ['am_puck', 'Puck', 'US'], ['am_eric', 'Eric', 'US'],
  ['bf_emma', 'Emma', 'UK'], ['bf_isabella', 'Isabella', 'UK'], ['bm_george', 'George', 'UK'], ['bm_fable', 'Fable', 'UK'],
];

let worker = null, ready = null, seq = 0;
const pending = new Map();

export function kokoroSupported() {
  // Extension pages can't load the model runtime from a CDN, so Kokoro is web-app only.
  return typeof Worker !== 'undefined' && !(globalThis.chrome && chrome.runtime && chrome.runtime.id);
}

export function loadKokoro(onProgress) {
  if (ready) return ready;
  worker = new Worker(new URL('./kokoro-worker.js', import.meta.url), { type: 'module' });
  ready = new Promise((ok, no) => {
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress && onProgress(data);
      else if (data.type === 'ready') ok();
      else if (data.type === 'load-error') { ready = null; no(new Error(data.message)); }
      else if (data.type === 'audio' || data.type === 'gen-error') {
        const p = pending.get(data.id);
        if (!p) return;
        pending.delete(data.id);
        data.type === 'audio' ? p.ok(data) : p.no(new Error(data.message));
      }
    };
    worker.onerror = e => { ready = null; no(new Error(e.message || 'Kokoro failed to start')); };
    worker.postMessage({ type: 'load' });
  });
  return ready;
}

// Raw audio for one sentence: { audio: Float32Array, sr }. Used by MP3 export.
export async function kokoroGenerate(text, voice, speed) {
  if (!ready) throw new Error('Kokoro is not loaded');
  await ready;
  return generate(text, voice, speed);
}

function generate(text, voice, speed) {
  const id = ++seq;
  return new Promise((ok, no) => { pending.set(id, { ok, no }); worker.postMessage({ type: 'gen', id, text, voice, speed }); });
}

export function createKokoroEngine(hooks) {
  let ctx = null, src = null, tok = 0, voice = 'af_heart', rate = 1, cache = new Map(), S = [];
  const key = i => `${i}|${voice}|${rate}`;
  // One Kokoro call per batch of two or three short sentences (#4), split back at the pause
  // between them; `alone` keeps the first sentence after play quick to start. Each sentence is
  // loudness-normalized with faded ends and carries its pause (#8).
  const get = (i, alone) => {
    if (!cache.has(key(i))) {
      const paraEnd = this_.paraEnd || new Set();
      const ids = alone ? [i] : batches(S, i, Math.min(S.length, i + 6), paraEnd)[0];
      const p = generate(ids.map(j => S[j]).join(' '), voice, rate).then(d => {
        const parts = splitParts(d.audio, d.sr, ids.map(j => S[j]));
        let off = 0;
        return ids.map((j, k) => {
          const y = polish(d.audio.subarray(off, off + parts[k]), d.sr);
          off += parts[k];
          const gap = Math.round(d.sr * pauseAfter(S[j], paraEnd.has(j)) / rate);
          const buf = ctx.createBuffer(1, y.length + gap, d.sr);
          buf.copyToChannel(y, 0);
          return buf;
        });
      });
      ids.forEach((j, k) => { if (!cache.has(key(j))) cache.set(key(j), p.then(b => b[k])); });
    }
    return cache.get(key(i));
  };
  const prune = i => { for (const k of cache.keys()) { const n = +k.split('|')[0]; if (n < i - 1 || n > i + 6) cache.delete(k); } };
  const this_ = {
    name: 'kokoro',
    paraEnd: null,   // the reading's paragraph ends (main.js sets it), for pauses and batching
    maxRate: 2,
    setVoice(v) { voice = v; cache.clear(); },
    setRate(r) { rate = r; cache.clear(); },
    async start(text, i) {
      const t = ++tok;
      S = text;
      if (src) { try { src.onended = null; src.stop(); } catch {} src = null; }
      ctx = ctx || new AudioContext();
      if (ctx.state === 'suspended') await ctx.resume();
      if (i >= S.length) return hooks.onEnd();
      if (!ready) return hooks.onError('The Kokoro voice is not loaded yet. Turn it on under Voices.');
      prune(i);
      const fresh = !cache.has(key(i));
      hooks.onBusy && hooks.onBusy(fresh);
      let buf;
      try { await ready; buf = await get(i, fresh); } catch (e) { if (t === tok) hooks.onError('Kokoro voice failed: ' + e.message); return; }
      if (t !== tok) return;
      hooks.onBusy && hooks.onBusy(false);
      for (let j = i + 1; j <= Math.min(i + 3, S.length - 1); j++) get(j).catch(() => {});
      src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => {
        if (t !== tok) return;
        if (i >= S.length - 1) return hooks.onEnd();
        if (hooks.onSentence(i + 1) === false) return;
        this.start(S, i + 1);
      };
      src.start();
    },
    pause() { tok++; if (src) { try { src.onended = null; src.stop(); } catch {} src = null; } },
    stop() { this.pause(); },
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
