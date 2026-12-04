# Library location: build plan (next phase)

> **Status (2026-12-04): built** for the iPhone app (Files folder picker, which reaches iCloud Drive on the free Personal Team) and desktop Chrome and Edge (File System Access), with one shared format and sync engine (`app/js/library.js`). Differences: Cheepify folders are directories (format 2) instead of a flat `Readings/`; files dropped into a folder are imported; no `NSFilePresenter` watching (sync on launch, return to the app, and pull down).

Build brief for Claude Code. **Start after** the iPhone app with native Kokoro has been installed and tested on the maintainer's phone (see `docs/ios-app-plan.md`).

## Goal

Let people choose where their Cheepify library lives, so readings, notes and MP3s sync across devices and stay visible as normal files:

- **On this iPhone** (default, current behavior)
- **iCloud Drive** (a Cheepify folder, synced to the user's Mac and other devices)
- **Choose folder…** any folder the Files app can see: Google Drive, Dropbox, OneDrive, Box, a USB drive and so on. One mechanism covers them all, with no per-service code.

Notion is out of scope for storage. A later "Send notes to Notion" export is a separate idea.

## On-disk format (the same everywhere)

The folder is the source of truth; each app keeps its own fast index as a cache.

```
Cheepify/
  library.json                 folders list, format version
  Readings/
    <slug>-<id>/
      reading.json             id, title, folder, source, url, created, chapters, sentences (paras as arrays)
      state.json               pos, updated, device   (small, written often)
      notes.md                 human-readable notes: % position, quoted sentence, note text, date
      notes.json               the same notes, machine-readable (id, at, quote, text, created)
      original.<pdf|epub|docx|html|txt>   the imported source, when there was one
      audio/<name>.mp3         exports
```

- Slugs are filesystem-safe and short; the id keeps them unique.
- `state.json` is separate so a position update never rewrites the big text file.
- `notes.md` is regenerated from `notes.json` on every change, so it's always readable in Finder, Drive or Dropbox.
- Unknown files are left alone, and readings are only deleted when the user removes them in the app.

### Sync rules

- On launch, on returning to the foreground, and when the folder changes: rescan `Readings/`, update the index, add new readings, and drop readings whose folder is gone.
- **Conflicts:** position is last-writer-wins by `updated`. Notes merge by note id (union, deletions tracked in `notes.json` as tombstones for 30 days). `reading.json` is written once at import and only changes on rename or move.
- Cloud providers can leave files not yet downloaded: show the reading with a "downloading" state and trigger the download (iOS: `startDownloadingUbiquitousItem` for iCloud, `NSFileCoordinator` reads for File Provider folders).

## iPhone app

- **Settings, Library location:** On this iPhone, iCloud Drive or Choose folder…
- **iCloud Drive:** enable the iCloud Documents capability with a ubiquity container whose Documents folder shows as "Cheepify" in iCloud Drive (`NSUbiquitousContainers` with `NSUbiquitousContainerIsDocumentScopePublic`).
  - Caveat: iCloud capabilities need a paid Apple Developer account. With the free Personal Team, hide this option and point people to Choose folder… on iCloud Drive, which works through the Files picker without the entitlement. Check this on the maintainer's account and adapt.
- **Choose folder…:** `UIDocumentPickerViewController(forOpeningContentTypes: [.folder])`. Save a security-scoped bookmark, call `startAccessingSecurityScopedResource` around access, and use `NSFileCoordinator` for reads and writes. Re-resolve stale bookmarks, and ask again if access is lost.
- **Watching for changes:** `NSFilePresenter` on the folder (or `NSMetadataQuery` for iCloud), plus a rescan on foreground.
- **Moving the library:** when the location changes, offer "Move my readings there" (copy, verify, then switch) or "Start fresh there".
- **Exports and notes** are written straight into the reading's folder, as well as offering the share sheet.
- **Bridge:** add `CheepifyLibrary` plugin methods (`getLocation`, `chooseFolder`, `useICloud`, `useLocal`, `scan`, `readReading`, `writeState`, `writeNotes`, `saveOriginal`, `saveAudio`) and route `app/js/store.js` through them when native. Keep IndexedDB as the cache and the fallback.

## Web app and Chrome extension (desktop)

- Chrome and Edge on desktop: Settings, Library location, Choose folder… with the File System Access API (`showDirectoryPicker`, mode `readwrite`). Keep the `FileSystemDirectoryHandle` in IndexedDB and re-request permission on the next visit with one click.
- Same on-disk format and sync rules. If the user picks a folder inside Google Drive for desktop, iCloud Drive, Dropbox or OneDrive, they get cloud sync for free.
- Safari, Firefox and mobile browsers don't support this: hide the option and keep IndexedDB with backup and restore.
- Rescan when the tab regains focus, since there's no folder watching on the web.

## Out of scope for this phase

- Direct Google Drive, Dropbox or OneDrive APIs (OAuth apps and provider review).
- Notion. A later "Send notes to Notion" export would create one page per reading with the quotes and notes.
- Multi-user sharing.

## Tests

- iPhone: pick a Google Drive folder via Files, import a PDF, add notes, export an MP3; confirm the files show up in Drive on the Mac, and `notes.md` reads well.
- Two devices on the same iCloud or Drive folder: reading on one updates the position on the other after reopening, and notes from both merge.
- Revoked or moved folder: the app explains it and lets you choose again, with no data loss in the local cache.
- Desktop Chrome: choose a folder, restart the browser, re-grant with one click, and the library loads.
- Large library (200 readings): scanning stays fast because only `state.json` and `notes.json` are read on rescan.
