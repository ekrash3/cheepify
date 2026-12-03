# Cheepify: agent guide

Cheepify is the maintainer's free, open-source read-aloud app, built to replace Speechify. It reads PDFs, Word, EPUB, web pages and pasted text aloud with the current sentence highlighted, and has notes, folders, a sleep timer and MP3 export. One web codebase runs as a web app, a Chrome extension, and (wrapped with Capacitor) a native iPhone app that reads in the Kokoro neural voice with the screen locked.

Read these before changing anything substantial:

- `docs/architecture.md`: how it fits together (web modules, extension, iOS plugins, data model, speech engines).
- `docs/learnings.md`: decisions and gotchas so far. Don't re-learn them.
- GitHub Issues on `ekrash3/cheepify`: the backlog (labels: testing, performance, audio, cleanup, plan, chore). Use the REST API (`gh api repos/ekrash3/cheepify/issues`); GraphQL `gh issue` commands may be blocked in some sessions. Close issues you finish, with a one-line comment.
- Plans in `docs/`: `ios-app-plan.md` (built; status note at the top), `web-sharing-plan.md` and `storage-plan.md` (queued; on `main`).

## Where things are

- Repo: `github.com/ekrash3/cheepify` (private for now). Clone it anywhere.
- Branches: `main` (web app, extension, plans) and `ios-app` (everything on main plus the iPhone app; this is where current work happens). Merge `ios-app` into `main` only after the phone test issue passes.
- A separate, simpler Cheepify also lives as a Claude artifact on the maintainer's claude.ai account (Claude voices, database sync). It is not built from this repo.

## Commands

```bash
npm run dev          # web app at http://localhost:5173 (serves app/)
npm run build:ext    # Chrome extension -> dist/extension/ and dist/cheepify-extension-<version>.zip
npm run ios          # fetch the Kokoro model if missing, copy the web app into iOS, open Xcode
npm run sync:ios     # after any change in app/, before building in Xcode
npm run fetch:kokoro # (re)download the bundled Kokoro model (gitignored)
```

Install on the maintainer's iPhone: open Xcode, pick the phone as the run destination, press Run (wireless works). Free Personal Team, so each install lasts 7 days; the maintainer re-runs weekly. Bundle ids: `com.ekrash.cheepify` and `com.ekrash.cheepify.share`; App Group `group.com.ekrash.cheepify`.

## Working rules

- **Lead with a plan and ask before big or irreversible steps** (the maintainer's standing preference). Never flip the repo public, enable Pages or merge to `main` without his go-ahead.
- **Never use em dashes or en dashes in prose written for the maintainer** (READMEs, summaries, commit bodies). Use hyphens or rewrite.
- **The native side owns playback on iPhone.** JS hands the plugin the whole sentence queue; don't move sentence sequencing back into JS (it freezes when the phone locks).
- **Keep web, extension and iPhone working together.** After changes in `app/`: run the headless page checks, `npm run build:ext`, and a device build (`xcodebuild` for generic iOS device) when touching `ios/`.
- **Don't commit** the Kokoro model (`ios/App/App/kokoro/`), `dist/`, or the maintainer's real readings (copyrighted). Test fixtures stay small and synthetic.
- **Say what is untested on a real phone.** Lock-screen behavior, memory and Kokoro speed can only be confirmed on the device; end each round with a short phone test list and update the testing issue.
- **Pinned on purpose:** sherpa-onnx 1.13.8 (see learnings). Don't upgrade without re-running the word-dropping test.
- Licensing: web app and extension MIT; the iPhone app links espeak-ng (GPL-3.0) via sherpa-onnx, so iOS builds are GPL if ever distributed.
- Commit messages: imperative subject, short body, end with the session attribution lines the harness provides.
