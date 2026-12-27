// Mixes speech off the main thread, so scrolling stays smooth while it plays (voice-mix.js).
import { mix } from './voice-mix.js';
self.onmessage = ({ data: { id, audio, sr, opts } }) => {
  const y = mix(audio, sr, opts);
  self.postMessage({ id, audio: y }, [y.buffer]);
};
