// Runs the Kokoro text-to-speech model off the main thread.
// The model (about 90 MB) downloads from Hugging Face once and the browser caches it.
import { KokoroTTS } from 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let tts = null;

self.onmessage = async ({ data }) => {
  if (data.type === 'load') {
    try {
      tts = await KokoroTTS.from_pretrained(MODEL, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: p => self.postMessage({ type: 'progress', ...pick(p) }),
      });
      self.postMessage({ type: 'ready' });
    } catch (e) {
      self.postMessage({ type: 'load-error', message: String(e && e.message || e) });
    }
  } else if (data.type === 'gen') {
    try {
      const out = await tts.generate(data.text, { voice: data.voice, speed: data.speed });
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
