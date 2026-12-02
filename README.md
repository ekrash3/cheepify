# Cheepify

A free, open-source read-aloud app. Drop in a PDF, Word file, EPUB or article and listen, with the current sentence highlighted, your place saved, and voice notes bookmarked to the sentence you were on.

It runs as:

- **A web app** you can install on your phone or computer (Add to Home Screen, or Install in Chrome/Edge). Works offline.
- **A Chrome extension** that opens in the side panel and adds the page you're reading with one click.

Everything stays on your device. There are no accounts, no servers and no tracking.

## Features

- **Formats:** PDF, Word (.docx), EPUB, HTML, Markdown and plain text, or paste any amount of text.
- **Cleanup for academic readings:** skips in-text citations like (Smith, 2019) and [12], footnote numbers, repeated PDF headers, footers and page numbers, and stops at References. Each one can be turned off.
- **Voices:**
  - Every voice your device and browser offer, best ones first and grouped by language.
  - Optional **Kokoro** natural voices that run on your device (web app only). They download once (about 90 MB) when you switch them on.
- **Reading:** tap any sentence to jump there, speed from 0.75× to 3×, adjustable text size, a time-left estimate, and keyboard shortcuts.
- **Library:** folders, progress bars, and backup and restore as a single JSON file.
- **Sleep timer:** 5 to 60 minutes, or the end of the section, chapter or reading. It always stops at the end of a sentence, and a running timer has a +5 minutes button.
- **Export MP3** (web app): render a whole reading, a chapter or the rest of it with a Kokoro voice, then play it anywhere, including with your phone locked.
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

Open the hosted app (GitHub Pages) and install it from your browser:

- **iPhone / iPad:** Share, then Add to Home Screen.
- **Android:** the Install prompt, or menu, then Install app.
- **Desktop Chrome / Edge:** the install icon in the address bar.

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
```

```
app/                 the web app (deployed to GitHub Pages as-is)
  index.html, styles.css, manifest.webmanifest, sw.js
  js/main.js         UI, reader, library, notes
  js/text.js         cleanup and sentence splitting
  js/importers.js    PDF, Word, EPUB, HTML and text import
  js/store.js        IndexedDB library, notes, backup
  js/speech.js       device voices and the Kokoro engine
  js/kokoro-worker.js  runs Kokoro off the main thread
  vendor/            pdf.js, mammoth, JSZip, Readability (vendored so the extension works offline)
extension/           manifest.json and background.js for the Chrome extension
scripts/             build-extension.mjs
```

When you change files in `app/`, bump `VERSION` in `app/sw.js` so installed copies update.

### Known limits

- Phones stop live web speech when the screen locks. Keep the screen on while listening, or export an MP3. A native iPhone app that reads in Kokoro by default and keeps going while locked is planned in [docs/ios-app-plan.md](docs/ios-app-plan.md).
- Web pages can't use Siri's voices or voices inside other apps, only the voices the system exposes to the browser.
- Kokoro isn't available in the extension, because Chrome extensions can't load the model runtime from a CDN.
- Each browser and device keeps its own library. Use Backup to move readings between them.
- Scanned PDFs without a text layer need OCR first.

## Credits

[pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), [lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0), [mammoth.js](https://github.com/mwilliamson/mammoth.js) (BSD-2-Clause), [JSZip](https://github.com/Stuk/jszip) (MIT), [Readability](https://github.com/mozilla/readability) (Apache-2.0), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and [kokoro-js](https://www.npmjs.com/package/kokoro-js) (Apache-2.0).

## License

MIT
