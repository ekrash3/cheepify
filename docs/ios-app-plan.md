# iPhone app: build plan (handoff)

> **Status (2026-12-01): built.** See the README's iPhone app section for install steps. Differences from this plan: JS-initiated play/pause don't echo `state` events, there's an added `seek({ index })` so lock-screen play starts where you tapped, and `saveFile` backs notes and backups, because web views can't download. Native also keeps the last position in UserDefaults, so a reading continued while locked isn't lost if iOS closes the app.

This is a build brief for a Claude Code session on the maintainer's Mac. Goal: a Cheepify iPhone app that **keeps reading with the screen locked**, installed for free from Xcode, with no App Store.

## Why a native app

iOS suspends a web page's JavaScript and its speech when the phone locks. A native app can declare background audio and keep speaking, with play/pause on the lock screen like a podcast.

## Approach

Wrap the existing web app with **Capacitor** (current major, Swift Package Manager, no CocoaPods), and add one **custom native plugin** that owns playback. Everything else (library, importers, folders, notes, cleanup) stays the web code in `app/`.

The key design rule: **the native side holds the whole sentence queue.** Once the phone locks, JS is frozen and can't feed the next sentence. So JS hands native the sentences once, and native reads continuously, reporting progress back.

### Native plugin `CheepifySpeech` (Swift)

| Method / event | Purpose |
|---|---|
| `load({ sentences: string[], start: number, title: string })` | Replace the queue. |
| `play({ index? })`, `pause()`, `stop()` | Control playback. |
| `setRate({ rate })`, `setVoice({ id })` | Live changes. Rate maps to `AVSpeechUtterance.rate`; keep the UI's 0.75 to 3× and convert. |
| `voices()` | `AVSpeechSynthesisVoice.speechVoices()` with id, name, language, quality (default, enhanced, premium). |
| `setSleep({ minutes? , stopAt? })`, `clearSleep()` | Native sleep timer, so it works while locked: stop at the end of the sentence after the time is up, or when reaching sentence index `stopAt` (end of section, chapter or reading; JS computes the index from `structure()` in `app/js/text.js`). |
| event `sentence { index }` | Fired as each sentence starts. JS updates the highlight and saves the position when it's awake. Native also keeps the last index so JS can call `state()` on resume. |
| event `state { playing, reason }` | `ended`, `sleep`, `interrupted`, `paused`. |
| `state()` | `{ index, playing, sleep }`, called on app resume to resync. |
| `exportAudio({ start, end, voiceId, rate, title })` | Render to a file (see Export). Fires `exportProgress { done, total }`, resolves with a file path, then opens the share sheet. |

Implementation notes:

- `AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)`, activate before speaking. Add **Background Modes, Audio** in Signing & Capabilities (`UIBackgroundModes: audio`).
- `AVSpeechSynthesizer` with a delegate. Queue one utterance per sentence; in `didStart` emit `sentence`, in `didFinish` advance. Insert a slightly longer `postUtteranceDelay` after paragraph ends (pass paragraph-end indices in `load`, or a `paraEnds` array).
- Lock-screen controls: `MPNowPlayingInfoCenter` (title, elapsed estimate) and `MPRemoteCommandCenter` (play, pause, toggle, skip forward and back as next and previous sentence).
- Handle interruptions (calls, Siri) with `AVAudioSession.interruptionNotification`: pause, and resume if `.shouldResume`.
- Voices: Premium and Enhanced voices the user downloaded in Settings show up in `speechVoices()`. Siri's own voices aren't available to apps.

### JS side

- Add a third engine in `app/js/speech.js`, `createNativeEngine(hooks)`, used when `Capacitor.isNativePlatform()`. It calls `load` once per reading, maps `start/pause/stop/setRate/setVoice` to the plugin and forwards `sentence` events to `hooks.onSentence`. The engine interface is already shared by the device and Kokoro engines.
- Sleep timer: when native, `setSleep` in `main.js` also calls the plugin (native enforces it; the JS countdown is just display).
- On `appStateChange` to active, call `state()` and jump the highlight to the returned index.
- Hide the Kokoro option in the native build for v1 (a native Kokoro via sherpa-onnx is a possible v2).

### Export (MP3)

- `AVSpeechSynthesizer.write(_:toBufferCallback:)` renders each sentence to `AVAudioPCMBuffer`s. Append silence between sentences and paragraphs, then convert to 16-bit mono.
- Encode MP3 with LAME through a Swift package (for example a SwiftLAME-style wrapper around libmp3lame, LGPL; link it as a dynamic framework or note the license in the README). If that proves painful, fall back to `.m4a` (AAC) with `AVAudioFile` and say so in the UI. The maintainer prefers MP3.
- Save to the app's Documents (enable `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` so files show in the Files app) and present `UIActivityViewController` to share or save.

## Project setup

```bash
npm i -D @capacitor/cli && npm i @capacitor/core @capacitor/ios @capacitor/app
npx cap init Cheepify com.ekrash.cheepify --web-dir app
npx cap add ios
npx cap sync ios
npx cap open ios
```

- The plugin lives in the app target (`ios/App/App/CheepifySpeech.swift`) and is registered with the bridge. No separate npm package is needed.
- The service worker (`app/sw.js`) should not register inside the native app. Guard on `Capacitor.isNativePlatform()`.
- Keep `npm run build:ext` and the web app working. The iOS shell only adds files under `ios/` and a `capacitor.config.json`.

## Install on the maintainer's iPhone (free, 7-day)

1. Xcode, Settings, Accounts: add the maintainer's Apple ID (a free Personal Team is fine).
2. In the App target, Signing & Capabilities: Team = Personal Team, a unique bundle id (`com.ekrash.cheepify`), add Background Modes, Audio.
3. iPhone: connect by cable once, tap Trust, then Settings, Privacy & Security, **Developer Mode** on (restarts the phone).
4. Pick the iPhone as the run target and press Run. First launch: Settings, General, VPN & Device Management, trust the developer certificate.
5. Optional: Window, Devices and Simulators, check **Connect via network** so later installs work over Wi-Fi.
6. Every 7 days the app stops opening: open the project and press Run again. The library and notes survive the reinstall (same bundle id).

## Test checklist

- Plays a 10-minute reading with the screen locked, start to finish.
- Lock-screen play/pause and next/previous work, and the title shows.
- A phone call pauses it and it resumes afterwards.
- Sleep timer: 5 minutes, end of section and end of chapter all stop correctly while locked.
- Unlocking jumps the highlight to the right sentence, and the position is saved.
- Export MP3 of a chapter plays in Files and in a podcast app.
- Enhanced and Premium voices appear and are listed first.
