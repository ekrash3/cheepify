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

    /// The App Group inbox, or the app's own inbox if the group isn't available.
    static func inboxURL() -> URL {
        let fm = FileManager.default
        let base = fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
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
