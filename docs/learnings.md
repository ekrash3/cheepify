# Cheepify: decisions and learnings

Newest context first within each section. Dates are when the thing was learned or decided.

## Product decisions (the maintainer)

- **2026-12-01:** Build it as a Speechify replacement for his readings (coursepacks, articles). Started as a Claude artifact, then an open-source repo, `ekrash3/cheepify` (private until ready).
- **2026-12-01:** Name: Cheepify. The Speechify trademark risk was raised; the maintainer doesn't mind.
- **2026-12-02:** **Kokoro is the default voice everywhere it's supported**, with every other voice on the device discovered and offered after it.
- **2026-12-02:** iPhone install: free Xcode Personal Team (7-day re-run), no SideStore. **No TestFlight or App Store for now** (both need the $99 program). Others get the web app by link; Android APK is a later option.
- **2026-12-02:** Must have: lock-screen playback, a sleep timer (minutes, end of section, chapter or reading), MP3 export, share from other apps, double-tap to play from a sentence, chapters and sections, a mini player.
- **2026-12-03:** Long-press opens a menu (Add note, Skip things like this); a Notebook view with a section per reading (issues #13 and #18).
- **2026-12-02:** Library location choice (on device, iCloud Drive, any Files folder, desktop folder) planned in `docs/storage-plan.md`; Notion only as a later notes export.
- **2026-12-03:** Backlog lives in GitHub Issues on the repo.

## Platform constraints (why the architecture looks like this)

- **iOS suspends a web page's JavaScript and speech when the phone locks.** Web Speech and Web Audio stop. Hence the native app, with the native side owning the sentence queue.
- **iOS does keep an `<audio>` element playing while locked,** with Media Session controls. That's the basis of the planned web "Prepare for locked listening" mode (pre-rendered audio).
- **An idle background audio app gets suspended within about 30 seconds,** and may then be killed. If Kokoro falls behind, schedule silence instead of letting the engine stop.
- **iOS can kill just the WKWebView content process under memory pressure.** Capacitor reloads the page, which looked like "landing on the library". The page must reattach to the running native player.
- **Web views can't download files** in the app, so exports go through a native `saveFile` and the share sheet.
- **Messages shares PDFs as file URLs,** not data. A share extension activation rule that only accepts plain links or typed data won't show Cheepify there.
- **The free Personal Team can use App Groups** (verified with a signed build), so the share extension works without the $99 program. The built-in iCloud container needs the paid program; use the Files folder picker instead.
- **Extension pages can't load code from a CDN** (MV3 CSP), so libraries are vendored and web Kokoro is web-app only.
- **Web pages can't fetch other sites** from a sandboxed artifact or a plain web app (CORS). The extension (Readability in the page) and the native app (`fetchPage`) can.
- **Pages on a private repo needs a paid GitHub plan.** The Pages workflow is manual-only until the repo goes public.
- **Claude-artifact capabilities** (Claude voices, database sync, dictation) only exist inside claude.ai; the open-source version replaces them with device voices, Kokoro, IndexedDB and Web Speech recognition.

## Kokoro and sherpa-onnx

- **Pin sherpa-onnx at 1.13.8.** 2.x's Kokoro front end silently skips words missing from its lexicon ("articles", "1985", "Bourdieu", "Neoliberalization", "42" in a test). 1.13.8 falls back to espeak-ng.
- **Model:** `kokoro-int8-multi-lang-v1_0` trimmed to English (about 143 MB). The smaller English-only model doesn't include Heart. Heart is speaker id 3, read from `speaker2id`, never guessed.
- **Speed:** RTF about 0.5 on an M-series Mac with 2 threads; slower on the phone. One sentence-length generation can take about 4.7 s, so start with a short first piece (about 1 s) and buffer about 50 s ahead.
- **Memory:** about 400 MB loaded, peaks near 775 MB on long sentences. Generating in pieces of at most about 150 characters and benchmarking one model at a time cut the peak to about 470 MB.
- **espeak-ng is GPL-3.0.** It doesn't matter for a personal install; distributed iOS builds would be GPL.
- **The web Kokoro (kokoro-js 1.2.1, q8, wasm)** worked in headless Chrome: model download plus a short chapter export in about 27 s. It sounds lovely (the maintainer's verdict on the sample).
- **Ideas not yet tried** (issues #2 to #9): CoreML or the Neural Engine, time-stretch for speed, two or three sentences per call, background pre-render, text normalization, a pronunciation list, audio polish, the full-precision model.

## Text cleanup

- **Academic PDFs need:** citation removal ((Author, 2019), [12]), footnote numbers glued to words, repeated running headers, footers and page numbers (detected by repetition across at least 40% of pages), hyphenation joins, and stopping at References. All are toggles.
- **PDF paragraphs are rebuilt from line gaps** (more than 1.45 times the median) and short last lines.
- **Still open:** two-column reading order, footnotes and captions, tables, line numbers (issues #10 to #14). Plan to build a test corpus from real readings.

## Reading quality (2026-12-03 round)

- **pdf.js stream order is not reading order.** Many PDFs write columns in order, some row by row across the page, and running footers can land mid-page in stream order. Order lines by geometry instead, and find headers and footers by position (top two and bottom two lines), not by reading order.
- **Coursepack PDFs from business-school publishers are often OCR scans.** Word-level items, a horizontal scale that varies per word, body line heights that wander between 9 and 11 points, and "-" vs "~" in repeated footers. Compare headers by letters only, use the median height of a whole run, and don't trust single-line font sizes for headings (require them to be shorter than a full line).
- **Gutter detection needs care.** Justified OCR text has word gaps that look like table cells or gutters; real columns have text-like lines on both sides that sit side by side vertically. Content under a two-column region is full width only if two or more rows pair up across the gutter (a table), not because a footer sits on the right. Porter's article has a three-column page, so the search is recursive.
- **Tables:** prose with wide gaps passes a "3+ cells" test. Require cells to line up down the run, or rows of numbers.
- **The footnote-number cleanup ate decimals** ("35.4" became "35.", "1,234" became "1,"). A glued footnote number follows a letter (optionally with punctuation), never a digit; "1,234.12" is left alone as possibly a decimal.
- **Stopping at "References" cut whole books** (an EPUB's Notes chapter came before Appendices). Skip a references section only up to the next chapter.
- **Readability drops the References heading and every class name** on Wikipedia, so references are caught as a run of bibliography-like entries instead.
- **Skipped text is data, not deletion.** It keeps cleanup honest (you can see what it did) and lets one bad rule be undone with a tap. Inline skips use a private-use placeholder character through sentence splitting, then become offsets.
- **Normalize only what's spoken.** The reader keeps the original text; `SP` goes to engines. Kokoro's disk cache is keyed by text, so changed spoken text never plays stale audio.
- **SwiftPM breaks with DerivedData under /tmp** (the /private/tmp symlink check on onnxruntime's xcframework). Use the default DerivedData for command-line device builds.

## Library folder (2026-12-03, issue #17)

- **iCloud Drive without the paid program:** a folder picked with `UIDocumentPickerViewController(forOpeningContentTypes: [.folder])` plus a `.minimalBookmark` security-scoped bookmark works on the free Personal Team, with no iCloud entitlement. The same picker reaches Google Drive, Dropbox and On My iPhone.
- **Keep the format and sync rules in JS.** The native side is seven small file methods; everything else (`library.js`) is shared with the web app and tested in Node with two fake devices.
- **The browser's private file system (`navigator.storage.getDirectory()`) is a drop-in stand-in for a picked folder** in headless tests: same `FileSystemDirectoryHandle` API, permission already granted.
- **Never treat an empty listing as "everything was deleted".** Cloud folders can list empty while unavailable; only remove linked readings when the folder still lists some readings.
- **`devicectl device copy to` can't create folders** in an app's App Group container, so it can't fake a Share Extension inbox. Use the Files share sheet, or the library folder, to get files onto the phone.
- **A closed `<details>` hides its buttons from puppeteer's `page.click`;** click with `$eval(e => e.click())`.

## Audio

- **"Hiss" on the phone: check level before filtering.** A 9 kHz low-pass made Kokoro sound worse (the maintainer preferred the unfiltered clip; reverted). The phone's own cached Kokoro audio (pulled off the device with `devicectl device copy from`, `Library/Caches/cheepify-audio/<reading>/*.pcm`, 16-bit 24 kHz mono) matches a Mac render of the same model, but peaks at only 0.35 to 0.45, about 8 dB below the normalized clip he preferred. `Loudness` in `CheepifyKokoro.swift` adds a fixed +7 dB with a soft limiter. Cache key prefix "v3" so older audio is regenerated.
- **Render Kokoro on the Mac to compare:** `uv venv -p 3.12` then `uv pip install sherpa-onnx==1.13.8 numpy scipy soundfile` (no wheels for newer Pythons), and point `OfflineTtsKokoroModelConfig` at `ios/App/App/kokoro/`.

## Process notes

- **The maintainer works across this chat (planning) and Claude Code on his Mac (building).** Plans go in `docs/*.md` and issues; Claude Code builds from them and reports a phone test list.
- **Pushing plan docs to `main` while Claude Code works on `ios-app`** avoids collisions. Separate files avoid merge conflicts.
- **Xcode:** a device must be connected once (Developer Mode on) before free signing can create a profile. Xcode 26 has no "Connect via network" checkbox; pairing is automatic. "SIGKILL" in the debugger usually means the app was stopped from outside (re-run, swipe away, iOS reclaiming it), not a crash. Test with the app opened from its icon, not attached to Xcode.
- **Prompts that worked:** a numbered list of fixes with explicit decisions (for example "free Personal Team", "pin version X", "bundle, don't download") lets Claude Code one-shot a round. Always end with "build for device, commit, push, give me a phone test list".
