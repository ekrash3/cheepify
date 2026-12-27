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

- **sherpa-onnx 2.x with our own phonemes (2026-12-24).** 2.x dropped espeak-ng (GPL), and its own text path silently skips words missing from its list, so `EnglishG2P` phonemizes every sentence. On 65 sentences from the corpus (45 with unlisted words), transcribing the audio with Whisper base.en gave 24 errors in 1,108 words for both 1.13.8 and the new path; dropped words went from 1 to 0, at about the same speed.
- **Model:** `kokoro-int8-multi-lang-v1_0` trimmed to English (about 143 MB). The smaller English-only model doesn't include Heart. Heart is speaker id 3, read from `speaker2id`, never guessed.
- **Speed:** RTF about 0.5 on an M-series Mac with 2 threads; slower on the phone. One sentence-length generation can take about 4.7 s, so start with a short first piece (about 1 s) and buffer about 50 s ahead.
- **Memory:** about 400 MB loaded, peaks near 775 MB on long sentences. Generating in pieces of at most about 150 characters and benchmarking one model at a time cut the peak to about 470 MB.
- **espeak-ng is GPL-3.0 and LAME is LGPL.** Both conflict with App Store terms, so the iPhone app has neither. Don't add them back.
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

## Web release (2026-12-04, 1.0.0)

- **Kokoro on the web needs cross-origin isolation to keep up.** Single-threaded WASM measured RTF 1.18 (Chromium) and 1.38 (WebKit) on an M-series Mac, slower than real time; isolated (SharedArrayBuffer, several threads) 0.6 and 0.85. GitHub Pages can't send COOP/COEP, so `sw.js` adds them to the app's own responses. The model (Hugging Face) and kokoro-js (jsDelivr) are CORS requests, which `require-corp` allows.
- **Safari won't let an isolated worker import a cross-origin module** ("Worker load was blocked by Cross-Origin-Embedder-Policy") even when the page itself can, and even though jsDelivr sends CORS and CORP headers. Relaying the jsDelivr request through the service worker (fetch with CORS, add CORP) fixes it.
- **The isolation reload can kill a first import.** The page reloads once when the service worker takes over; tests (and fast users) that import straight away lost the import. Reload only in the first four seconds and before any pointer, key, change, drag, drop or paste; tests wait for `crossOriginIsolated`.
- **iPhone Safari only plays an `<audio>` element from a user gesture.** Locked listening prepares for minutes before playing, so the Prepare tap first plays a tenth of a second of silence on the same element; later `play()` calls then work without another tap.
- **Speed without re-rendering:** prepared audio is rendered at 1x and played with `playbackRate` and `preservesPitch` (up to 3x).
- **Batching splits at the pause:** several short sentences per Kokoro call come back as one buffer; cut it at the quietest 20 ms within 350 ms of the character-share estimate, which lands in the gap between sentences.
- **Loudness, not a fixed boost:** Kokoro's raw voiced level is about -22 dBFS; normalizing each sentence's voiced RMS to -16 dBFS (max +12 dB, soft limiter at 0.8, 6 ms fades) matches the +7 dB the maintainer liked and keeps sentences even.
- **WebKit skips buttons on Tab** (Safari's default). A focus trap has to move focus itself on every Tab, not only at the ends.
- **Playwright can't construct Touch objects in WebKit** (`Illegal constructor`). Plain `Event`s with `touches` defined on them drive the app's touch handlers.
- **Include-before-heading shifted chapters wrongly.** Text put back in front of a chapter heading must leave the chapter starting at its heading: shift outline and chapter positions with `>= at`, not `> at`.
- **The rebuild that swallowed taps:** re-rendering the whole library list on every background sync replaced the button under a finger mid-tap. Render only when the HTML would change.
- **Going public:** `git filter-repo --mailmap --replace-text --replace-message` rewrote the author email, personal details and session links in every commit; the Apple team ID moved to a gitignored `ios/App/Signing.local.xcconfig` behind a committed `Signing.xcconfig`, with a unit test guarding the project file. Issues and comments are public too: scrub them, and delete old Actions runs (they show old commits).

- **Live Kokoro isn't viable in phone browsers.** WebKit at iPhone size runs it at about RTF 4 on a real phone (0.8 on a Mac). Phones default to a device voice; Kokoro there works through Locked listening, and plays live only after an on-device benchmark under RTF 0.8. A 3-second no-audio rule hands any silent voice to the best device voice for the session.
- **The 3-second rule shaped the first sentence:** the first spoken piece must be short (cut at a comma between 18 and 50 characters, else a space before 42). An 80-character head took 3 s to generate on a fast Mac. Warm start with a cached model is about 2 s from page open; the one-time benchmark gets one extra window if play lands on it.
- **Never await a PDF worker call without a time limit.** iPhone browsers can drop pdf.js's worker under memory pressure, and every later call then never answers: the "Finding chapters…" hang. `within()` caps each call; bookmarks get 4 s, then font-size headings.
- **WebKit can't play a Blob straight out of IndexedDB** (media error 4, "operation not supported"). Copy it into a fresh in-memory Blob first. The old check only tested that the cache was hit, not that it played.
- **Library folder: a directory with `original.*` or `state.json` is a reading, never a Cheepify folder.** Treating it as a folder imported `original.pdf` as a new reading titled "original". The iPhone listing reports iCloud placeholders under their real names, so a reading still downloading is left alone.
- **pdf.js exports are read-only getters:** to stub `getDocument` in a check, replace `globalThis.pdfjsLib` with a copy.
- **Kokoro's model cache is per origin, port included.** The kokoro checks pin port 5190 (`CHEEPIFY_PORT`) so runs reuse the cached model.

## Phone browsers and the natural voice (2026-12-04)

- In a real iPhone browser Kokoro runs about 4 to 5 times slower than speech: 17 minutes of audio estimated 76 minutes to prepare. Live play there is out, and making play open the prepare sheet felt like being forced into it. Play always reads with a device voice; Locked listening is opt-in. Heart on iPhone belongs to the native app.
- Model start (WASM compile, session create) sends no progress and can hang silently, so `loadKokoro` has an inactivity limit (`quietMs`, 60 s) and `ensureKokoro` retries once on one thread. Don't default phones to one thread: WebKit went from RTF 0.83 to 1.4.
- Playwright routes don't reach worker requests in WebKit; to simulate a hung worker, stub `Worker` in an init script.

## Scanned PDFs (2026-12-09)

- **Scans need their own layout pass.** An OCR text layer (pdf.js styles all ascent 1, descent 0) has one glyphless font, so font-based headings and sizes mean nothing. `pdf-blocks.js` builds blocks from line geometry (pitch, height, x-overlap), finds the body's height and column width by character count, and labels blocks by shape, position and repetition. Born-digital PDFs keep the old pipeline.
- **Ground truth first, then score against it.** `npm run review` renders page images with block outlines; the reviewed `expected/*.blocks.json` plus `layout-score.mjs` count words read that should be skipped (and the reverse), labels and order. Most rules came from reading the mismatch list, not from guessing.
- **OCR line heights jitter by a point** (10 vs 11 in one paragraph), and one scan (a book chapter) wanders 7 to 12. Tolerate jitter at a steady pitch, and only on a noisy scan (measured per document) let full-width lines next to body text stay body.
- **Justified lines come in pieces.** Join same-line pieces unless lines nearby show an empty gutter at that spot, looking a few lines up and down: a short last line of a paragraph sits next to a gutter that isn't one.
- **Headings must introduce something.** Big text with nothing read under it is a chart label. Exhibit titles with chart labels under them make an exhibit zone (caption plus figure).
- **The dictionary is a Bloom filter of web2** (public domain, base forms only, about 1 percent false positives that grow with each ending tried). A real-word test alone is not enough: fixes must also be used often in the same document, names never gain or lose letters, and joins of two space-separated pieces need both to be nonsense or the joined word to appear elsewhere. Real-word errors ("far" for "for", "bath" for "both") are left alone.
- **Precache new modules.** `sw.js` lists every file; a new module missing from the list breaks offline use.

## Summaries

- **Apple's on-device model holds about 4,000 tokens, answer included.** Pieces of 1,300 words leave room for the answer; books need a round of notes first.
- **Permissive guardrails skip the thrown errors, not the refusals.** The model can still answer "Sorry, I can't help with that" as ordinary text, so `summary.js` looks for it.
- **iOS 26 and 27 use different error types** for the same problems, so errors are told apart by the case's name.
- **Reading text goes in the prompt, never the instructions:** the model puts instructions first, and a reading can contain anything.

## Voice quality

- **The int8 Kokoro model is muffled and hissy.** Against the full model on 24 sentences, its 1.5 to 4 kHz band is about 5 dB weaker, its top octave stronger, and on x86 it runs at half the speed. `half-model.mjs` stores the full model's weights as float16 with a Cast back: 163 MB, same speed as the full model, and nearly identical sound.
- **`VoicePolish.swift` mixes each voice the way an engineer would.** In order: high-pass, that voice's own EQ, harshness and "s" control that only acts when needed, two light compressors, warmth and presence, bass harmonics, a small room, level, limiter. Tune it by ear with `tests/swift-voice` (raw float32 in and out).
- **Where the settings come from:** NPR Training's mixing handbook (EQ before compression, 1.5:1 to 2:1, 11 ms attack, 110 ms release, 2 to 3 dB of reduction) and Rob Byers' dialogue chain. The first version used heavier compression and a big low shelf, which is the opposite of both.
- **The per-voice EQ** goes 60% of the way from the voice's average spectrum to average human speech (Byrne et al., 1994), within a few dB, and never boosts the top. Most women's voices in Kokoro are 4 to 11 dB too strong above 8 kHz, which reads as shrill.
- **The web app has the same mix** in `voice-mix.js` (run in `mix-worker.js`), checked against the Swift version to -85 dB. Its model is still kokoro-js's 90 MB q8 file: it leaves about a second of silence around each sentence (trimmed), reads about 8% slower (so no extra slowing) and is about 2 dB brighter (evened out).
- **Blended voices on the web** borrow the name of a voice the app doesn't offer, since kokoro-js rejects unknown names; `kokoro-worker.js` builds the style file.
- **Bass on small speakers:** a phone can't play a voice's lowest notes, so the chain adds their harmonics at 220 to 750 Hz.
- **Miles (Michael and Fenrir) and Hazel (Heart and Bella)** are blends made by `blend-voices.mjs`, in slots of voices the app doesn't use.
- **Change the sound, change the cache key** (`AudioCache.key`), or old audio keeps playing. A new model also needs a new thread benchmark key.

## Shared folder

- **Rehearse sync changes on a copy of a real library.** It found a stray `state.json` directory listed as a folder: a place saved after the reading had moved recreated the old directory. State is now only written where `reading.json` still is.
- **Isolate every file.** One exception in the scan loop used to stop everything after it, on every sync.
- **Ids for dropped files come from their bytes,** so two devices importing at once make the same reading.
- **WebKit crashes at random on some two-core machines** ("Page crashed" on a blank page). `taskset -c 0 npm run check` avoids it.
- **`check:kokoro` expects a machine that keeps up with speech.** Where the benchmark is slower than real time, the stall, mobile data and locked highlight checks fail.

## Process notes

- **The maintainer works across this chat (planning) and Claude Code on his Mac (building).** Plans go in `docs/*.md` and issues; Claude Code builds from them and reports a phone test list.
- **Pushing plan docs to `main` while Claude Code works on `ios-app`** avoids collisions. Separate files avoid merge conflicts.
- **Xcode:** a device must be connected once (Developer Mode on) before free signing can create a profile. Xcode 26 has no "Connect via network" checkbox; pairing is automatic. "SIGKILL" in the debugger usually means the app was stopped from outside (re-run, swipe away, iOS reclaiming it), not a crash. Test with the app opened from its icon, not attached to Xcode.
- **Prompts that worked:** a numbered list of fixes with explicit decisions (for example "free Personal Team", "pin version X", "bundle, don't download") lets Claude Code one-shot a round. Always end with "build for device, commit, push, give me a phone test list".
