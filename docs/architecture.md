# Cheepify architecture

Status as of 2026-12-03 (branch `ios-app`, reading-quality round: issues #6, #10, #11, #12, #14, #15).

## One codebase, three shells

```
app/  (plain HTML, CSS, ES modules; no build step)
  ├── served as-is ............ web app (https://ekrash3.github.io/cheepify/), installable, offline via sw.js
  ├── copied + extension/ ..... Chrome extension (side panel), by scripts/build-extension.mjs
  └── copied by Capacitor ..... iPhone app (ios/), with native plugins for playback and import
```

The UI, library, importers, cleanup, notes, folders and sleep timer are all the web code in `app/`. Each shell only adds what the browser can't do.

## Web modules (`app/js/`)

| Module | Job |
|---|---|
| `main.js` | UI: library (collapsible folders, hold-drag, complete), reader, long-press menu, notes, Notebook screen, sleep timer, MP3 export, locked listening, pronunciations, mini player, first run, dialogs and focus, shell detection (web, extension, native). |
| `notebook.js` | The Notebook (#18): `groupNotes` (folders, then Unfiled; newest activity first; search and folder filter) and Markdown export (one reading = its `notes.md`; a folder or everything nests headings). Pure, unit-tested. |
| `discover.js`, `discover-ui.js` | Discover (iPhone). `data/sources.json` is the catalog (`checked` = feed seen working; the phone reports the rest under Sources). `scanFeeds` (Swift, `FeedParser`) fetches and parses feeds (or a section page's links, for sites without one), `checkFree` reads each article's own free or locked label so subscriptions can show their free articles, debug builds save a source report as `.discover.json` in the library folder, `closeness` scores headlines against readings with `NLEmbedding`; `pick` mixes that with shared words, freshness and each source's history, with caps per source, topic and reading, and two wildcards. State is in localStorage. `CheepifySites.swift` has the sign-in browser (`openSite`), the unseen signed-in page load (`loadSignedIn`, used only for sites the person signed in to) and `haptic`. The iPhone tab bar is `setTab` in `main.js` plus the `.native` rules in `styles.css`. |
| `motion.js` | iPhone movement: `nav` (reader push/pop with View Transitions), `slide` (tabs, topics), `flip` (lists close up around a change), `dragSheets`. The change runs a frame later in `nav`, so nothing after it may rely on the new screen being visible. Don't give the bars their own `view-transition-name`: WebKit draws them underneath. `buzz` and the `FEEL` table in `main.js` say what each control feels like. |
| `summary.js` | A two-voice summary at 5, 10 or 20 minutes. Pure, with the model passed in as `ask`: splits the reading by its outline into pieces of up to 1,300 words, takes notes first when there are too many pieces, asks for `A:` and `B:` turns, halves a piece the model finds too long, tries a refused piece again and then counts it as left out. The second voice's sentences are saved on the reading as `alt`, and every engine and export reads them. |
| `locked.js` | Locked listening and audio polish: `planRange` and `estimate`, `renderSegment` (batched Kokoro calls split at the pause by `splitParts`, `polish` = loudness to -16 dBFS voiced RMS, soft limiter, fades; `pauseAfter` by punctuation; lamejs at 64 kbps; a `{ i, t }` timing map), `sentenceAt`, and the IndexedDB segment cache (`cheepify-audio`, 500 MB, least recently used out). Shared by MP3 export. |
| `sample.js` | The built-in sample reading for first visits. |
| `text.js` | Cleanup (citations, footnote numbers, URLs), skipped text (blocks and inline bits, the references or notes section up to the next chapter, heading-free bibliography runs), sentence splitting (`Intl.Segmenter`, long sentences split at ; or ,), heading and chapter markers, outline building and inference, `includeSkips` (put skipped text back and shift positions). |
| `pdf-layout.js` | Pure functions (unit-tested): text items to lines in reading order. Columns are found recursively from a gutter that text sits on both sides of and almost nothing crosses; full-width lines split the page into bands, each read left column then right. Rotated text and margin line numbers are set aside. `classifyLines` marks footnotes, captions, tables (aligned cells or number rows), equations and chart text. |
| `speak.js` | `applyPronunciations(text, list)` (the editable list, #7), then `speakable(text)`: numbers, years, decades, ranges, ordinals, percentages, money, units, dates, times, abbreviations, Roman numerals after numbering words. Applied to every voice; the reader shows the original. |
| `pdf-blocks.js` | Scanned PDFs only (an OCR text layer: every style has ascent 1 and descent 0). Pure functions (unit-tested): line fragments to blocks by geometry (steady pitch, similar height, x-overlap; same-line pieces of justified text joined unless a gutter shows above or below), the body's line height and column width by character count, then labels: body, heading, summary, sidebar, pull quote, figure, caption, table, footnote, header/footer, margin note, front and back matter. Order is column by column within bands. Emits lines with `label` and a skip `kind`; sidebars become `aside` skips read at the end of their section when Read asides is on. |
| `ocr-fix.js` | OCR cleanup for scans, after paragraphs are built: bullets, Roman section numbers, misread words (only to real words the document uses often), line-end hyphens. "Real word" is a Bloom filter of web2 (`app/data/words.bin`, built by `scripts/build-words.mjs`), fetched when a scan opens. |
| `importers.js` | PDF (pdf.js items to `pdf-layout.js`; repeated headers and footers found among each page's two highest and two lowest lines by letters only; larger-font headings that don't run full width; bookmarks; paragraphs rebuilt from line gaps and continued across columns, pages and skipped blocks), web pages (`readPage`: Readability, used by the iPhone app and the corpus), Word (mammoth to HTML for headings), EPUB (JSZip: container, OPF spine, nav or NCX table of contents), HTML, text. Vendored libraries load on demand from `app/vendor/`. |
| `store.js` | IndexedDB: `readings` (metadata), `texts` (sentences and skipped text), `notes`, `kv` (folders). BroadcastChannel keeps tabs and the extension panel in sync. Backup and restore as one JSON file. Every write is mirrored to the library folder when one is chosen; `quiet` is the same writes for the folder to apply without echoing back. |
| `library.js` | The library folder (issue #17, `storage-plan.md` on `main`): the on-disk format and the sync rules (`createLibrary(fs, store.quiet)`: `scan()`, `mirror` hooks, `flush()`). Pure, unit-tested. |
| `library-fs.js` | File access for it: `memoryFs` (tests), `webFs` (File System Access, desktop Chrome and Edge, web app and extension), `nativeFs` (the iPhone plugin's `lib*` methods). |
| `speech.js` | Speech engines behind one interface: `start(S, i)`, `pause()`, `stop()`, `setRate()`, `setVoice()`, with hooks `onSentence(i)` (return `false` to stop, used by the sleep timer), `onEnd`, `onError`, `onBusy`. Engines: device (Web Speech, one utterance per sentence), web Kokoro (kokoro-js in a module worker, AudioContext playback, look-ahead cache), native (forwards to the iOS plugin). |
| `kokoro-worker.js` | Loads kokoro-js from jsDelivr and the model from Hugging Face (about 90 MB, cached by the browser); web app only. The default web voice (Heart): `main.js` downloads it on the first play (`ensureKokoro`, asking first on mobile data or Data Saver). |

### Service worker and cross-origin isolation

`app/sw.js` caches the app shell (offline after the first visit) and adds `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` to the app's own responses, which GitHub Pages can't set. Isolation enables SharedArrayBuffer, so onnxruntime-web runs Kokoro on several threads (RTF about 0.6 in Chromium and 0.85 in WebKit on an M-series Mac, against 1.2 and 1.4 single-threaded). The model (Hugging Face) and kokoro-js (jsDelivr) are CORS requests, which isolation allows; the service worker relays jsDelivr files itself because Safari refuses a cross-origin module import in an isolated worker otherwise. The first visit becomes isolated after one reload when the service worker takes over, only in its first four seconds and before any input.

### Data model

- Reading metadata: `{ id, title, folder, n (sentences), words, chapters, outline, pos, done, doneAt, notes (count), updated, source, url }`. `done` (Mark complete) hides it unless Show completed is on; it syncs through state.json like the position.
- Library screen: folders in the order of the `folders` list (hold a folder header and drag to reorder; the order syncs through library.json), each collapsible (open state is per device, in prefs), then Unfiled. Hold a reading and drag it onto a folder to move it.
- Text: `paras`, an array of paragraphs, each an array of sentences, plus `skips`. The sentence index is the universal position: highlighting, saved position, notes, sleep stops, export ranges and native playback all use it.
- Skipped text: `{ at, kind, text }` for a block shown before sentence `at` (footnote, caption, figure, table, equation, linenum, header, margin, references), or `{ at, off, kind, text }` for an inline bit at character `off` of sentence `at` (cite, footnum). Skipped text never gets a sentence index, so playback and native never see it. Including it (`includeSkips`) inserts the sentences and shifts notes, the saved position, the outline and chapters; the native player is reloaded. Each kind maps to a Cleanup option (`SKIP_OPTION`); with the option off, importers' skipped blocks are read as ordinary text.
- Spoken text: `main.js` keeps `S` (as shown) and `SP = S.map(speakable)`; every engine and export gets `SP`.
- Outline: `[{ title, level, sentence }]` from the source's own structure when present, otherwise inferred (heading-like lines, "Chapter N"). Sections and chapters for the sleep timer and "This chapter" export come from it.
- Note: `{ id, readingId, at (sentence), quote, text, created, t (last change) }`, exported as Markdown.

### Library folder

Optional. The folder is the source of truth for readings in it; IndexedDB stays the fast local copy and the fallback.

```
<picked folder>/Cheepify/         (or the picked folder itself if it is named Cheepify or already holds a library)
  library.json                    { format: 2, id, folders, foldersT }
  README.txt
  Strategy/                       a Cheepify folder = a directory (made in the app or in Finder)
    What Is Strategy (Porter)/    a reading = a directory holding reading.json
      reading.json                text, skips, outline, chapters (written at import and when the text changes)
      state.json                  pos, title, updated, st, device (small, written after changes)
      notes.json                  notes plus 30-day deletion tombstones
      notes.md                    the same notes, readable
      original.<ext>              the imported file
    <dropped file>.pdf            imported into Strategy on the next sync, then moved into its reading
  <reading>/                      readings in no folder sit at the top level
```

- **When it syncs:** on launch, when the app or tab comes back to the front, after Sync now. Local changes are written as they happen (position after 1.5 s, and at once when the app goes to the background).
- **Folders are directories.** Where a reading sits is its folder: moving it in the app moves its directory (`libMove` on iPhone, copy and remove in the browser), and moving it in Finder moves it in the app. A directory made in Finder becomes a folder; a folder removed in the app loses its directory once empty. Format 1 libraries (everything under `Readings/`) are moved into this layout on the first sync.
- **Conflicts:** position and title follow the newer `st`. Notes merge by id (newer `t` wins) minus tombstones. The folders list follows the newer `foldersT`, and a folder first seen on a reading is added.
- **Rescan cost:** known readings read only `state.json` and `notes.json`; `reading.json` is read once per new reading.
- **Deletes:** a linked reading whose folder is gone is removed locally, except when the listing has no readings at all (folder unavailable), which never wipes the library.
- Readings already on the device when a folder is chosen are written into it (the plan's "Move my readings there"). "Stop syncing" disconnects and keeps both copies.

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
- **Export:** AAC in an .m4a with Apple's encoder (`encodeAAC` in CheepifySpeech.swift), from a temporary PCM file. Files go to Documents (visible in Files). It runs as a background task on iOS 26 and later.
- `saveFile` backs notes and backups, because the web view can't download.

### `CheepifyKokoro` (default voice)

- sherpa-onnx **2.0.4** OfflineTts with `kokoro-multi-lang-v1_0`, trimmed to English (model, voices, tokens, US word list; about 198 MB, weights at half precision). Bundled in the app, fetched by `scripts/fetch-kokoro-model.sh` with a pinned checksum, gitignored.
- **Pronunciation** (`ios/App/App/G2P/EnglishG2P.swift`, data in `g2p-model/`): Kokoro's word list, then -s/-ed/-ing rules, then names from the CMU dictionary, then other endings and compounds, then a 3 MB neural model (swift-bart-g2p), then spelling it out. The engine only ever gets phonemes.
- **Summaries** (`CheepifySummary.swift`): answers one prompt at a time with Apple's on-device model. Built with `#if canImport(FoundationModels)` and checked for iOS 26, so older phones still run the app; the button is hidden where the phone can't do it.
- **Scans and photos** (`CheepifyOCR.swift`): pages with no text are drawn by pdf.js, recognized by Apple's Vision on the phone, and laid out by `pdf-blocks.js` like any scan (`setRecognizer` in importers.js).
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

### Library folder (`CheepifyLibrary.swift`)

Extension methods on `CheepifySpeech`: `libChoose` (`UIDocumentPickerViewController` for a folder, saves a security-scoped bookmark), `libInfo`, `libForget`, `libList`, `libRead` (text or base64), `libWrite`, `libRemove`, `libMove`. Paths are relative to the bookmarked folder and can't climb out of it. Reads, writes and deletes go through `NSFileCoordinator`; iCloud placeholders (`.name.icloud`) are listed under their real name and downloaded on read. iCloud Drive through the Files picker needs no iCloud entitlement, so it works on the free Personal Team.

## Tests

- `npm test`: unit tests with `node --test` for `pdf-layout.js`, `pdf-blocks.js` (synthetic scanned pages), `ocr-fix.js`, `text.js` (skips, cleanup, `includeSkips`, `excludeSentences`), `speak.js` (with pronunciations), `library.js` (two fake devices sharing an in-memory folder), `notebook.js`, `locked.js`, and a hygiene test (no Apple team ID in the Xcode project). No DOM needed.
- `npm run check`: Playwright runs the web app in Chromium, desktop WebKit and WebKit at iPhone 17 size with touch, with synthetic fixtures (`tests/fixtures/`): reading order, skipped text and including it, normalization, Contents, double-tap, the long-press menu and skips, the end-of-chapter sleep timer, the mini player, pronunciations, the Notebook, folders with hold-drag (mouse and touch), complete, backup and restore, first run, the install tip, import errors, offline, keyboard focus in sheets, and (Chromium) the library folder, including a library the iPhone app wrote (`tests/fixtures/library-from-iphone`). `CHEEPIFY_URL=https://ekrash3.github.io/cheepify/` runs it against the live site.
- `npm run check:kokoro`: the real model (profiles in `../local/cheepify-pw`): Heart by default, first play with download progress, RTF, MP3 export, locked listening (prepare, play, highlight, Media Session, cache), the data-saver prompt. Also takes `CHEEPIFY_URL`.
- `npm run check:ext` (after `npm run build:ext`): the built extension in Chromium. `npm run a11y`: axe-core, light and dark, Chromium and WebKit. `npm run perf`: a synthetic 300-page PDF. `npm run screenshots`: README and store images.
- `npm run corpus`: the maintainer's real readings, outside git in `../local/cheepify-corpus/` (`inputs/`, `actual/`, `expected/`, plus `history/` snapshots per step). Reports are diffable text; see the README.

## Build and deploy

- **Web:** the repo is public; run the **Deploy web app to GitHub Pages** workflow (manual) to publish `app/` to https://ekrash3.github.io/cheepify/. Bump `VERSION` in `app/sw.js` when app files change.
- **Extension:** CI builds the zip as an artifact on every push; load unpacked from `dist/extension`. Chrome Web Store steps: `docs/chrome-web-store.md`.
- **iPhone:** `npm run ios`, then Run in Xcode with the free Personal Team (7-day installs, wireless install works).
