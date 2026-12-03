# Cheepify architecture

Status as of 2026-12-03 (branch `ios-app`, commit 33df447).

## One codebase, three shells

```
app/  (plain HTML, CSS, ES modules; no build step)
  ├── served as-is ............ web app (GitHub Pages when public), installable, offline via sw.js
  ├── copied + extension/ ..... Chrome extension (side panel), by scripts/build-extension.mjs
  └── copied by Capacitor ..... iPhone app (ios/), with native plugins for playback and import
```

The UI, library, importers, cleanup, notes, folders and sleep timer are all the web code in `app/`. Each shell only adds what the browser can't do.

## Web modules (`app/js/`)

| Module | Job |
|---|---|
| `main.js` | UI: library, folders, reader, notes, Notebook-to-be, sleep timer, MP3 export, mini player, shell detection (web, extension, native). |
| `text.js` | Cleanup (citations, footnote numbers, URLs, references section), sentence splitting (`Intl.Segmenter`, long sentences split at ; or ,), heading and chapter markers, outline building and inference. |
| `importers.js` | PDF (pdf.js: line rebuild by y-position, repeated header and footer removal, larger-font headings, bookmarks), Word (mammoth to HTML for headings), EPUB (JSZip: container, OPF spine, nav or NCX table of contents), HTML, text. Vendored libraries load on demand from `app/vendor/`. |
| `store.js` | IndexedDB: `readings` (metadata), `texts` (sentences), `notes`, `kv` (folders). BroadcastChannel keeps tabs and the extension panel in sync. Backup and restore as one JSON file. |
| `speech.js` | Speech engines behind one interface: `start(S, i)`, `pause()`, `stop()`, `setRate()`, `setVoice()`, with hooks `onSentence(i)` (return `false` to stop, used by the sleep timer), `onEnd`, `onError`, `onBusy`. Engines: device (Web Speech, one utterance per sentence), web Kokoro (kokoro-js in a module worker, AudioContext playback, look-ahead cache), native (forwards to the iOS plugin). |
| `kokoro-worker.js` | Loads kokoro-js from jsDelivr and the model from Hugging Face (about 90 MB, cached by the browser); web app only. |

### Data model

- Reading metadata: `{ id, title, folder, n (sentences), words, chapters, outline, pos, notes (count), updated, source, url }`.
- Text: `paras`, an array of paragraphs, each an array of sentences. The sentence index is the universal position: highlighting, saved position, notes, sleep stops, export ranges and native playback all use it.
- Outline: `[{ title, level, sentence }]` from the source's own structure when present, otherwise inferred (heading-like lines, "Chapter N"). Sections and chapters for the sleep timer and "This chapter" export come from it.
- Note: `{ id, readingId, at (sentence), quote, text, created }`, exported as Markdown.

## Chrome extension (`extension/`)

Manifest V3. The side panel is the web app's `index.html`. `background.js` adds right-click "Read this page" and "Read selection", runs the vendored Readability.js in the page through `chrome.scripting`, and hands the result to the panel through `chrome.storage.session`. Host access is optional (`<all_urls>` requested on demand). Web Kokoro is disabled here, because extension pages can't load the model runtime from a CDN.

## iPhone app (`ios/`, Capacitor 9, Swift Package Manager)

### `CheepifySpeech` plugin (playback owner)

- **Methods:** `load`, `play`, `seek`, `pause`, `stop`, `setRate`, `setVoice`, `voices`, `setSleep`, `clearSleep`, `state`, `exportAudio`, `cancelExport`, `exportEstimate`, `saveFile`, `closeReading`, `forgetReading`, `setOpen`.
- **Events:** `sentence`, `state`, `voicesChanged`, `kokoroStatus`, `kokoroStats`, `kokoroSlow`, `exportProgress`, `exportBackground`.
- **Design rule:** JS calls `load` with the whole sentence list (plus paragraph ends and title) once per reading. Native sequences sentences itself, so playback continues while the phone is locked and JS is frozen. JS only mirrors state: the highlight, saved position, sleep display.
- **Audio session:** `.playback` / `.spokenAudio`, set up off the main thread. Background mode audio. Lock-screen and AirPods controls: play, pause, previous and next sentence only (the skip ±N second commands are disabled). Interruptions (calls, Siri) pause and resume; headphones unplugged pauses.
- **Device voices:** `AVSpeechSynthesizer`, one utterance per sentence; the voice list is refreshed on `availableVoicesDidChangeNotification`.
- **Sleep timer:** enforced natively (minutes, or stop at a sentence index for the end of a section, chapter or reading).
- **Position:** saved in UserDefaults so it survives iOS closing the app; on launch the last reading reopens. If iOS kills only the web view (memory pressure), Capacitor reloads the page and the page reattaches to the running player without touching audio.
- **Export:** MP3 via SwiftLAME (LAME). Kokoro samples are written to a temporary file because SwiftLAME takes files. Files go to Documents (visible in Files) and the share sheet.
- `saveFile` backs notes and backups, because the web view can't download.

### `CheepifyKokoro` (default voice)

- sherpa-onnx **1.13.8** OfflineTts with `kokoro-int8-multi-lang-v1_0`, trimmed to English (model, voices, tokens, US lexicon, English espeak-ng data; about 143 to 149 MB). Bundled in the app, fetched by `scripts/fetch-kokoro-model.sh` with a pinned checksum, gitignored.
- 28 English voices; Heart is speaker id 3 (read from the model's `speaker2id` metadata). Kokoro speed is clamped to 0.7 to 2.0.
- At launch: load, warm up, benchmark 2, 3 or 4 threads and keep the fastest, one model in memory at a time.
- Generation in pieces of at most about 150 characters, on a background queue. About 50 seconds of audio are buffered ahead, with a short first piece after play, seek or a voice change. Audio plays through `AVAudioEngine` + `AVAudioPlayerNode` (24 kHz mono float).
- If generation falls behind, silence is scheduled so the engine never goes idle (an idle background app gets suspended).
- Generated audio is cached on disk per reading, voice and speed (cap about 400 MB, cleared on close), reused by replays and MP3 export.
- The model is released on a memory warning while paused. Peak memory on the Mac is about 470 MB.
- A debug line (Voices, Show Kokoro speed) shows the RTF, the seconds buffered ahead and web view restarts.

### Import into the app

- **Share Extension** (`CheepifyShare`): accepts web URLs, text, and PDF, EPUB, Word, text, Markdown and HTML files, including file URLs (how Messages shares PDFs) and untyped data checked by its first bytes. It writes them to an App Group inbox; the app's `CheepifyImport` plugin (`takeInbox`, event `inbox`) moves them in on launch or foreground and opens the newest.
- **Document types:** "Open in Cheepify" for the same file types.
- **Web pages:** `fetchPage` fetches natively (no CORS in the app); Readability.js extracts the article in the web view.

## Build and deploy

- **Web:** GitHub Pages workflow (manual-only until the repo is public). Service worker cache name in `app/sw.js` must be bumped when app files change.
- **Extension:** CI builds the zip as an artifact on every push; load unpacked from `dist/extension`.
- **iPhone:** `npm run ios`, then Run in Xcode with the free Personal Team (7-day installs, wireless install works).
