import Foundation
import Capacitor
import UIKit
import UniformTypeIdentifiers

/// The library folder: a folder picked in Files (iCloud Drive, Google Drive, Dropbox, On My iPhone).
/// JS owns the format and the sync rules (app/js/library.js); this side keeps a security-scoped
/// bookmark to the folder and reads, writes, lists and removes files in it.
///
/// iCloud Drive through the Files picker needs no iCloud entitlement, so it works on the free
/// Personal Team. Files iCloud hasn't downloaded yet show up as ".name.icloud" placeholders:
/// listings report the real name, and reads start the download and wait for it.
enum LibraryFolder {
    static let key = "cheepify.libraryBookmark"
    static let queue = DispatchQueue(label: "cheepify.library")
    static var picker: FolderPickerDelegate?

    static func save(_ url: URL) throws {
        let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        UserDefaults.standard.set(data, forKey: key)
    }

    static func resolve() -> URL? {
        guard let data = UserDefaults.standard.data(forKey: key) else { return nil }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else { return nil }
        if stale {
            let ok = url.startAccessingSecurityScopedResource()
            defer { if ok { url.stopAccessingSecurityScopedResource() } }
            try? save(url)
        }
        return url
    }

    /// Runs `body` with access to the folder, off the main thread.
    static func with(_ call: CAPPluginCall, _ body: @escaping (URL) throws -> [String: Any]) {
        queue.async {
            guard let root = resolve() else { call.reject("No library folder is chosen.", "NO_FOLDER"); return }
            let ok = root.startAccessingSecurityScopedResource()
            defer { if ok { root.stopAccessingSecurityScopedResource() } }
            do { call.resolve(try body(root)) } catch { call.reject(error.localizedDescription) }
        }
    }

    /// Resolves a relative path inside the folder, refusing anything that climbs out of it.
    static func url(_ root: URL, _ path: String) throws -> URL {
        let parts = path.split(separator: "/").map(String.init)
        guard !parts.contains(where: { $0 == ".." || $0 == "." }) else {
            throw NSError(domain: "Cheepify", code: 1, userInfo: [NSLocalizedDescriptionKey: "Bad path: \(path)"])
        }
        return parts.reduce(root) { $0.appendingPathComponent($1) }
    }

    /// The iCloud placeholder for a file that isn't downloaded: "dir/.name.icloud".
    static func placeholder(_ url: URL) -> URL {
        url.deletingLastPathComponent().appendingPathComponent("." + url.lastPathComponent + ".icloud")
    }

    static func coordinatedRead(_ url: URL) throws -> Data? {
        let fm = FileManager.default
        if !fm.fileExists(atPath: url.path) {
            guard fm.fileExists(atPath: placeholder(url).path) else { return nil }
            try? fm.startDownloadingUbiquitousItem(at: url)
        }
        var err: NSError?, out: Data?, inner: Error?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &err) { u in
            do { out = try Data(contentsOf: u) } catch { inner = error }
        }
        if let e = err ?? inner as NSError? {
            // Still downloading: wait a little, then give up quietly (the next sync tries again).
            for _ in 0..<20 where !fm.fileExists(atPath: url.path) { Thread.sleep(forTimeInterval: 0.25) }
            if let d = try? Data(contentsOf: url) { return d }
            throw e
        }
        return out
    }

    static func coordinatedWrite(_ url: URL, _ data: Data) throws {
        var err: NSError?, inner: Error?
        NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &err) { u in
            do {
                try FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: u, options: .atomic)
            } catch { inner = error }
        }
        if let e = err ?? inner as NSError? { throw e }
    }

    static func coordinatedRemove(_ url: URL) throws {
        let fm = FileManager.default
        let target = fm.fileExists(atPath: url.path) ? url : placeholder(url)
        guard fm.fileExists(atPath: target.path) else { return }
        var err: NSError?, inner: Error?
        NSFileCoordinator().coordinate(writingItemAt: target, options: .forDeleting, error: &err) { u in
            do { try fm.removeItem(at: u) } catch { inner = error }
        }
        if let e = err ?? inner as NSError? { throw e }
    }
}

final class FolderPickerDelegate: NSObject, UIDocumentPickerDelegate {
    let done: (URL?) -> Void
    init(done: @escaping (URL?) -> Void) { self.done = done }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(urls.first) }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done(nil) }
}

extension CheepifySpeech {
    /// { name } of the chosen folder, or {} when the library lives only on this iPhone.
    @objc func libInfo(_ call: CAPPluginCall) {
        LibraryFolder.queue.async {
            guard let url = LibraryFolder.resolve() else { call.resolve([:]); return }
            call.resolve(["name": url.lastPathComponent])
        }
    }

    /// Shows the Files folder picker and keeps a bookmark to what was picked.
    @objc func libChoose(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.allowsMultipleSelection = false
            let delegate = FolderPickerDelegate { url in
                LibraryFolder.picker = nil
                guard let url = url else { call.resolve(["cancelled": true]); return }
                let ok = url.startAccessingSecurityScopedResource()
                defer { if ok { url.stopAccessingSecurityScopedResource() } }
                do { try LibraryFolder.save(url); call.resolve(["name": url.lastPathComponent]) }
                catch { call.reject("Couldn't keep access to that folder: \(error.localizedDescription)") }
            }
            LibraryFolder.picker = delegate
            picker.delegate = delegate
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }

    @objc func libForget(_ call: CAPPluginCall) {
        UserDefaults.standard.removeObject(forKey: LibraryFolder.key)
        call.resolve()
    }

    /// [{ name, dir }] in a folder; [] when it doesn't exist.
    @objc func libList(_ call: CAPPluginCall) {
        let path = call.getString("path") ?? ""
        LibraryFolder.with(call) { root in
            let dir = try LibraryFolder.url(root, path)
            var err: NSError?
            var items: [[String: Any]] = []
            NSFileCoordinator().coordinate(readingItemAt: dir, options: [], error: &err) { u in
                let urls = (try? FileManager.default.contentsOfDirectory(at: u, includingPropertiesForKeys: [.isDirectoryKey], options: [])) ?? []
                for f in urls {
                    var name = f.lastPathComponent
                    if name.hasPrefix(".") && name.hasSuffix(".icloud") { name = String(name.dropFirst().dropLast(7)) }
                    else if name.hasPrefix(".") { continue }
                    let isDir = (try? f.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                    items.append(["name": name, "dir": isDir == true])
                }
            }
            if let e = err, (e.domain != NSCocoaErrorDomain || e.code != NSFileReadNoSuchFileError) { throw e }
            return ["items": items]
        }
    }

    /// { exists, text } or, with base64: true, { exists, data }.
    @objc func libRead(_ call: CAPPluginCall) {
        let path = call.getString("path") ?? "", asBase64 = call.getBool("base64") ?? false
        LibraryFolder.with(call) { root in
            guard let data = try LibraryFolder.coordinatedRead(try LibraryFolder.url(root, path)) else { return ["exists": false] }
            if asBase64 { return ["exists": true, "data": data.base64EncodedString()] }
            return ["exists": true, "text": String(decoding: data, as: UTF8.self)]
        }
    }

    /// Writes { path, text } or { path, data (base64) }, creating folders as needed.
    @objc func libWrite(_ call: CAPPluginCall) {
        let path = call.getString("path") ?? ""
        let data: Data
        if let t = call.getString("text") { data = Data(t.utf8) }
        else if let b = call.getString("data"), let d = Data(base64Encoded: b) { data = d }
        else { call.reject("Nothing to write."); return }
        LibraryFolder.with(call) { root in
            try LibraryFolder.coordinatedWrite(try LibraryFolder.url(root, path), data)
            return [:]
        }
    }

    /// Moves a file or directory to { to }, creating its parent; used when a reading changes folder.
    @objc func libMove(_ call: CAPPluginCall) {
        let from = call.getString("from") ?? "", to = call.getString("to") ?? ""
        guard !from.split(separator: "/").isEmpty, !to.split(separator: "/").isEmpty else { call.reject("Bad move."); return }
        LibraryFolder.with(call) { root in
            let a = try LibraryFolder.url(root, from), b = try LibraryFolder.url(root, to)
            let fm = FileManager.default
            try fm.createDirectory(at: b.deletingLastPathComponent(), withIntermediateDirectories: true)
            var err: NSError?, inner: Error?
            NSFileCoordinator().coordinate(writingItemAt: a, options: .forMoving, writingItemAt: b, options: .forReplacing, error: &err) { ua, ub in
                do { try fm.moveItem(at: ua, to: ub) } catch { inner = error }
            }
            if let e = err ?? inner as NSError? { throw e }
            return [:]
        }
    }

    @objc func libRemove(_ call: CAPPluginCall) {
        let path = call.getString("path") ?? ""
        guard !path.split(separator: "/").isEmpty else { call.reject("Won't remove the library folder itself."); return }
        LibraryFolder.with(call) { root in
            try LibraryFolder.coordinatedRemove(try LibraryFolder.url(root, path))
            return [:]
        }
    }
}
