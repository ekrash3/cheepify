# Cheepify architecture

Status as of 2026-12-03 (branch `ios-app`, reading-quality round: issues #6, #10, #11, #12, #14, #15).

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
| `text.js` | Cleanup (citations, footnote numbers, URLs), skipped text (blocks and inline bits, the references or notes section up to the next chapter, heading-free bibliography runs), sentence splitting (`Intl.Segmenter`, long sentences split at ; or ,), heading and chapter markers, outline building and inference, `includeSkips` (put skipped text back and shift positions). |
| `pdf-layout.js` | Pure functions (unit-tested): text items to lines in reading order. Columns are found recursively from a gutter that text sits on both sides of and almost nothing crosses; full-width lines split the page into bands, each read left column then right. Rotated text and margin line numbers are set aside. `classifyLines` marks footnotes, captions, tables (aligned cells or number rows), equations and chart text. |
| `speak.js` | `speakable(text)`: numbers, years, decades, ranges, ordinals, percentages, money, units, dates, times, abbreviations, Roman numerals after numbering words. Applied to every voice; the reader shows the original. |
| `importers.js` | PDF (pdf.js items to `pdf-layout.js`; repeated headers and footers found among each page's two highest and two lowest lines by letters only; larger-font headings that don't run full width; bookmarks; paragraphs rebuilt from line gaps and continued across columns, pages and skipped blocks), web pages (`readPage`: Readability, used by the iPhone app and the corpus), Word (mammoth to HTML for headings), EPUB (JSZip: container, OPF spine, nav or NCX table of contents), HTML, text. Vendored libraries load on demand from `app/vendor/`. |
| `store.js` | IndexedDB: `readings` (metadata), `texts` (sentences and skipped text), `notes`, `kv` (folders). BroadcastChannel keeps tabs and the extension panel in sync. Backup and restore as one JSON file. Every write is mirrored to the library folder when one is chosen; `quiet` is the same writes for the folder to apply without echoing back. |
| `library.js` | The library folder (issue #17, `storage-plan.md` on `main`): the on-disk format and the sync rules (`createLibrary(fs, store.quiet)`: `scan()`, `mirror` hooks, `flush()`). Pure, unit-tested. |
| `library-fs.js` | File access for it: `memoryFs` (tests), `webFs` (File System Access, desktop Chrome and Edge, web app and extension), `nativeFs` (the iPhone plugin's `lib*` methods). |
| `speech.js` | Speech engines behind one interface: `start(S, i)`, `pause()`, `stop()`, `setRate()`, `setVoice()`, with hooks `onSentence(i)` (return `false` to stop, used by the sleep timer), `onEnd`, `onError`, `onBusy`. Engines: device (Web Speech, one utterance per sentence), web Kokoro (kokoro-js in a module worker, AudioContext playback, look-ahead cache), native (forwards to the iOS plugin). |
| `kokoro-worker.js` | Loads kokoro-js from jsDelivr and the model from Hugging Face (about 90 MB, cached by the browser); web app only. |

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
- Readings already on the device when a folder is chosen are written into it (the plan's "Move my readings there"). "This device only" disconnects and keeps both copies.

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

### Library folder (`CheepifyLibrary.swift`)

Extension methods on `CheepifySpeech`: `libChoose` (`UIDocumentPickerViewController` for a folder, saves a security-scoped bookmark), `libInfo`, `libForget`, `libList`, `libRead` (text or base64), `libWrite`, `libRemove`, `libMove`. Paths are relative to the bookmarked folder and can't climb out of it. Reads, writes and deletes go through `NSFileCoordinator`; iCloud placeholders (`.name.icloud`) are listed under their real name and downloaded on read. iCloud Drive through the Files picker needs no iCloud entitlement, so it works on the free Personal Team.

## Tests

- `npm test`: unit tests with `node --test` for `pdf-layout.js`, `text.js` (skips, cleanup, `includeSkips`), `speak.js` and `library.js` (two fake devices sharing an in-memory folder). No DOM needed.
- `npm run check`: headless Chrome (puppeteer-core with the installed Chrome) opens the web app, imports `tests/fixtures/two-column.pdf` (generated by `tests/fixtures/make-pdf.mjs`, synthetic) and `sample.html`, and checks reading order, skipped blocks, include and its persistence, the hide toggle, that the device voice gets normalized text, and the library folder end to end (the browser's private file system stands in for a picked folder: readings written, a dropped file imported, a change from another device applied).
- `npm run corpus`: the maintainer's real readings, outside git in `../local/cheepify-corpus/` (`inputs/`, `actual/`, `expected/`, plus `history/` snapshots per step). Reports are diffable text; see the README.

## Build and deploy

- **Web:** GitHub Pages workflow (manual-only until the repo is public). Service worker cache name in `app/sw.js` must be bumped when app files change.
- **Extension:** CI builds the zip as an artifact on every push; load unpacked from `dist/extension`.
- **iPhone:** `npm run ios`, then Run in Xcode with the free Personal Team (7-day installs, wireless install works).
