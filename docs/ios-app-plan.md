# iPhone app: build plan (handoff)

> **Status (2026-12-02): steps 1 to 4 are built. Step 5 (web app defaults to Kokoro) isn't done yet.** Install steps are in the README's iPhone app section. Differences from this plan:
> - **Model delivery:** the Kokoro model is bundled in the app, not downloaded on first launch, on the maintainer's call. It's `kokoro-int8-multi-lang-v1_0`, trimmed to English (about 143 MB), fetched by `scripts/fetch-kokoro-model.sh`. Heart is speaker id 3, read from the model's own `speaker2id` metadata. The 28 English voices are offered.
> - **sherpa-onnx version:** pinned to 1.13.8, not 2.x. The 2.x Kokoro front end only uses a lexicon and skips any word that isn't in it. In a test it dropped "articles", "1985", "Bourdieu" and "42". 1.13.8 falls back to espeak-ng. Measured RTF on an M-series Mac is about 0.5 (2 threads).
> - **After the first on-phone test (2026-12-02):**
>   - Kokoro loads, warms up and benchmarks 2, 3 or 4 threads at launch.
>   - It buffers about 50 seconds of audio ahead, with a short first piece after play, seek or a voice change.
>   - Generated audio is cached on disk per reading, voice and speed.
>   - Silence fills the gap if generation falls behind, so the player is never idle while locked.
>   - The last reading reopens after iOS closes the app.
>   - Lock screen: only previous and next sentence.
>   - The reader header is sticky, and swiping from the left edge goes back.
>   - There's a Share Extension (App Group inbox) plus document types for Open in Cheepify.
>   - MP3 export shows an estimate and warns when Cheepify goes to the background.
>   - A debug line shows the RTF.
> - **After the second on-phone test (2026-12-02):**
>   - The share extension's activation rule now also accepts file URLs (how Messages hands over a PDF) and untyped data (checked by its first bytes). It takes every attachment, preferring a document over a link to it and a link over the text that came with it.
>   - Readings have an outline (`[{ title, level, sentence }]`) from the EPUB table of contents, PDF bookmarks or larger-font lines, Word heading styles, HTML h1 to h3, or heading and "Chapter N" lines in plain text. The reader has a Contents sheet, the current chapter in the header and chapter ticks on the progress bar. The sleep timer and "This chapter" export use it.
>   - Back keeps the reading loaded. A mini player shows on the library, on the web too.
>   - Double-tap a sentence to play from it.
>   - Returning from the lock screen to the library happened because iOS killed the web view's content process (memory pressure with Kokoro loaded). Capacitor reloads the page, and the page now reattaches to the running native player without touching the audio.
>   - Kokoro generates in pieces of at most about 150 characters and benchmarks one model at a time. On the Mac that cut peak memory from about 775 MB to about 470 MB. The model is released on a memory warning while paused.
>   - Audio session setup and activation run off the main thread.
> - **Additions:** JS-initiated play/pause don't echo `state` events. There's a `seek({ index })`, so lock-screen play starts where you tapped. `saveFile` backs notes and backups, because web views can't download. The last position is kept in UserDefaults, in case iOS closes the app while it's reading locked.

This is a build brief for a Claude Code session on the maintainer's Mac. Goal: a Cheepify iPhone app that **reads in the Kokoro voice by default and keeps reading with the screen locked**, installed for free from Xcode, with no App Store.

## Decisions (from the maintainer)

- **Kokoro is the default voice**, running natively on the phone.
- The voice menu then offers **every other voice library found on the device**, discovered automatically, for anyone who wants to switch.
- Lock-screen playback, a sleep timer (minutes, or end of section, chapter or reading) and MP3 export.
- Free 7-day install from Xcode for now. TestFlight later is optional.

## Why native

iOS suspends a web page's JavaScript and its speech when the phone locks. A native app with background audio keeps playing and generating, and shows play/pause on the lock screen like a podcast.

## Approach

Wrap the existing web app with **Capacitor** (current major, Swift Package Manager, no CocoaPods). Library, importers, folders, notes and cleanup stay the web code in `app/`. Add one **custom native plugin, `CheepifySpeech`**, that owns all playback.

The key design rule: **the native side holds the whole sentence queue.** Once the phone locks, JS is frozen and can't feed the next sentence. So JS hands native the sentences once, and native reads continuously, reporting progress back.

## Voices

The native plugin has two voice backends behind one queue.

### 1. Kokoro (default), via sherpa-onnx

- Use **[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)** (Apache-2.0). It ships an iOS xcframework and a Swift API for offline TTS, and supports Kokoro models (`OfflineTts` with a Kokoro model config: `model.onnx`, `voices.bin`, `tokens.txt`, `espeak-ng-data/`; the multi-lingual 1.x models also take lexicons). Follow its iOS TTS example app for linking and config.
- Model: start with the **int8 English or multi-lingual Kokoro v1.x** build from the sherpa-onnx TTS model releases (roughly 100 MB). Pick the smallest one that sounds right on device; note the choice in the README.
- **Delivery:** download the model on first launch to Application Support (with a progress bar and retry), so it isn't baked into every Xcode reinstall. Exclude it from iCloud backup. Until it's ready, play with the best device voice and say so in one line.
- Voices are speaker ids (`sid`) in the model. Map them to names from the model's voice list (Heart, Bella, Michael, Emma, George and so on) and default to **Heart (af_heart)**. Don't hardcode ids without checking that model's list.
- `speed` maps from the UI rate. Kokoro sounds natural roughly 0.75 to 2×; above that, warn and suggest a device voice.
- **Playback:** generate on a background `DispatchQueue`, keep 2 to 3 sentences generated ahead, and schedule `AVAudioPCMBuffer`s on an `AVAudioPlayerNode` in an `AVAudioEngine` (24 kHz mono float). Because the audio session stays active and playing, generation keeps running while locked.
- **Speed check:** measure the real-time factor on the first few sentences. If generation is slower than playback, increase the look-ahead. If it still can't keep up, offer the best device voice, without switching silently.

### 2. Every other voice on the device (discovered)

- `AVSpeechSynthesisVoice.speechVoices()`, read at launch and again on `AVSpeechSynthesizer.availableVoicesDidChangeNotification`, so voices downloaded in Settings appear without a restart.
- Group them like the web app does: **Natural (Kokoro)** first, then **Best on this iPhone** (Premium, then Enhanced, for the user's language), then one group per language, then novelty voices last.
- Played with `AVSpeechSynthesizer`, one utterance per sentence. Siri's own voices aren't available to apps.
- Show a one-line tip: Settings, Accessibility, Spoken Content, Voices to download Premium voices.

## Native plugin `CheepifySpeech` (Swift)

| Method / event | Purpose |
|---|---|
| `load({ sentences, paraEnds, start, title })` | Replace the queue. `paraEnds` are the sentence indices that end paragraphs (a longer pause after each). |
| `play({ index? })`, `pause()`, `stop()` | Control playback. |
| `setRate({ rate })` | Live rate change (Kokoro: regenerate the look-ahead; device: next utterance). |
| `voices()` | `[{ id, name, language, backend: 'kokoro' | 'system', quality }]`. Kokoro first. |
| `setVoice({ id })` | Switch voice or backend; resumes at the current sentence. |
| `kokoroStatus()`, event `kokoroProgress` | Model state (`missing`, `downloading`, `ready`, `failed`) and download progress. |
| `setSleep({ minutes?, stopAt? })`, `clearSleep()` | Native sleep timer, so it works while locked: stop at the end of the sentence after the time is up, or on reaching sentence index `stopAt` (JS computes it with `structure()` in `app/js/text.js`). |
| event `sentence { index }` | Fired as each sentence starts. JS updates the highlight and saves the position when awake. |
| event `state { playing, reason }` | `ended`, `sleep`, `interrupted`, `paused`. |
| `state()` | `{ index, playing, sleep, voice }`, called on app resume to resync. |
| `exportAudio({ start, end, voiceId, rate, title })` | Render to MP3 (see Export). Fires `exportProgress { done, total }`, resolves with a file path, then opens the share sheet. |

Audio plumbing:

- `AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)`, activate before playing. Add **Background Modes, Audio** in Signing & Capabilities (`UIBackgroundModes: audio`).
- Lock-screen controls: `MPNowPlayingInfoCenter` (title, elapsed estimate) and `MPRemoteCommandCenter` (play, pause, toggle, next and previous sentence).
- Interruptions (calls, Siri): `AVAudioSession.interruptionNotification`; pause, and resume if `.shouldResume`. Also handle route changes, such as pausing when headphones are unplugged.

## JS side

- Add `createNativeEngine(hooks)` in `app/js/speech.js`, used when `Capacitor.isNativePlatform()`. It calls `load` once per reading, maps `start/pause/stop/setRate/setVoice` to the plugin and forwards `sentence` events to `hooks.onSentence`. The engine interface is already shared by the device and Kokoro web engines.
- `buildVoices()` in `app/js/main.js`: when native, build the menu from `CheepifySpeech.voices()` instead of `speechSynthesis`, and default to `kokoro:af_heart`. Hide the web Kokoro checkbox; show the model download status instead.
- Sleep timer: when native, `setSleep` also calls the plugin (native enforces it; the JS countdown is just display).
- On `appStateChange` to active, call `state()` and jump the highlight to the returned index.
- Don't register the service worker (`app/sw.js`) inside the native app.

## Web app follow-up (same idea)

Make Kokoro the default in the web app too where it's supported: select a Kokoro voice by default and download the model on the first play (with progress, and a note before downloading over cellular if `navigator.connection.saveData` or type is cellular). The device voices stay one tap away in the menu.

## Export (MP3)

- Kokoro: take the generated float samples directly. Device voices: `AVSpeechSynthesizer.write(_:toBufferCallback:)`.
- Add silence between sentences (about 0.12 s) and paragraphs (about 0.45 s), convert to 16-bit mono, and encode MP3 with LAME through a Swift package wrapping libmp3lame (LGPL; link it as a dynamic framework and credit it in the README). Fall back to `.m4a` (AAC) only if LAME proves painful. The maintainer wants MP3.
- Save to Documents (`UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` so files show in the Files app), then present `UIActivityViewController`.

## Project setup

```bash
npm i -D @capacitor/cli && npm i @capacitor/core @capacitor/ios @capacitor/app
npx cap init Cheepify com.ekrash.cheepify --web-dir app
npx cap add ios
npx cap sync ios
npx cap open ios
```

- The plugin lives in the app target (`ios/App/App/CheepifySpeech*.swift`) and is registered with the bridge. No separate npm package is needed.
- Add sherpa-onnx's iOS xcframework (and its onnxruntime dependency) per its iOS docs.
- Keep `npm run build:ext` and the web app working. The iOS shell only adds `ios/` and `capacitor.config.json`.

## Build order

1. Capacitor shell running the web app on the phone.
2. Native queue with **device voices** and lock-screen playback, interruptions and the sleep timer. Prove it plays 10 minutes locked.
3. **Kokoro backend**: model download, generation look-ahead, voice list, default to Heart.
4. MP3 export.
5. Web app default-to-Kokoro follow-up.

## Install on the maintainer's iPhone (free, 7-day)

1. Xcode, Settings, Accounts: add the maintainer's Apple ID (a free Personal Team is fine).
2. App target, Signing & Capabilities: Team = Personal Team, bundle id `com.ekrash.cheepify`, add Background Modes, Audio.
3. iPhone: connect by cable once, tap Trust, then Settings, Privacy & Security, **Developer Mode** on (restarts the phone).
4. Pick the iPhone as the run target and press Run. First launch: Settings, General, VPN & Device Management, trust the developer certificate.
5. Optional: Window, Devices and Simulators, check **Connect via network** so later installs work over Wi-Fi.
6. Every 7 days the app stops opening: open the project and press Run again. The library, notes and downloaded Kokoro model survive the reinstall (same bundle id).

## Test checklist

- Fresh install: the Kokoro model downloads with progress, and the device voice covers playback in the meantime.
- Kokoro (Heart) plays a 10-minute reading with the screen locked, start to finish, without gaps.
- Switching to a device Premium voice and back works mid-reading.
- Lock-screen play/pause and next/previous work, and the title shows.
- A phone call pauses it and it resumes afterwards.
- Sleep timer: 5 minutes, end of section and end of chapter all stop correctly while locked.
- Unlocking jumps the highlight to the right sentence, and the position is saved.
- Export MP3 of a chapter in Kokoro plays in Files and in a podcast app.
