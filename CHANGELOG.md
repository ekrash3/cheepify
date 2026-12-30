# Changelog

## 1.4.0 (unreleased)

**Discover (first version, iPhone)**
- Top picks matched to what you read, each saying why it's there, then a few articles per topic. Open a topic to see it all, by best match, newest or publication.
- Setup is two steps: topics, then any subscriptions. Nothing is fetched until then. Tap an article to add and open it; ⋯ has Add for later, Not for me and Hide.
- Search any topic across everything found: headlines, summaries, publications.
- Publications in a topic start closed, so you pick one and open it.
- Free articles from subscription papers: on Wi-Fi the phone reads the label publishers put on each article and shows the free ones.
- Sources has 124 publications, grouped by topic, with search, sign-ins and anything not working.
- The phone reads the publications' public headline feeds itself and does the matching itself.
- Sign in to a publication you subscribe to, once, and its articles are added in full. Or browse the site in the app and tap Add to readings.

**Feels like an iPhone app**
- A tab bar: Readings, Discover, Notebook, Settings.
- Haptics on every control, each kind with its own feel: firm for play, a click for each step or choice, a clicking position bar with a firmer click at each chapter, and a distinct one for done, failed or the end of a range. Turn them off in Settings.
- The reader pushes in and pops back to where the list was, or rises from the mini player. Tabs and topics slide. Sheets slide both ways and drag down to close. Rows close up when one leaves. All off with Reduce Motion.

**Summaries**
- iPhone with Apple Intelligence (iOS 26 and later): **Summary** under a reading's title makes a 5, 10 or 20 minute version, talked through by two voices. Apple's model writes it on the phone, so it's free and nothing is uploaded. It's saved as its own reading, so Contents, the sleep timer, locked playback and audio export all work.

**A much better voice**
- The full-quality Kokoro model replaces the compressed one, which was muffled and hissy. The app is about 50 MB bigger.
- Mixed for hours of listening on phones, laptops, headphones and cars: each voice's tone corrected, a smoother top, more warmth, a small quiet room and an even level.
- Two new voices, Miles and Hazel, and a slightly less hurried read. Hazel is now the default.
- The web app has the same mix and the same two voices.
- Long sentences are split less often, so they flow better.

**From your computer to your phone**
- Files saved in the shared folder are picked up while the library is open, within about 20 seconds of reaching the phone, with no pull.
- One damaged file no longer stops the rest. Files that can't be added stay put, and Cheepify says which and why.
- Subfolders and photos in the folder are read. A scan with no text waits for the iPhone, which can read it.
- The same file on two devices is one reading. Moves made in Finder stick. Leftover folders are cleaned up.
- If the phone loses the folder it says so, with a Reconnect button.

**A simpler home screen**
- Your readings come first. Add and Settings open from buttons, and a reading's actions are behind one button.
- Rename a reading, search your readings (8 or more), drop files anywhere on the page, and add several at once.
- iPhone: paste a link to add a web article.
- At the end of a reading, Play starts it again and Mark complete is one tap.

**Getting ready for the App Store**
- iPhone: scans with no text in them, photos and screenshots are read with on-device text recognition.
- iPhone: a new pronunciation engine with no GPL code. Names like Sony and Klein are right, and no word is skipped.
- iPhone: readings are saved as .m4a with Apple's encoder.
- Credits page, and a privacy section for the iPhone app. iPhone only for now (no separate iPad layout).

## 1.3.0 (2026-12-10)

**MP3 export runs in the background**
- iPhone app: an MP3 export keeps going when you hide its sheet, switch apps or lock the phone. iOS shows its progress (a continued-processing task, iOS 26 and later), you get a notification when the file is ready, and the share sheet opens when you come back. On older iOS it says to keep the app open, as before.
- The MP3 button shows the export's progress ("MP3 34%") while its sheet is hidden; tap it to see the details or cancel. The web app's export can be hidden the same way (the tab has to stay open).

## 1.2.5 (2026-12-24)

- Security: PDF.js no longer evaluates code from fonts in a PDF (CVE-2024-4367).

## 1.2.4 (2026-12-09)

- Readings added before the latest reading fixes update themselves: after a library sync, each one with its original file in the library folder is read again in the background (one at a time, never the one that's open), keeping its place and notes. Settings shows the progress.

## 1.2.3 (2026-12-09)

- Long runs of skipped text (a cover and table of contents, a page of chart labels) fold into one line, "Skipped: cover or contents (34 pieces)", that opens to show them, instead of a page of dimmed fragments before the reading starts.

## 1.2.2 (2026-12-09)

- **Re-read original** on a reading in a library folder (the iPhone's iCloud library, or a folder picked in Chrome or Edge): imports its original file again with the latest reading fixes, keeping its place and notes. Readings otherwise keep the text from when they were added.
- Scans: a large first letter (drop cap) that OCR missed is put back ("ome companies" reads "Some companies"), only when exactly one letter makes a word the document uses.

## 1.2.1 (2026-12-09)

**Cleaner outlines, steadier library and notebook**
- Case studies: once the exhibits start at the end, every exhibit page is skipped, even ones with long notes, so exhibit titles no longer show up as chapters. A logo word that repeats as a running header (like "Columbia") isn't read on the first page.
- The outline leaves out table and figure titles ("Table 2: ...") and table cells that are just numbers.
- Editors' tags left in a manuscript ("[body]", "[Figure Title]", "[Sidebar:]") aren't read aloud.
- The library and Notebook no longer redraw with old data when several saves land at once (a deleted note could reappear until the next change).

## 1.2.0 (2026-12-09)

**Scanned PDFs read like the article**
- Scanned PDFs (an OCR text layer, as most business-school coursepacks have) are laid out by blocks of text from the page geometry, not fonts. Each block is body, heading, summary, sidebar, pull quote, figure, caption, table, footnote, header or footer, margin note, front matter or back matter, and pages are read column by column.
- Sidebar boxes are read at the end of their section, only if **Read asides** is on (off by default). Pull quotes, figures, chart labels, captions, the cover and contents, endnotes and order forms are skipped, dimmed, tap to include. "The Idea in Brief" and "The Idea in Practice" become a first chapter called Summary.
- Numbered section headings stuck to their first paragraph are split off, and a heading that wraps onto two lines is one chapter. Two-column sidebars no longer merge line by line, and OCR garbage on a colored banner isn't read.
- OCR cleanup before speaking: list bullets read as « ¢ * or "e", misread Roman section numbers ("ll." for II.), misread words ("fram", "compames", "svstem") fixed only to real words the same document uses, and words hyphenated at the end of a column rejoined. Reprint and order numbers are read digit by digit.
- On the three reviewed readings, the words read that should be skipped went from about 6,550 to 3, and the reading order matches the review.

## 1.1.0 (2026-12-04)

**Voices that always speak**
- Phone and tablet browsers start on the best device voice, so the first tap on play always speaks. The natural voice is still there as "Natural voice (prepares ahead)": it plays through Locked listening, with an honest time estimate. It plays live only if a quick benchmark on that device shows it keeps up (RTF below 0.8). Computers keep Heart as the default when they pass too.
- Never stuck: if a voice hasn't made a sound 3 seconds after play, the best device voice takes over for the session, and one line says why.
- Voices, **Copy debug info**: version, browser, engine, speed, threads, isolation and recent errors, in one paste.
- Fixed: on iPhone browsers, prepared audio kept from earlier didn't play.
- Play never opens the prepare sheet. Where the natural voice can't keep up live (phone browsers), play reads with the best device voice at once and one line says why; Locked listening still prepares the natural voice on request, with a 5-minute option and a plain note when the browser is several times slower than speech.
- The natural voice can't hang while starting: no word from it for a minute, it retries once on one thread, then says it didn't start.

**Opening**
- Opening a reading never waits on chapters. Chapter-finding in a PDF gets a few seconds; if the PDF stops answering (iPhone browsers can drop its worker when memory runs low), the reading opens without chapters and says so. Older readings get their chapters after they show.

**Player**
- Back 15 and forward 15 seconds, in the reader and in the mini player at the bottom of the library (J and L on a keyboard). Prepared audio seeks exactly; live voices jump to the sentence about 15 seconds away at the current speed.
- The mini player's controls show at every width (the play button was invisible on desktop).

**Library folder**
- A reading's folder that has only its original file (or whose `reading.json` hasn't synced yet) is no longer mistaken for a Cheepify folder. Readings no longer come in titled "original": the title comes from the document (PDF title, first heading) or its folder name, and existing ones are fixed when opened.

## 1.0.0 (2026-12-04)

The first public release of the web app and the Chrome extension.

**Listening**
- The natural voice (Kokoro, Heart) is the default on the web. It downloads once on the first play (about 90 MB, with progress; on mobile data it asks first) and runs on your device, about twice as fast as before thanks to multi-threading. Device voices are one tap away.
- Locked listening on iPhone Safari: prepare the rest of the chapter or the next 15, 30 or 60 minutes, then lock the phone. Lock-screen play, pause and skip, the highlight follows the audio, speed up to 3x without re-preparing, a cache so re-listening is instant.
- Even loudness, smooth joins and punctuation-based pauses, for live playback, MP3 export and locked listening.
- A pronunciation list you can edit, applied to every voice.

**Reading**
- Two- and three-column PDFs in reading order; footnotes, captions, tables, line numbers, equations, headers and references skipped, each with its own setting.
- Skipped text stays visible, dimmed; tap to include it.
- Numbers, dates, money, abbreviations and Roman numerals read the way people say them.
- Press and hold (or right-click) a sentence: add a note, play from here, copy, skip this, skip all like this, or fix a pronunciation.

**Library and notes**
- The Notebook: every note in one place, by folder and reading, with search, editing and Markdown export.
- Collapsible folders you reorder by dragging, Mark complete and Show completed.
- A library folder on desktop Chrome and Edge (and in the iPhone app), in the same format, so a folder in iCloud Drive keeps a computer and a phone in step.

**Getting started**
- A welcome with a built-in sample reading, an Add to Home Screen tip on iPhone, plain-language errors for damaged, locked, scanned and oversized files, offline support, and a privacy page.
- Accessibility: contrast, screen-reader names, keyboard focus in dialogs, reduced motion.
