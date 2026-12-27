// Runs the Kokoro text-to-speech model off the main thread.
// The model (about 90 MB) downloads from Hugging Face once and the browser caches it.
// With cross-origin isolation (see sw.js) onnxruntime runs on several threads; `threads: 1`
// forces one, the fallback when a multi-threaded run stalls on some phones.

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let tts = null;

// Cheepify's own voices are blends of two of Kokoro's. kokoro-js only accepts names it knows, so
// each borrows the name of a voice the app doesn't offer, and its style file is made here.
const BLENDS = { am_miles: { as: 'am_santa', of: ['am_michael', 'am_fenrir'] }, af_hazel: { as: 'af_river', of: ['af_heart', 'af_bella'] } };
const realFetch = self.fetch.bind(self);
self.fetch = async (url, opts) => {
  const u = String(url && url.url || url), b = Object.values(BLENDS).find(x => u.includes(`/voices/${x.as}.bin`));
  if (!b) return realFetch(url, opts);
  const [p, q] = await Promise.all(b.of.map(async v => {
    const r = await realFetch(u.replace(b.as, v), opts);
    if (!r.ok) throw new Error(`voice ${v}: ${r.status}`);
    return new Float32Array(await r.arrayBuffer());
  }));
  return new Response(p.map((x, i) => 0.6 * x + 0.4 * q[i]).buffer, { headers: { 'content-type': 'application/octet-stream' } });
};

self.onmessage = async ({ data }) => {
  if (data.type === 'load') {
    try {
      // onnxruntime only uses threads when the page is cross-origin isolated: hiding that
      // here is how to ask for one thread (kokoro-js doesn't expose the setting).
      if (data.threads === 1) Object.defineProperty(self, 'crossOriginIsolated', { value: false, configurable: true });
      const { KokoroTTS } = await import('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js');
      tts = await KokoroTTS.from_pretrained(MODEL, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: p => self.postMessage({ type: 'progress', ...pick(p) }),
      });
      const threads = self.crossOriginIsolated ? Math.min(4, Math.ceil((navigator.hardwareConcurrency || 2) / 2)) : 1;
      self.postMessage({ type: 'ready', threads, isolated: !!self.crossOriginIsolated, cores: navigator.hardwareConcurrency || 0 });
    } catch (e) {
      self.postMessage({ type: 'load-error', message: String(e && e.message || e) });
    }
  } else if (data.type === 'gen') {
    try {
      const out = await tts.generate(data.text, { voice: (BLENDS[data.voice] || { as: data.voice }).as, speed: data.speed });
      const audio = out.audio instanceof Float32Array ? out.audio : new Float32Array(out.audio);
      self.postMessage({ type: 'audio', id: data.id, audio, sr: out.sampling_rate }, [audio.buffer]);
    } catch (e) {
      self.postMessage({ type: 'gen-error', id: data.id, message: String(e && e.message || e) });
    }
  }
};

function pick(p) {
  return { status: p.status, file: p.file, loaded: p.loaded, total: p.total, progress: p.progress };
}
