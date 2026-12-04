# Sharing Cheepify: public web app + locked listening (plan)

> **Status (2026-12-04): built.** `ios-app` is merged into `main`, the repo is public, and the web app is live at https://ekrash3.github.io/cheepify/. Locked listening is `app/js/locked.js` (see architecture.md). Differences from this plan: audio renders at 1x and speed uses `playbackRate` with pitch kept; prepared audio caps at 500 MB; the default length is the rest of the chapter when it prepares in five minutes or less; the service worker makes the app cross-origin isolated so Kokoro runs about twice as fast.

Build brief for Claude Code. **Start after** the current iPhone round has been tested on the maintainer's phone and `ios-app` is merged into `main`.

## Decision (from the maintainer)

No TestFlight or App Store for now (both need the $99 Apple Developer Program). Other people get Cheepify as a **web app from a link**, installable on iPhone with Add to Home Screen. The maintainer keeps the native iPhone app via Xcode for himself. An Android app (free to share as a downloadable APK) is a possible later step if anyone asks.

## 1. Merge and publish

1. Merge `ios-app` into `main` (PR or fast-forward), after the phone test list passes. Main gets the manual-only Pages workflow from that branch.
2. Before going public, check the whole history for anything that shouldn't be public: tokens, personal file paths beyond the README, personal data in test fixtures, the bundled model (it must stay gitignored). Report findings to the maintainer; don't rewrite history without asking.
3. **The maintainer does by hand** (a visibility change on his account): GitHub, Settings, General, Change visibility to Public. Then Settings, Pages, Source = **GitHub Actions**.
4. Run the "Deploy web app to GitHub Pages" workflow once. The app is then at `https://ekrash3.github.io/cheepify/`. Put that link at the top of the README.
5. Licensing note in the README: the web app and extension are MIT; the iPhone app links espeak-ng (GPL-3.0) through sherpa-onnx, so iOS builds are distributed under GPL-3.0 if they're ever distributed. Add a `LICENSE-ios` or a clear section saying so.

## 2. "Prepare for locked listening" (web app)

**Problem:** iOS stops live speech (Web Speech and Web Audio) when the phone locks. It does keep playing an ordinary `<audio>` element, with lock-screen controls through the Media Session API.

**Approach:** render audio ahead with Kokoro, then play it through an `<audio>` element like a podcast.

- **Entry point:** in the reader, a "Locked listening" option (headphones icon) next to play: "Prepare the rest of this chapter", "Prepare the next 15, 30 or 60 minutes", or "Prepare this chapter". Kokoro voices only; if a device voice is selected, explain why and switch to the current Kokoro voice for this mode.
- **Rendering:** reuse the MP3 export pipeline (Kokoro worker, lamejs at 64 kbps mono, same sentence and paragraph pauses), but produce segments in memory instead of a download.
  - **Timing map:** while encoding, record the start time of every sentence in the segment, `[{ sentence, t }]`.
  - **Progress:** show it with an honest time estimate. Keep the screen awake with the Wake Lock API while preparing, and say "keep Cheepify open while it prepares".
  - **Caching:** cache prepared segments in IndexedDB (keyed by reading, voice, speed and sentence range), so re-listening is instant. Cap the total (for example 500 MB) and clear old ones least-recently-used first.
- **Playback:**
  - **One element:** a single `<audio>` element with the prepared MP3 blob URL. Use `navigator.mediaSession` for metadata (title, chapter, artwork from the app icon) and `play`, `pause`, `previoustrack` and `nexttrack` handlers; previous and next jump to sentence boundaries using the timing map.
  - **Highlight:** while visible, follow `timeupdate` with the timing map (binary search) and update the highlight and saved position. On returning from the lock screen, jump the highlight to the right sentence immediately.
  - **Sleep timer:** pause the audio element at the right time or sentence. While the screen is locked, the JS timer may be throttled, so for "end of chapter or section", end the prepared segment exactly at the stop point. For minutes, also schedule the stop at prepare time where possible.
  - **Next segment:** when playing with the screen on and the remaining prepared audio drops under about 5 minutes, prepare the next segment in the background and switch seamlessly. When locked, playback simply stops at the end of what was prepared; say so in the UI ("Prepared up to the end of Chapter 3").
- **iPhone Safari speed:** measure Kokoro's real-time factor in Safari on an iPhone (show it with the existing Kokoro speed line). If it's much slower than real time, default the prepare option to "the rest of this chapter" and show the estimate before starting.
- **Desktop and Android:** the same mode works there; it's just most needed on iPhone.

## 3. Installable on iPhone

- Check the web app manifest, icons (including `apple-touch-icon`), theme color, `viewport-fit=cover` and safe areas, so Add to Home Screen gives a clean full-screen app with the chick icon.
- First-run tip on iPhone Safari when not installed: "Tap Share, then Add to Home Screen" (dismissible, shown once).
- Make sure the service worker caches the app shell for offline use, and that the Kokoro model stays in the browser cache.

## Tests

- From a clean iPhone: open the Pages link in Safari, Add to Home Screen, open from the icon, import a PDF and play in a device voice.
- Locked listening: prepare 15 minutes in Heart, lock the phone, and confirm it plays to the end with lock-screen play/pause and previous and next working; unlock and the highlight jumps to the right sentence.
- The sleep timer at end of chapter stops exactly there while locked.
- Re-prepare the same range: instant, from the cache.
- Desktop Chrome and the extension still work, and `npm run build:ext` passes.
