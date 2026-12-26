# App Store listing (draft)

`NAME` stands for the new name, still to be chosen. Limits: name and subtitle 30 characters, promotional text 170, keywords 100 bytes, description 4,000.

- **Subtitle:** Hear PDFs free, even offline
- **Category:** Education (second: Productivity)
- **Price:** Free, no in-app purchases
- **Devices:** iPhone
- **Privacy policy URL:** https://ekrash3.github.io/cheepify/privacy.html
- **Support URL:** https://github.com/ekrash3/cheepify/issues (Apple wants a way to reach you: add a contact email before submitting)
- **Copyright:** 2026, the account holder's name

**Promotional text**
Listen to course readings, articles and books in a natural voice. No subscription, no account, no listening limit. It works offline and with your phone locked.

**Keywords**
text to speech,read aloud,pdf reader,tts,epub,study,textbook,dyslexia,adhd,scan,ocr,articles,listen

**Description**
NAME reads your documents aloud in a natural voice, free.

Short on time? On iPhones with Apple Intelligence, turn a long reading into a 5, 10 or 20 minute summary, talked through by two voices.

No subscription. No account. No listening limit. The voice runs on your iPhone, so it works offline and what you read stays with you.

MADE FOR MESSY READINGS
- Reads scanned pages, two-column articles and course packets in the right order
- Skips page numbers, running headers, footnotes, citations, captions and tables
- Shows you what it skipped, so you can tap to hear it
- Reads photos and scans with no text in them, on your phone

ADD ALMOST ANYTHING
- PDF, Word, EPUB, web pages, plain text and photos
- Share to NAME from other apps, or paste text or a link

LISTEN YOUR WAY
- Keeps reading with the screen locked
- Highlights each sentence as it reads; double-tap any sentence to start there
- Speed control, 15-second skips, chapters and a sleep timer
- Save a reading as an audio file

STUDY WITH IT
- Add a note to any sentence by typing or dictating
- See the notes from all your readings in one notebook
- Keep your library as ordinary files in your own iCloud folder

The natural voices are computer-generated and read English. NAME is open source.

## Review notes (paste into App Store Connect)

No sign-in is needed. On first launch, open the sample reading and press play.

- **Background audio:** the app reads documents aloud continuously, with lock-screen controls. To test, press play and lock the phone.
- **Background task:** saving a reading as an audio file starts only when the user taps Audio, then Start export, and shows its progress.
- **Summaries** use Apple's Foundation Models framework on the device, need Apple Intelligence, and open by saying they are computer-written and can be wrong. The button is hidden on other iPhones.
- **Voice and text recognition run on the device.** The app has no server, no accounts, no analytics and no purchases.
- **Content comes from the user:** their own files, or a page address they enter or share. The app has no catalog and doesn't get around paywalls.
- **Native parts:** on-device neural speech, lock-screen playback, text recognition, share extension, Files and iCloud Drive folder access.

## Answers for App Store Connect

| Question | Answer |
|---|---|
| Data collected | None ("Data Not Collected") |
| Tracking | No |
| Encryption | Exempt (HTTPS only; `ITSAppUsesNonExemptEncryption` is NO) |
| Third-party content | Yes, supplied by the user |
| Unrestricted web access | No (it loads one page the user asks for and shows its text) |
| Sharing between users, chat, ads, gambling, violence, medical | No |
| EU trader status | The account holder must declare it |

## Still needed

- [ ] Name chosen and checked at tmsearch.uspto.gov (classes 9, 41, 42)
- [ ] Apple Developer Program membership ($99 a year)
- [ ] Archive with Xcode, privacy report, TestFlight
- [ ] Phone tests: two hours of locked playback, scans and photos, M4A export, VoiceOver, large text
- [ ] Screenshots, iPhone 6.3-inch (1206 x 2622), using text we have the rights to
