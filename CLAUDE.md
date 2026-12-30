# Cheepify: agent guide

Cheepify is the maintainer's free, open-source read-aloud app, built to replace Speechify. It reads PDFs, Word, EPUB, web pages and pasted text aloud with the current sentence highlighted, and has notes, folders, a sleep timer and MP3 export. One web codebase runs as a web app, a Chrome extension, and (wrapped with Capacitor) a native iPhone app that reads in the Kokoro neural voice with the screen locked.

Read these before changing anything substantial:

- `docs/architecture.md`: how it fits together (web modules, extension, iOS plugins, data model, speech engines).
- `docs/learnings.md`: decisions and gotchas so far. Don't re-learn them.
- GitHub Issues on `ekrash3/cheepify`: the backlog (labels: testing, performance, audio, cleanup, plan, chore). Use the REST API (`gh api repos/ekrash3/cheepify/issues`); GraphQL `gh issue` commands may be blocked in some sessions. Close issues you finish, with a one-line comment.
- Plans in `docs/`: `ios-app-plan.md`, `web-sharing-plan.md` and `storage-plan.md` (all built; status notes at the top). Chrome Web Store steps: `docs/chrome-web-store.md`.

## Where things are

- Repo: `github.com/ekrash3/cheepify` (public). Web app: https://ekrash3.github.io/cheepify/ (deploy with the manual Pages workflow). Clone it anywhere.
- Branches: `main` (everything) and `ios-app` (kept level with `main`; the iPhone app work started there). Work on `main` or a feature branch.
- A separate, simpler Cheepify also lives as a Claude artifact on the maintainer's claude.ai account (Claude voices, database sync). It is not built from this repo.

## Commands

```bash
npm run dev          # web app at http://localhost:5173 (serves app/)
npm run build:ext    # Chrome extension -> dist/extension/ and dist/cheepify-extension-<version>.zip
npm run ios          # fetch the Kokoro model if missing, copy the web app into iOS, open Xcode
npm run sync:ios     # after any change in app/, before building in Xcode
npm run fetch:kokoro # (re)download the bundled Kokoro model (gitignored)
npm test             # unit tests (layout, cleanup, skipped text, normalization)
npm run check        # page checks: Chromium, WebKit, WebKit at iPhone size (Playwright)
npm run corpus       # The maintainer's real readings, outside git: ../local/cheepify-corpus (see README)
npm run review       # page images with layout blocks vs the reviewed ground truth (--truth to edit it)
npm run check:kokoro # the real Kokoro model: default voice, first play, MP3, locked listening, RTF
npm run check:phone  # files from the computer to the phone, in the page with a stand-in iPhone and folder
npm run check:summary # the iPhone summary in the page, with a stand-in for the phone and its model
npm run check:discover # Discover in the page: scan, reasons, dismiss, sources, cut-off articles, offline
npm run check:motion # iPhone movement and haptics in the page, with Reduce Motion off
npm run check:ext    # the built extension in Chromium (after build:ext)
npm run a11y         # axe-core audit; npm run perf (300-page PDF); npm run screenshots
node scripts/open-big.mjs <big.pdf> --throttle 6   # open a big real PDF (Chromium with CPU throttling, WebKit iPhone): status timeline, never blocks
CHEEPIFY_URL=https://ekrash3.github.io/cheepify/ npm run check   # the same checks on the live site
```

Signing: your Apple Developer team ID goes in `ios/App/Signing.local.xcconfig` (gitignored; see `ios/App/Signing.xcconfig`), never in Xcode's Signing tab, which writes it into the project file (`npm test` checks). Commits use the GitHub no-reply address (`git config user.email ekrash3@users.noreply.github.com` in this repo); the repo is public, so keep personal details out of files and commit messages.

Device build from the command line: `xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS' -allowProvisioningUpdates build` (default DerivedData; a /tmp DerivedData breaks SwiftPM).

Install on the maintainer's iPhone: open Xcode, pick the phone as the run destination, press Run (wireless works). Free Personal Team, so each install lasts 7 days; the maintainer re-runs weekly. Bundle ids: `com.ekrash.cheepify` and `com.ekrash.cheepify.share`; App Group `group.com.ekrash.cheepify`.

## Working rules

- **Lead with a plan and ask before big or irreversible steps** (the maintainer's standing preference). Ask before merging big changes, publishing (Pages deploys, store submissions) or anything else outward-facing.
- **Never use em dashes or en dashes in prose written for the maintainer** (READMEs, summaries, commit bodies). Use hyphens or rewrite.
- **The native side owns playback on iPhone.** JS hands the plugin the whole sentence queue; don't move sentence sequencing back into JS (it freezes when the phone locks).
- **Keep web, extension and iPhone working together.** After changes in `app/`: `npm test`, `npm run check` (all three engines), `npm run build:ext` and `npm run check:ext`, bump `VERSION` in `app/sw.js`, and `npm run sync:ios` plus a device build. Audio or voice changes: `npm run check:kokoro`. After cleanup or importer changes, run `npm run corpus` and review the diff before accepting it with `--update`.
- **Don't commit** the Kokoro model (`ios/App/App/kokoro/`), `dist/`, or the maintainer's real readings (copyrighted). Test fixtures stay small and synthetic.
- **Say what is untested on a real phone.** Lock-screen behavior, memory and Kokoro speed can only be confirmed on the device; end each round with a short phone test list and update the testing issue.
- **Pinned on purpose:** sherpa-onnx 2.0.4. Never give it text directly (it skips words missing from its list): `EnglishG2P` turns text into phonemes first. After changing either, run `npm run check:g2p` and the transcription comparison in learnings.
- Licensing: everything is MIT-compatible in the iPhone app (no GPL or LGPL code: espeak-ng and LAME are gone; keep them out). The web app and extension also use lamejs (LGPL). `app/credits.html` lists every component; update it when one changes.
- Commit messages: imperative subject, short body, end with the session attribution lines the harness provides.
