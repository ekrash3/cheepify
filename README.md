# Cheepify

A free, open-source read-aloud app. Drop in a PDF, Word file, EPUB or article and listen, with the current sentence highlighted, your place saved, and voice notes bookmarked to the sentence you were on.

It runs as:

- **A web app** you can install on your phone or computer (Add to Home Screen, or Install in Chrome/Edge). Works offline.
- **A Chrome extension** that opens in the side panel and adds the page you're reading with one click.
- **An iPhone app** (installed from Xcode) that reads in the natural Kokoro voice by default and keeps reading with the screen locked, with play/pause on the lock screen.

Everything stays on your device. There are no accounts, no servers and no tracking.

## Features

- **Formats:** PDF, Word (.docx), EPUB, HTML, Markdown and plain text, or paste any amount of text.
- **Cleanup for academic readings:** reads two- and three-column PDFs column by column, and skips in-text citations like (Smith, 2019) and [12], footnote numbers, footnotes, figure and table captions, tables, chart text, line numbers, equations, repeated headers, footers and page numbers, sideways margin text, and References or Notes sections. Each one can be turned off in Cleanup options.
- **Skipped text stays visible:** it's shown dimmed in the reader and isn't read aloud. Tap it to include it (or every one like it) from then on, or hide skipped text entirely.
- **Reads numbers the way people say them:** years, ranges, money, percentages, units, dates, times, abbreviations like "et al." and "e.g.", and Roman numerals like "Chapter IV", for every voice.
- **Voices:**
  - Every voice your device and browser offer, best ones first and grouped by language.
  - Optional **Kokoro** natural voices that run on your device (web app only). They download once (about 90 MB) when you switch them on.
- **Reading:** tap any sentence to jump there, double-tap to play from it, speed from 0.75× to 3×, adjustable text size, a time-left estimate, and keyboard shortcuts.
- **Chapters:** each reading gets an outline: the EPUB table of contents, PDF bookmarks (or headings set in a larger font), Word heading styles, web page headings, or heading and "Chapter 3" lines in plain text. **Contents** lists it and jumps there, the header shows the current chapter, and the progress bar marks where chapters start.
- **Library:** collapsible folders you reorder by press-and-drag (drag readings into them too), Mark complete with a Show completed filter, progress bars, and backup and restore as a single JSON file. Going back to the library keeps the reading playing, with a mini player at the bottom.
- **Library folder:** keep the library in a folder in iCloud Drive, Google Drive or Dropbox (iPhone app, and Chrome or Edge on a computer), so readings, places and notes match across devices. Cheepify folders are real folders there (Strategy in the app is `Cheepify/Strategy` in Finder), each reading is a plain folder with your notes in `notes.md`, and a PDF dropped into a folder is added to it. Pull down on your readings to sync.
- **Sleep timer:** 5 to 60 minutes, or the end of the section, chapter or reading. It always stops at the end of a sentence, and a running timer has a +5 minutes button.
- **Export MP3**: render a whole reading, a chapter or the rest of it, then play it anywhere. The web app uses a Kokoro voice. The iPhone app uses any iPhone voice and saves to Files, On My iPhone, Cheepify.
- **Notes:** add a note with the note button, the **N** key, a long-press on a sentence (touch) or a right-click (mouse). Dictation works where the browser supports it (Chrome, Edge). On iPhone, use the keyboard's microphone. Each reading's notes export as Markdown.

### Keyboard shortcuts

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | Previous / next sentence |
| N | Add a note at the current sentence |
| Cmd/Ctrl + Enter | Save the note |
| Esc | Close the note |
| Alt + Shift + C | Open the extension's side panel |

## Use it

### Web app

Open the hosted app (GitHub Pages) and install it from your browser.

To publish it: make the repo public, enable Pages under Settings, Pages with **Source = GitHub Actions**, then run the **Deploy web app to GitHub Pages** workflow once from the Actions tab. It runs only when started by hand.

Install it from your browser:

- **iPhone / iPad:** Share, then Add to Home Screen.
- **Android:** the Install prompt, or menu, then Install app.
- **Desktop Chrome / Edge:** the install icon in the address bar.

### iPhone app

The iPhone app wraps the web app with [Capacitor](https://capacitorjs.com) and adds a native player (`ios/App/App/CheepifySpeech.swift`). It holds the whole reading, so it keeps going after the phone locks.

- **Kokoro is the default voice (Heart).** It runs on the phone through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), with 28 English Kokoro voices (US and UK). Every voice iOS offers follows in the menu, Premium and Enhanced first, and voices you download in Settings appear without a restart. Kokoro goes up to 2×; device voices go to 3×.
- You also get lock-screen and AirPods controls (previous and next sentence), a sleep timer that works while locked, pausing for calls, and MP3 export to the Files app (Kokoro by default, or any device voice).
- **How Kokoro keeps up:** the model loads and warms up when the app opens. The first launch also measures which thread count is fastest on your phone, which takes a few seconds. Playback starts with a short first piece of the sentence, then keeps about 50 seconds of audio generated ahead. Generated audio is cached on disk for the open reading, so pause, rewind, re-reading and MP3 export reuse it. The cache is cleared when you close the reading, and it's capped at 400 MB. If generation ever falls behind, the player fills the gap with silence instead of stopping, so iOS keeps it running while the phone is locked. To check, turn on Voices, **Show Kokoro speed**: an RTF below 1.0 means it's keeping up.
- **Add readings from other apps:** pick **Cheepify** in the share sheet for a web page, selected text, or a PDF, EPUB, Word, HTML or text file, from Files, Mail, Messages, Safari and other apps. If it isn't in the row of apps, scroll to the end, tap **More**, and turn it on. Cheepify imports it the next time you open it, then opens the newest one. Web pages are fetched by the app and cleaned up with Readability. Files also offer **Open in Cheepify**. Sharing uses an App Group (`group.com.ekrash.cheepify`), which a free Personal Team can sign.
- If iOS closes the app while it's reading in the background, Cheepify reopens that reading at the sentence it reached. If iOS only closes the web page to save memory while Kokoro is reading, the page comes back on the reading, following the audio that kept playing.
- **The model is bundled in the app**, not downloaded on first launch. It's `kokoro-int8-multi-lang-v1_0` from sherpa-onnx's [tts-models release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models) (Kokoro-82M v1.0, int8, Apache-2.0). Only the English parts are kept, about 143 MB: the model, voices, tokens, the US English lexicon and the English espeak-ng dictionary. `npm run ios` downloads it into `ios/App/App/kokoro/` (gitignored, checksum-pinned) the first time.
- sherpa-onnx is pinned to **1.13.8**. Its 2.x releases skip any word that's missing from the lexicon, such as names, numbers and much of an academic vocabulary. 1.13.8 falls back to espeak-ng for those words.

You need a Mac with Xcode and a free Apple ID. There's no App Store involved.

```bash
npm install
npm run ios            # fetches the Kokoro model if missing, copies app/ into the iOS project, opens Xcode
```

The first Xcode build also downloads sherpa-onnx and onnxruntime (Swift packages, about 50 MB).

1. In Xcode, open Settings, then Accounts, and add your Apple ID. A free Personal Team works.
2. Select the **App** target, then **Signing & Capabilities**. Set Team to your Personal Team. If Xcode says the bundle ID `com.ekrash.cheepify` is taken, change it to something unique. Background Modes (Audio) is already on.
3. On the iPhone: connect it by cable once and tap **Trust**. Then turn on Settings, Privacy & Security, **Developer Mode**. The phone restarts.
4. Pick the iPhone as the run destination and press **Run**. The first time, trust the developer certificate on the phone: Settings, General, VPN & Device Management.
5. Optional: in Xcode, open Window, then Devices and Simulators, and check **Connect via network** so later installs work over Wi-Fi.
6. The first time, Xcode registers two app IDs (the app and its share extension) and the App Group. Both targets use the same Team. Free installs expire after 7 days. When Cheepify stops opening, open the project and press Run again. Your library and notes survive, because the bundle ID stays the same.

After changing anything in `app/`, run `npm run sync:ios` (or `npm run ios`) before you build in Xcode.

For more device voices, go to Settings, Accessibility, Spoken Content, Voices, English. Download a voice marked Enhanced or Premium, and it appears in Cheepify's menu. Siri's own voices aren't available to apps.

### Chrome extension

Until it's on the Chrome Web Store:

1. Download `cheepify-extension-*.zip` from the latest **Build Chrome extension** workflow run (Actions tab), or build it yourself (below), and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the unzipped folder.
3. Click the Cheepify icon (or press Alt+Shift+C) to open the side panel. Right-click any page for **Read this page in Cheepify** or **Read selection in Cheepify**.

The extension asks for permission to read a page only when you add one.

## Develop

There's no build step for the web app. It's plain HTML, CSS and ES modules.

```bash
npm run dev          # serves app/ at http://localhost:5173
npm run build:ext    # builds dist/extension/ and dist/cheepify-extension-<version>.zip
npm test             # unit tests (node --test): layout, cleanup, skipped text, normalization
npm run check        # headless Chrome page checks with the synthetic fixtures in tests/fixtures/
npm run corpus       # import real readings kept outside git and diff the report (see below)
```

The page checks and the corpus use the Chrome installed on your machine (`CHROME_PATH` to override).

### Test corpus

Real readings are copyrighted, so they stay out of git. `npm run corpus` imports every file in `../local/cheepify-corpus/inputs/` (or `$CHEEPIFY_CORPUS/inputs/`) with the app's own importers and writes one report per reading to `actual/`: the outline, the text one sentence per line in reading order, what was skipped (marked ⊘) and how sentences are spoken where that differs. It compares each report with `expected/` and prints what changed. `--diff <name>` shows the diff, `--update` accepts the current reports, `--only <name>` runs some of them. A web page saved as HTML can have its original URL set in `inputs/corpus.json`.

```
app/                 the web app (deployed to GitHub Pages as-is)
  index.html, styles.css, manifest.webmanifest, sw.js
  js/main.js         UI, reader, library, notes
  js/text.js         cleanup, skipped text, sentence splitting, outlines
  js/pdf-layout.js   PDF page layout: columns, reading order, footnotes, captions, tables
  js/speak.js        text normalization before speaking
  js/importers.js    PDF, Word, EPUB, HTML and text import
  js/store.js        IndexedDB library, notes, backup
  js/library.js      library folder: file format and sync rules
  js/library-fs.js   folder access: browser (File System Access), iPhone plugin, in memory
  js/speech.js       device voices and the Kokoro engine
  js/kokoro-worker.js  runs Kokoro off the main thread
  vendor/            pdf.js, mammoth, JSZip, Readability (vendored so the extension works offline)
  vendor/capacitor.js  Capacitor's runtime, loaded only inside the iPhone app
extension/           manifest.json and background.js for the Chrome extension
ios/                 the iPhone app (Capacitor). CheepifySpeech.swift is the native player
capacitor.config.json
scripts/             build-extension.mjs, check.mjs (page checks), corpus.mjs (test corpus),
                     library-add.mjs (import files on the computer straight into a library folder)
tests/               unit tests and small synthetic fixtures
```

When you change files in `app/`, bump `VERSION` in `app/sw.js` so installed copies update.

### Known limits

- Phones stop live web speech when the screen locks. In the web app, keep the screen on or export an MP3. The iPhone app doesn't have this limit ([docs/ios-app-plan.md](docs/ios-app-plan.md)).
- Web pages can't use Siri's voices or voices inside other apps, only the voices the system exposes to the browser.
- Kokoro isn't available in the extension, because Chrome extensions can't load the model runtime from a CDN.
- Without a library folder, each browser and device keeps its own library (use Backup to move readings). The library folder needs the iPhone app or desktop Chrome or Edge; Safari and Firefox can't open folders, so there it stays per browser.
- Library folder sync happens when the app opens or comes back to the front, not live. If every reading is deleted from the folder, other devices keep their copies, since an empty folder looks the same as an unreachable one.
- Scanned PDFs without a text layer need OCR first.

## Credits

[pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), [lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0), [mammoth.js](https://github.com/mwilliamson/mammoth.js) (BSD-2-Clause), [JSZip](https://github.com/Stuk/jszip) (MIT), [Readability](https://github.com/mozilla/readability) (Apache-2.0), [Capacitor](https://capacitorjs.com) (MIT), [LAME](https://lame.sourceforge.io) via [SwiftLAME](https://github.com/hidden-spectrum/SwiftLAME) (LGPL, iPhone MP3 export; built from source as a Swift package), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and [kokoro-js](https://www.npmjs.com/package/kokoro-js) (Apache-2.0), [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and its `kokoro-int8-multi-lang-v1_0` model export (Apache-2.0), [ONNX Runtime](https://onnxruntime.ai) (MIT), [espeak-ng](https://github.com/espeak-ng/espeak-ng) data (GPL-3.0, bundled in the iPhone app's model folder).

## License

MIT
