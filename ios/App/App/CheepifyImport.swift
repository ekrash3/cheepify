import Foundation
import UIKit
import Capacitor

extension Notification.Name {
    static let cheepifyInbox = Notification.Name("cheepify.inbox")
}

/// Shared items, "Open in Cheepify" files and native page fetching.
extension CheepifySpeech {
    /// Moves everything in the inbox to Caches/imports and returns it, oldest first.
    /// Files come back with a local path the web view can read through Capacitor.convertFileSrc.
    @objc func takeInbox(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async {
            let fm = FileManager.default
            let imports = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("imports", isDirectory: true)
            try? fm.removeItem(at: imports)  // the previous batch was already imported
            try? fm.createDirectory(at: imports, withIntermediateDirectories: true)
            var out: [[String: Any]] = []
            let inbox = CheepifyInbox.inboxURL()
            let dirs = ((try? fm.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? []).sorted { $0.lastPathComponent < $1.lastPathComponent }
            for dir in dirs {
                defer { try? fm.removeItem(at: dir) }
                guard let data = try? Data(contentsOf: dir.appendingPathComponent("item.json")),
                      let item = try? JSONDecoder().decode(CheepifyInbox.Item.self, from: data) else { continue }
                var row: [String: Any] = ["kind": item.kind, "time": item.time]
                if let u = item.url { row["url"] = u }
                if let t = item.text { row["text"] = t }
                if let t = item.title { row["title"] = t }
                if let name = item.name {
                    let dest = imports.appendingPathComponent(dir.lastPathComponent, isDirectory: true)
                    try? fm.createDirectory(at: dest, withIntermediateDirectories: true)
                    let target = dest.appendingPathComponent(name)
                    guard (try? fm.moveItem(at: dir.appendingPathComponent(name), to: target)) != nil else { continue }
                    row["path"] = target.path
                    row["name"] = name
                }
                out.append(row)
            }
            call.resolve(["items": out])
        }
    }

    /// Fetches a web page natively (no CORS in the app). PDFs and other documents come back as a file.
    @objc func fetchPage(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
            call.reject("That isn't a web address."); return
        }
        var req = URLRequest(url: url, timeoutInterval: 30)
        let app = Bundle.main.infoDictionary
        req.setValue("\(app?["CFBundleDisplayName"] as? String ?? "Reader")/\(app?["CFBundleShortVersionString"] as? String ?? "1") (iPhone; user-requested page)", forHTTPHeaderField: "User-Agent")
        req.setValue("text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: req) { data, resp, err in
            if let err = err { call.reject("Couldn't load the page: \(err.localizedDescription)"); return }
            guard let data = data, let http = resp as? HTTPURLResponse else { call.reject("Couldn't load the page."); return }
            guard (200..<400).contains(http.statusCode) else { call.reject("The site answered \(http.statusCode)."); return }
            let final = http.url?.absoluteString ?? s
            let type = (http.mimeType ?? "").lowercased()
            let docTypes = ["application/pdf": "pdf", "application/epub+zip": "epub",
                            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx"]
            if let ext = docTypes[type] ?? (["pdf", "epub", "docx"].contains(http.url?.pathExtension.lowercased() ?? "") ? http.url?.pathExtension.lowercased() : nil) {
                let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("imports/fetched-\(UUID().uuidString.prefix(8))", isDirectory: true)
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                var name = http.url?.lastPathComponent ?? "document"
                if !name.lowercased().hasSuffix("." + ext) { name += "." + ext }
                let file = dir.appendingPathComponent(name)
                do { try data.write(to: file) } catch { call.reject(error.localizedDescription); return }
                call.resolve(["url": final, "path": file.path, "name": name])
                return
            }
            let enc = http.textEncodingName.map { CFStringConvertIANACharSetNameToEncoding($0 as CFString) }
                .flatMap { $0 == kCFStringEncodingInvalidId ? nil : String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding($0)) }
            let html = String(data: data, encoding: enc ?? .utf8) ?? String(decoding: data, as: UTF8.self)
            call.resolve(["url": final, "html": html])
        }.resume()
    }

    @objc func onInboxChanged() {
        DispatchQueue.main.async { self.notifyListeners("inbox", data: [:]) }
    }

    /// "Open in Cheepify" from Files or another app: copy the document into the inbox.
    static func receive(fileURL url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            try CheepifyInbox.add(.init(kind: "file", title: url.deletingPathExtension().lastPathComponent, time: Date().timeIntervalSince1970), file: url)
            NotificationCenter.default.post(name: .cheepifyInbox, object: nil)
        } catch {
            NSLog("Cheepify: couldn't take %@: %@", url.path, error.localizedDescription)
        }
    }
}
