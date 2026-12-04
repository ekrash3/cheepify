# Chrome Web Store submission (Cheepify 1.0.0)

Everything needed to submit the extension, in the order the Developer Dashboard asks for it. The maintainer submits it by hand (one-time $5 developer registration).

## Before you start

- [ ] The repo is public and the web app is on GitHub Pages, so the privacy policy link works: `https://ekrash3.github.io/cheepify/privacy.html`. (The listing can be drafted before this, but it can't be submitted for review without a working privacy policy URL.)
- [ ] Build the package: `npm run build:ext`. Upload `dist/cheepify-extension-1.0.0.zip` (`dist/` is gitignored; the **Build Chrome extension** workflow on GitHub also attaches the same zip to each run).
- [ ] Optional check: `npm run check:ext` loads `dist/extension` in Chromium and checks the panel works.

## 1. Register (one time)

1. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) and sign in with the Google account that should own the listing.
2. Accept the developer agreement and pay the one-time $5 registration fee.
3. Account, then fill in the publisher name (your name or a team name) and a contact email, and verify the email. Google may ask you to verify your identity; that can take a few days.

## 2. New item

1. **Items, New item**, then upload `dist/cheepify-extension-1.0.0.zip`.

## 3. Store listing

- **Name:** Cheepify (from the manifest)
- **Summary** (from the manifest's description, 132 characters at most):
  > Free, open-source read-aloud. Listen to any article, PDF, Word file or EPUB, with highlighting and voice notes.
- **Description:**

  > Cheepify reads to you. Open it in Chrome's side panel, add the page you're on with one click (or right-click any page or selection), and press play. Each sentence is highlighted as it's read, and your place is saved.
  >
  > • Reads web articles, PDFs, Word files, EPUBs, Markdown and text, or anything you paste.
  > • Made for course readings and reports: two-column PDFs are read in order, and citations, footnotes, tables, captions, page headers and line numbers are skipped. Skipped text stays visible, dimmed, and one click brings it back.
  > • Numbers, dates and money read the way people say them.
  > • Notes on any sentence, and a Notebook that gathers them all, searchable and exportable to Markdown.
  > • Folders, a sleep timer that stops at the end of a chapter, speed from 0.75x to 3x, and any voice your computer has.
  > • Keyboard shortcuts: Space to play, arrows to move, N for a note, Alt+Shift+C to open the panel.
  >
  > Private by design: your readings and notes stay on your computer. No account, no tracking, no ads. Cheepify reads a page only when you ask it to, and sends nothing anywhere.
  >
  > Free and open source (MIT): https://github.com/ekrash3/cheepify
  > Also a web app for iPhone, Android and desktop, with a natural voice: https://ekrash3.github.io/cheepify/

- **Category:** Education (alternative: Accessibility). **Language:** English.
- **Store icon (128 x 128):** `app/icons/icon-128.png`
- **Screenshots (1280 x 800):** `docs/store/store-1-reader.png`, `docs/store/store-2-library.png`, `docs/store/store-3-notebook.png` (regenerate with `npm run screenshots`; they show the panel as the extension runs it, with a device voice).
- **Small promo tile (440 x 280):** `docs/store/promo-tile-440x280.png`
- Marquee promo tile (1400 x 560): optional, skipped.
- **Official URL:** none. **Homepage URL:** `https://github.com/ekrash3/cheepify`. **Support URL:** `https://github.com/ekrash3/cheepify/issues`

## 4. Privacy practices

- **Single purpose:**
  > Read web pages and documents aloud in the side panel, with the current sentence highlighted, notes and a library of readings.
- **Permission justifications:**
  - `sidePanel`: Cheepify's interface is a side panel, opened from the toolbar button or the right-click menu.
  - `activeTab`: when you click "Add this page" or "Add selected text", Cheepify reads the text of the tab you're on, once, to add it to your library.
  - `scripting`: to run Mozilla's Readability (bundled in the extension) in the current tab when you add it, which extracts the article text without menus and ads.
  - `contextMenus`: adds "Read this page in Cheepify" and "Read selection in Cheepify" to the right-click menu.
  - `storage`: hands a page you added from the right-click menu to the side panel (session storage, cleared when used).
  - Optional host permission `<all_urls>`: requested only if a page can't be read with activeTab (for example after the panel has been open across navigations), and only when you ask to add that page. Not granted at install.
- **Remote code:** No. All scripts are packaged in the extension (pdf.js, mammoth, JSZip, Readability are vendored). The extension doesn't load the natural voice, which is web-app only.
- **Data usage:** tick none of the data types. Cheepify doesn't collect or transmit user data; readings, notes and settings are stored locally in the browser. Certify the three statements (no sale of data, no use unrelated to the single purpose, no creditworthiness use).
- **Privacy policy URL:** `https://ekrash3.github.io/cheepify/privacy.html`

## 5. Distribution

- **Visibility:** Public (or Unlisted first, to try the store install with a link).
- **Regions:** all.
- **Pricing:** free.

## 6. Submit

1. **Submit for review.** Reviews usually take a few days; ones with broad host permissions can take longer.
2. When it's approved, add the store link to the README ("As a Chrome extension") and to the web app's extension note.

## Later updates

Bump `version` in `extension/manifest.json` (and `package.json`), run `npm run build:ext`, upload the new zip on the item's **Package** tab, and submit again.
