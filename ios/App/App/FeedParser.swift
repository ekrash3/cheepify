import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

/// Reads RSS, Atom and RDF feeds into short items. Foundation only, so it is tested off the phone
/// (tests/swift-feed). A broken feed gives the items before the break.
final class FeedParser: NSObject, XMLParserDelegate {
    struct Item { var title = "", url = "", summary = "", time: Double = 0 }

    private var items: [Item] = [], item: Item?, text = "", path: [String] = [], guid = ""
    private let limit: Int

    private init(limit: Int) { self.limit = limit }

    static func parse(_ data: Data, limit: Int = 25) -> [Item] {
        let me = FeedParser(limit: limit), parser = XMLParser(data: data)
        parser.delegate = me
        parser.shouldResolveExternalEntities = false
        _ = parser.parse()
        return me.items
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) {
        let n = name.lowercased()
        path.append(n); text = ""
        if n == "item" || n == "entry" { item = Item(); guid = "" }
        // Atom: <link rel="alternate" href="...">
        if n == "link", item != nil, isField, let href = a["href"], (a["rel"] ?? "alternate") == "alternate", item?.url.isEmpty == true { item?.url = href }
    }

    /// Directly inside the item, so a picture's own <title> doesn't replace the article's.
    private var isField: Bool { path.count > 1 && (path[path.count - 2] == "item" || path[path.count - 2] == "entry") }

    func parser(_ parser: XMLParser, foundCharacters s: String) { if item != nil, text.utf8.count < 6000 { text += s } }
    func parser(_ parser: XMLParser, foundCDATA d: Data) { if item != nil, text.utf8.count < 6000 { text += String(decoding: d.prefix(6000), as: UTF8.self) } }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        let n = name.lowercased(), value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        defer { if !path.isEmpty { path.removeLast() }; text = "" }
        guard item != nil else { return }
        if n == "item" || n == "entry" {
            if item!.url.isEmpty, guid.hasPrefix("http") { item!.url = guid }
            if !item!.title.isEmpty, item!.url.hasPrefix("http") { items.append(item!) }
            item = nil
            if items.count >= limit { parser.abortParsing() }
            return
        }
        guard isField, !value.isEmpty else { return }
        switch n {
        case "title": item!.title = Self.plain(value, max: 300)
        case "link": if item!.url.isEmpty { item!.url = value }
        case "guid", "id": guid = value
        case "description", "summary": item!.summary = Self.plain(value, max: 400)
        case "content:encoded", "content": if item!.summary.isEmpty { item!.summary = Self.plain(value, max: 400) }
        case "pubdate", "dc:date", "published", "updated":
            if item!.time == 0 || n == "published" || n == "pubdate" { item!.time = Self.time(value) }
        default: break
        }
    }

    /// The feed a web page points to, for sites that moved theirs.
    static func feedLink(_ html: String, base: URL) -> URL? {
        for tag in matches("<link\\b[^>]*>", html) where tag.range(of: "application/(rss|atom)\\+xml", options: [.regularExpression, .caseInsensitive]) != nil && !tag.lowercased().contains("comments") {
            if let href = attribute("href", tag), let u = URL(string: plain(href, max: 500), relativeTo: base)?.absoluteURL, u.scheme == "https" { return u }
        }
        return nil
    }

    /// The articles a section page links to, for sites without a feed: links under `prefix` whose
    /// text reads like a headline. The page's order stands in for the date.
    static func links(_ html: String, base: URL, prefix: String, limit: Int = 25) -> [Item] {
        var out: [Item] = [], at: [String: Int] = [:]
        for a in matches("<a\\b[^>]*href[^>]*>.*?</a>", html) {
            guard let close = a.firstIndex(of: ">"), let href = attribute("href", String(a[...close])),
                  let u = URL(string: plain(href, max: 500), relativeTo: base)?.absoluteURL,
                  u.scheme == "https", u.host == base.host, u.path.hasPrefix(prefix), u.path.count > prefix.count + 8 else { continue }
            let key = u.path, title = plain(String(a[a.index(after: close)...]), max: 200)
            guard title.count >= 24, title.count <= 180, title.split(separator: " ").count >= 4 else { continue }
            if at[key] != nil { continue }
            at[key] = out.count
            out.append(Item(title: title, url: u.absoluteString, summary: "", time: 0))
            if out.count >= limit { break }
        }
        return out
    }

    /// Whether an article is free to read, from the labels publishers put on it (schema.org
    /// isAccessibleForFree and article:content_tier): true, false, or nil when it doesn't say.
    static func isFree(_ html: String) -> Bool? {
        let labels = matches("\"isAccessibleForFree\"\\s*:\\s*\"?[A-Za-z]+", html).map { $0.lowercased() }
        let tier = matches("<meta\\b[^>]*article:content_tier[^>]*>", html).first.flatMap { attribute("content", $0)?.lowercased() }
        if labels.contains(where: { $0.hasSuffix("false") }) || tier == "locked" { return false }
        if labels.contains(where: { $0.hasSuffix("true") }) || tier == "free" { return true }
        return nil
    }

    /// Words in the page's paragraphs: enough to tell a whole article from its opening.
    static func words(_ html: String) -> Int {
        matches("<p\\b[^>]*>.*?</p>", html).reduce(0) { $0 + plain($1, max: 20000).split(separator: " ").count }
    }

    private static func matches(_ pattern: String, _ s: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]) else { return [] }
        return re.matches(in: s, range: NSRange(s.startIndex..., in: s)).compactMap { Range($0.range, in: s).map { String(s[$0]) } }
    }
    private static func attribute(_ name: String, _ tag: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: "\\b\(name)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", options: [.caseInsensitive]),
              let m = re.firstMatch(in: tag, range: NSRange(tag.startIndex..., in: tag)) else { return nil }
        for i in 1...2 { if let r = Range(m.range(at: i), in: tag) { return String(tag[r]) } }
        return nil
    }

    /// Text without tags or entities. Feeds often escape twice, so entities are decoded twice.
    static func plain(_ s: String, max: Int) -> String {
        var t = entities(s)
        t = t.replacingOccurrences(of: "<(script|style)[^>]*>.*?</(script|style)>", with: " ", options: [.regularExpression, .caseInsensitive])
        t = t.replacingOccurrences(of: "</?[a-zA-Z!][^>]*(>|$)", with: " ", options: .regularExpression)
        t = entities(t).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        t = t.replacingOccurrences(of: " ([.,;:!?])", with: "$1", options: .regularExpression)
        return String(t.trimmingCharacters(in: .whitespacesAndNewlines).prefix(max))
    }

    private static let named = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " ", "rsquo": "\u{2019}", "lsquo": "\u{2018}", "rdquo": "\u{201D}", "ldquo": "\u{201C}", "mdash": "\u{2014}", "ndash": "\u{2013}", "hellip": "\u{2026}"]
    private static func entities(_ s: String) -> String {
        guard s.contains("&") else { return s }
        var out = "", rest = Substring(s)
        while let amp = rest.firstIndex(of: "&") {
            out += rest[..<amp]
            let after = rest.index(after: amp)
            if let semi = rest[after...].prefix(10).firstIndex(of: ";") {
                let e = String(rest[after..<semi])
                var hit = named[e]
                if hit == nil, e.hasPrefix("#") {
                    let code = e.hasPrefix("#x") || e.hasPrefix("#X") ? UInt32(e.dropFirst(2), radix: 16) : UInt32(e.dropFirst())
                    hit = code.flatMap { Unicode.Scalar($0) }.map { String(Character($0)) }
                }
                if let hit = hit { out += hit; rest = rest[rest.index(after: semi)...]; continue }
            }
            out += "&"; rest = rest[after...]
        }
        return out + rest
    }

    /// Milliseconds since 1970, or 0.
    static func time(_ s: String) -> Double {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        for p in ["EEE, d MMM yyyy HH:mm:ss Z", "EEE, d MMM yyyy HH:mm:ss zzz", "EEE, d MMM yyyy HH:mm Z", "d MMM yyyy HH:mm:ss Z", "yyyy-MM-dd'T'HH:mm:ssXXXXX", "yyyy-MM-dd'T'HH:mm:ss.SSSXXXXX", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd"] {
            f.dateFormat = p
            if let d = f.date(from: s) { return d.timeIntervalSince1970 * 1000 }
        }
        return 0
    }
}
