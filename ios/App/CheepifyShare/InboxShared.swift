import Foundation

/// The hand-off between the Share Extension (and "Open in Cheepify") and the app:
/// each shared item is a folder in the App Group's Inbox with an item.json and, for files, the file.
/// Compiled into both the app and the extension.
enum CheepifyInbox {
    static let appGroup = "group.com.ekrash.cheepify"

    struct Item: Codable {
        var kind: String          // "url", "text" or "file"
        var url: String?
        var text: String?
        var title: String?
        var name: String?         // file name, for files
        var time: Double
    }

    /// Tests point this elsewhere.
    static var baseOverride: URL?

    /// The App Group inbox, or the app's own inbox if the group isn't available.
    static func inboxURL() -> URL {
        let fm = FileManager.default
        let base = baseOverride ?? fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
            ?? fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("Inbox", isDirectory: true)
        try? fm.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// Adds an item. For files, `file` is copied in under its own name.
    @discardableResult
    static func add(_ item: Item, file: URL? = nil) throws -> URL {
        let fm = FileManager.default
        let dir = inboxURL().appendingPathComponent("\(Int(item.time * 1000))-\(UUID().uuidString.prefix(8))", isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var it = item
        if let f = file {
            let name = f.lastPathComponent.isEmpty ? "shared" : f.lastPathComponent
            try fm.copyItem(at: f, to: dir.appendingPathComponent(name))
            it.name = name
        }
        let data = try JSONEncoder().encode(it)
        try data.write(to: dir.appendingPathComponent("item.json"), options: .atomic)
        return dir
    }
}

#if canImport(UniformTypeIdentifiers)
import UniformTypeIdentifiers

/// What the Share Extension does with what another app shares. Apps hand things over differently:
/// Files and Mail give the document's type (com.adobe.pdf), Messages often gives a file URL
/// (public.file-url), some apps give untyped data (public.data), Safari gives a web URL (and
/// sometimes text with it), and several attachments can come at once. Kept free of UIKit so the
/// same code is tested on a Mac.
enum ShareIntake {
    static let epub = UTType("org.idpf.epub-container") ?? UTType(filenameExtension: "epub") ?? .data
    static let docx = UTType("org.openxmlformats.wordprocessingml.document") ?? UTType(filenameExtension: "docx") ?? .data
    /// Documents Cheepify reads, in the order to prefer when an attachment offers several.
    static let docTypes: [UTType] = [.pdf, epub, docx]
    static let fileExtensions: Set<String> = ["pdf", "epub", "docx", "html", "htm", "xhtml", "txt", "text", "md", "markdown"]

    enum Outcome { case file(URL, title: String?), webURL(String, title: String?), text(String, title: String?) }

    struct Result { var added = 0; var failure: String? }

    /// Reads every attachment of every item and adds what Cheepify can read to the inbox.
    static func take(_ items: [NSExtensionItem]) async -> Result {
        var r = Result()
        for item in items {
            let title = item.attributedTitle?.string ?? item.attributedContentText?.string
            var files: [URL] = [], webURLs: [String] = [], texts: [String] = []
            for p in item.attachments ?? [] {
                do {
                    switch try await outcome(p) {
                    case .file(let u, _)?: files.append(u)
                    case .webURL(let u, _)?: webURLs.append(u)
                    case .text(let t, _)?: texts.append(t)
                    case nil: break
                    }
                } catch { r.failure = error.localizedDescription }
            }
            let now = Date().timeIntervalSince1970
            do {
                // A document wins over a link to it, and a link wins over the text that came with it
                // (and over a saved copy of the page, which reads worse than the page itself).
                if !webURLs.isEmpty && files.allSatisfy({ ["html", "htm", "xhtml"].contains($0.pathExtension.lowercased()) }) {
                    files.forEach { try? FileManager.default.removeItem(at: $0) }
                    files = []
                }
                if !files.isEmpty {
                    for f in files {
                        let name = f.deletingPathExtension().lastPathComponent
                        try CheepifyInbox.add(.init(kind: "file", title: files.count == 1 ? (title ?? name) : name, time: now), file: f)
                        r.added += 1
                    }
                } else if let u = webURLs.first {
                    try CheepifyInbox.add(.init(kind: "url", url: u, title: title, time: now))
                    r.added += 1
                } else if !texts.isEmpty {
                    try CheepifyInbox.add(.init(kind: "text", text: texts.joined(separator: "\n\n"), title: title, time: now))
                    r.added += 1
                }
            } catch { r.failure = error.localizedDescription }
        }
        return r
    }

    /// One attachment: a local copy of a document, a web link, some text, or nil if Cheepify can't read it.
    static func outcome(_ p: NSItemProvider) async throws -> Outcome? {
        let ids = p.registeredTypeIdentifiers
        let types = ids.compactMap { UTType($0) }
        // 1. A document with a known type.
        if let t = docTypes.first(where: { d in types.contains { $0.conforms(to: d) } }) {
            // File-backed attachments hand over the original file (and its name); otherwise copy the data.
            if let u = try? await loadURL(p, t.identifier), u.isFileURL, let c = try? copyReadable(u) { return .file(c, title: nil) }
            return .file(try await copyFile(p, type: t), title: nil)
        }
        // 2. A file URL (Messages and some file providers): take it if it's a document Cheepify reads.
        if ids.contains(UTType.fileURL.identifier), let u = try await loadURL(p, UTType.fileURL.identifier), u.isFileURL {
            return .file(try copyReadable(u), title: nil)
        }
        // 3. A web link, or a file behind a plain URL.
        if types.contains(where: { $0.conforms(to: .url) }), let u = try await loadURL(p, UTType.url.identifier) {
            if u.isFileURL { return .file(try copyReadable(u), title: nil) }
            if u.scheme == "http" || u.scheme == "https" { return .webURL(u.absoluteString, title: nil) }
        }
        // 4. An HTML file (a web page comes as a URL above, which reads better).
        if types.contains(where: { $0.conforms(to: .html) }) {
            return .file(try await copyFile(p, type: .html), title: nil)
        }
        // 5. Text: a selection or a note, or a bare link written as text, or a .txt or .md file.
        if types.contains(where: { $0.conforms(to: .plainText) }) {
            let item = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier)
            if let s = (item as? String) ?? (item as? Data).flatMap({ String(data: $0, encoding: .utf8) }) ?? (item as? NSAttributedString)?.string {
                let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
                if t.isEmpty { return nil }
                if t.range(of: #"^https?://\S+$"#, options: .regularExpression) != nil { return .webURL(t, title: nil) }
                return .text(s, title: nil)
            }
            if let u = item as? URL, u.isFileURL { return .file(try copyReadable(u), title: nil) }
            return .file(try await copyFile(p, type: .plainText), title: nil)
        }
        // 6. Untyped data: look at the bytes.
        if ids.contains(UTType.data.identifier) || types.contains(where: { $0.conforms(to: .data) }) {
            let u = try await copyFile(p, type: .data)
            guard let ext = sniff(u) else {
                try? FileManager.default.removeItem(at: u)
                throw IntakeError.unsupported
            }
            if u.pathExtension.lowercased() == ext { return .file(u, title: nil) }
            let named = u.deletingPathExtension().appendingPathExtension(ext)
            try FileManager.default.moveItem(at: u, to: named)
            return .file(named, title: nil)
        }
        return nil
    }

    enum IntakeError: LocalizedError {
        case unsupported
        var errorDescription: String? { "Cheepify reads web pages, text, PDF, EPUB, Word, HTML and text files." }
    }

    /// The file's real type from its first bytes: pdf, epub, docx, html or txt.
    static func sniff(_ u: URL) -> String? {
        let ext = u.pathExtension.lowercased()
        if fileExtensions.contains(ext) { return ext }
        guard let h = try? FileHandle(forReadingFrom: u) else { return nil }
        defer { try? h.close() }
        let head = (try? h.read(upToCount: 4096)) ?? Data()
        if head.starts(with: Array("%PDF".utf8)) { return "pdf" }
        if head.starts(with: [0x50, 0x4B, 0x03, 0x04]) {
            if head.range(of: Data("application/epub+zip".utf8)) != nil { return "epub" }
            if head.range(of: Data("word/".utf8)) != nil || head.range(of: Data("[Content_Types].xml".utf8)) != nil { return "docx" }
            return nil
        }
        guard let s = String(data: head, encoding: .utf8) ?? String(data: head.prefix(4000), encoding: .utf8) else { return nil }
        let lower = s.lowercased()
        if lower.contains("<html") || lower.contains("<!doctype html") { return "html" }
        // Text if it decodes and has no control bytes besides whitespace.
        let bad = s.unicodeScalars.contains { $0.value < 0x20 && $0 != "\n" && $0 != "\r" && $0 != "\t" }
        return bad ? nil : "txt"
    }

    private static func loadURL(_ p: NSItemProvider, _ type: String) async throws -> URL? {
        let item = try await p.loadItem(forTypeIdentifier: type)
        if let u = item as? URL { return u }
        if let d = item as? Data { return URL(dataRepresentation: d, relativeTo: nil) }
        if let s = item as? String { return URL(string: s) }
        return nil
    }

    /// Copies a shared file URL somewhere it outlives the extension, if Cheepify reads that kind of file.
    static func copyReadable(_ u: URL) throws -> URL {
        let scoped = u.startAccessingSecurityScopedResource()
        defer { if scoped { u.stopAccessingSecurityScopedResource() } }
        guard let ext = sniff(u) else { throw IntakeError.unsupported }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var name = u.lastPathComponent
        if (name as NSString).pathExtension.lowercased() != ext { name = (name as NSString).deletingPathExtension + "." + ext }
        let dest = dir.appendingPathComponent(name)
        try FileManager.default.copyItem(at: u, to: dest)
        return dest
    }

    /// Copies a file attachment somewhere it outlives the provider's callback.
    static func copyFile(_ p: NSItemProvider, type: UTType) async throws -> URL {
        // Read what the callback needs first: the provider itself isn't Sendable.
        let suggested = p.suggestedName
        return try await withCheckedThrowingContinuation { cont in
            _ = p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
                guard let url = url else { cont.resume(throwing: error ?? CocoaError(.fileReadUnknown)); return }
                let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                do {
                    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                    var name = (suggested?.isEmpty == false ? suggested! : url.lastPathComponent).replacingOccurrences(of: "/", with: "-")
                    let ext = type == .data ? url.pathExtension : (type.preferredFilenameExtension ?? url.pathExtension)
                    if (name as NSString).pathExtension.isEmpty && !ext.isEmpty { name += "." + ext }
                    let dest = dir.appendingPathComponent(name)
                    try FileManager.default.copyItem(at: url, to: dest)
                    cont.resume(returning: dest)
                } catch { cont.resume(throwing: error) }
            }
        }
    }
}
#endif
