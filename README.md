# Cheepify

**Free read-aloud for PDFs, Word files, EPUBs, articles and pasted text.** Press play and Cheepify reads to you in a natural voice, highlighting each sentence, keeping your place and your notes. No account, no subscription, no tracking: everything stays on your device.

**Open Cheepify: https://ekrash3.github.io/cheepify/**

<p>
  <img src="docs/screenshots/iphone-reader.png" alt="Cheepify on an iPhone, reading with the current sentence highlighted" width="260">
  <img src="docs/screenshots/desktop-reader.png" alt="Cheepify on a computer, reading a two-column PDF in order" width="520">
</p>

## What it does

- **Reads almost anything:** PDF, Word (.docx), EPUB, web pages, HTML, Markdown and text, or paste text in.
- **A natural voice, free:** Kokoro (the "Heart" voice) runs on your own device. Every voice your device has is in the menu too.
- **Made for course readings:** two-column PDFs are read in order, and citations, footnotes, tables, captions, page headers and line numbers are skipped. Skipped text stays visible, dimmed, and one tap brings it back.
- **Numbers read the way people say them:** "$4.2 billion", "12.5%", "1990-1995", "Chapter IV".
- **Keeps going with the screen locked:** on iPhone, Locked listening prepares the next part as audio, with play, pause and skip on the lock screen.
- **Notes and a Notebook:** press and hold any sentence to add a note; the Notebook collects them all, searchable, and exports to Markdown.
- **Library:** folders, progress, a sleep timer that stops at the end of a chapter, MP3 export, and pronunciations you can teach it.
- **Works offline** once it's open, and installs like an app.

<p>
  <img src="docs/screenshots/iphone-library.png" alt="The library on an iPhone, with readings in folders" width="200">
  <img src="docs/screenshots/iphone-locked-listening.png" alt="Locked listening: prepare the rest of the chapter or the next 15, 30 or 60 minutes" width="200">
  <img src="docs/screenshots/desktop-notebook.png" alt="The Notebook: every note in one place, grouped by folder and reading" width="400">
</p>

## Get it

**On iPhone or iPad**
1. Open the link above in **Safari** or **Chrome** (on iPhone both use Apple's engine, so they work the same).
2. Tap the **Share** button (in Chrome, at the top right of the address bar), then **Add to Home Screen**.
3. Open Cheepify from your home screen. Tap **Open the sample reading** for a two-minute tour.

**On Android:** open the link in Chrome, then tap **Install app** in the menu.

**On a Mac or PC:** open the link in Chrome or Edge and click the install icon in the address bar (or just use it in a tab). In Safari on a Mac: File, **Add to Dock**.

**As a Chrome extension:** *coming to the Chrome Web Store.* It opens in Chrome's side panel and adds the page you're reading with one click.

On a computer, the first time you play the natural voice it downloads once (about 90 MB); on mobile data it asks first. Until it's ready a device voice reads, so play always speaks.

## Quick tour

- **Tap** a sentence to jump there; **double-tap** to play from it.
- **Press and hold** (or right-click) a sentence for a menu: add a note, play from here, copy, skip it, or fix how a word is said.
- **Headphones button** (iPhone): Locked listening. Choose the rest of the chapter or the next 15, 30 or 60 minutes; keep Cheepify open while it prepares, then lock your phone.
- **Moon button:** sleep timer, in minutes or at the end of a section or chapter.
- **Contents** (the list button): jump to a chapter.
- **Your readings:** folders open with the arrow; press and hold a folder or reading to drag it. Pull down to sync.
- **Settings below the add box:** cleanup options, voices, pronunciations, a library folder and backups.

## Privacy

Everything stays on your device: your readings, notes and settings live in your browser (or in a folder you choose). There are no accounts, no servers of Cheepify's own, no analytics and no tracking. The natural voice model downloads from Hugging Face the first time you use it; nothing you read is sent anywhere. Details: [privacy](app/privacy.html) (also in the app).

## FAQ

**Is it really free?** Yes. It's open source (MIT). There's nothing to buy.

**Does it work offline?** Yes, after the first visit. The natural voice works offline once it's downloaded.

**Why does my phone's browser use a device voice?** The natural voice is generated on the device, and phone browsers run it about four times slower than speech. So phones start on the best device voice, and the natural voice prepares ahead instead: pick Heart, press play, choose how much to prepare, and it plays (even with the phone locked). If a quick check shows your device is fast enough, it plays live. If any voice stays silent for 3 seconds, a device voice takes over. For a bug report, use Voices, **Copy debug info**. The iPhone app plays Heart live.

**Why does it stop when my iPhone locks?** iPhones stop web pages, in any browser, from speaking when the screen locks. Use **Locked listening** (the headphones button): it prepares audio ahead, which keeps playing locked.

**Which voice should I use?** Heart, the natural voice, sounds best: the default on computers and in the iPhone app; in phone browsers it prepares ahead. Device voices start instantly and go up to 3x. On iPhone, voices marked Enhanced or Premium (Settings, Accessibility, Spoken Content, Voices) are much better than the defaults.

**My PDF says "scanned pages with no text".** It's a scan: pictures of pages. Run it through text recognition (OCR) first, for example Adobe Acrobat's Scan & OCR, then add the result.

**How do I move my library to another device?** Settings, Backup, Save backup, then Restore backup on the other device. On a computer with Chrome or Edge, you can instead keep the library in a folder (for example in iCloud Drive or Dropbox).

**It mispronounces a name.** Press and hold the word, choose **Pronunciation**, and type how it sounds (for example "boor-DYUH").

**Where do I report a problem?** [Open an issue on GitHub](https://github.com/ekrash3/cheepify/issues).

## License

The web app and the Chrome extension are [MIT](LICENSE). The personal iPhone build links espeak-ng (GPL-3.0) through sherpa-onnx, so if that iPhone app were ever distributed, it would be under GPL-3.0; see [the note](#the-iphone-app-personal-build) below.

---

# For developers

Cheepify is one plain-JS web codebase (`app/`, no build step) that runs as a web app (GitHub Pages), a Chrome extension (side panel), and, wrapped with Capacitor, a personal iPhone app. How it fits together: [docs/architecture.md](docs/architecture.md); decisions and gotchas: [docs/learnings.md](docs/learnings.md); release notes: [CHANGELOG.md](CHANGELOG.md).

### Publishing the web app

Make the repo public, enable Pages under Settings, Pages with **Source = GitHub Actions**, then run the **Deploy web app to GitHub Pages** workflow from the Actions tab (it runs only when started by hand). The service worker serves the app cross-origin isolated, which the natural voice needs to run on several threads; see docs/learnings.md.

### Chrome extension

Until it's on the Chrome Web Store:

1. Download `cheepify-extension-*.zip` from the latest **Build Chrome extension** workflow run (Actions tab), or build it yourself (below), and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the unzipped folder.
3. Click the Cheepify icon (or press Alt+Shift+C) to open the side panel. Right-click any page for **Read this page in Cheepify** or **Read selection in Cheepify**.

Store submission steps: [docs/chrome-web-store.md](docs/chrome-web-store.md).

### The iPhone app (personal build)

The iPhone app is built from Xcode for personal use; it isn't on the App Store. Everyone else uses the web app, which does nearly everything (locked listening covers the lock screen).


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

## Develop

There's no build step for the web app. It's plain HTML, CSS and ES modules.

```bash
npm run dev          # serves app/ at http://localhost:5173
npm run build:ext    # builds dist/extension/ and dist/cheepify-extension-<version>.zip
npm test             # unit tests (node --test): layout, cleanup, skipped text, normalization
npm run check        # page checks in Chromium, WebKit and WebKit at iPhone size (Playwright)
npm run check:kokoro # the natural voice for real: download, playback, MP3, locked listening, speed
npm run a11y         # axe-core accessibility audit, light and dark, Chromium and WebKit
npm run perf         # a synthetic 300-page PDF: import and reader timings
npm run screenshots  # README and Chrome Web Store screenshots (synthetic readings only)
npm run corpus       # import real readings kept outside git and diff the report (see below)
npm run review       # scanned PDFs: page images with layout blocks against the reviewed ground truth
```

The checks use Playwright's Chromium and WebKit (`npx playwright install chromium webkit` once); the corpus uses the Chrome installed on your machine (`CHROME_PATH` to override).

### Test corpus

Real readings are copyrighted, so they stay out of git. `npm run corpus` imports every file in `../local/cheepify-corpus/inputs/` (or `$CHEEPIFY_CORPUS/inputs/`) with the app's own importers and writes one report per reading to `actual/`: the outline, the text one sentence per line in reading order, what was skipped (marked ⊘) and how sentences are spoken where that differs. It compares each report with `expected/` and prints what changed. `--diff <name>` shows the diff, `--update` accepts the current reports, `--only <name>` runs some of them. A web page saved as HTML can have its original URL set in `inputs/corpus.json`.

```
app/                 the web app (deployed to GitHub Pages as-is)
  index.html, styles.css, manifest.webmanifest, sw.js
  js/main.js         UI, reader, library, notes
  js/text.js         cleanup, skipped text, sentence splitting, outlines
  js/pdf-layout.js   PDF page layout: columns, reading order, footnotes, captions, tables
  js/pdf-blocks.js   Scanned PDFs: blocks, labels (sidebars, pull quotes, figures...), order
  js/ocr-fix.js      OCR cleanup before speaking (bullets, numerals, misread words)
  js/speak.js        text normalization before speaking
  js/importers.js    PDF, Word, EPUB, HTML and text import
  js/store.js        IndexedDB library, notes, backup
  js/library.js      library folder: file format and sync rules
  js/library-fs.js   folder access: browser (File System Access), iPhone plugin, in memory
  js/speech.js       device voices and the Kokoro engine
  js/locked.js       locked listening: prepared MP3 segments, timing maps, audio polish, the audio cache
  js/notebook.js     the Notebook: grouping, search and Markdown export
  js/sample.js       the built-in sample reading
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

- Phones stop live web speech when the screen locks; locked listening plays prepared audio instead, so it covers what's prepared (the rest of a chapter, or up to an hour at a time). The iPhone app plays live while locked.
- The natural voice is generated on your device, so it needs a reasonably recent phone or computer; on older ones, prepare audio ahead or use a device voice.
- Web pages can't use Siri's voices or voices inside other apps, only the voices the system exposes to the browser.
- Kokoro isn't available in the extension, because Chrome extensions can't load the model runtime from a CDN.
- Without a library folder, each browser and device keeps its own library (use Backup to move readings). The library folder needs the iPhone app or desktop Chrome or Edge; Safari and Firefox can't open folders, so there it stays per browser.
- Library folder sync happens when the app opens or comes back to the front, not live. If every reading is deleted from the folder, other devices keep their copies, since an empty folder looks the same as an unreachable one.
- Scanned PDFs without a text layer need OCR first.

## Credits

[pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), [lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0), [mammoth.js](https://github.com/mwilliamson/mammoth.js) (BSD-2-Clause), [JSZip](https://github.com/Stuk/jszip) (MIT), [Readability](https://github.com/mozilla/readability) (Apache-2.0), [Capacitor](https://capacitorjs.com) (MIT), [LAME](https://lame.sourceforge.io) via [SwiftLAME](https://github.com/hidden-spectrum/SwiftLAME) (LGPL, iPhone MP3 export; built from source as a Swift package), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and [kokoro-js](https://www.npmjs.com/package/kokoro-js) (Apache-2.0), [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and its `kokoro-int8-multi-lang-v1_0` model export (Apache-2.0), [ONNX Runtime](https://onnxruntime.ai) (MIT), [espeak-ng](https://github.com/espeak-ng/espeak-ng) data (GPL-3.0, bundled in the iPhone app's model folder).

## License

Web app and Chrome extension: [MIT](LICENSE). The iPhone app (`ios/`) links sherpa-onnx, which includes espeak-ng (GPL-3.0); builds of the iPhone app are therefore GPL-3.0 if they are ever distributed. The bundled Kokoro model is Apache-2.0.
