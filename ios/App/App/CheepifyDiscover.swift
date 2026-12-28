import Foundation
import NaturalLanguage
import Capacitor

/// Discover: fetches the chosen sources' public feeds straight from the publishers, and scores how
/// close each headline is in meaning to the person's readings with Apple's on-device language
/// tools. No server, and what the person reads never leaves the phone. discover.js does the ranking.
extension CheepifySpeech {
    private static let feedSession: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 12
        c.timeoutIntervalForResource = 20
        c.httpMaximumConnectionsPerHost = 3
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.urlCache = URLCache(memoryCapacity: 2 << 20, diskCapacity: 40 << 20)   // unchanged feeds cost nothing
        return URLSession(configuration: c)
    }()
    private static let meaning = DispatchQueue(label: "cheepify.meaning", qos: .userInitiated)
    private static let vectors: NSCache<NSString, NSArray> = { let c = NSCache<NSString, NSArray>(); c.countLimit = 3000; return c }()

    /// { urls } -> { feeds: [{ url, items: [{ title, url, summary, time }], error }], ms }, in order.
    @objc func scanFeeds(_ call: CAPPluginCall) {
        let urls = (call.getArray("urls") ?? []).compactMap { $0 as? String }
        let started = Date()
        Task.detached(priority: .userInitiated) {
            var out = [[String: Any]](repeating: [:], count: urls.count)
            await withTaskGroup(of: (Int, [FeedParser.Item], String).self) { group in
                var next = 0
                func add() {
                    guard next < urls.count else { return }
                    let i = next; next += 1
                    group.addTask { let (items, error) = await Self.readFeed(urls[i]); return (i, items, error) }
                }
                for _ in 0..<8 { add() }
                for await (i, items, error) in group {
                    out[i] = ["url": urls[i], "error": error, "items": items.map { ["title": $0.title, "url": $0.url, "summary": $0.summary, "time": $0.time] as [String: Any] }]
                    add()
                }
            }
            call.resolve(["feeds": out, "ms": Int(Date().timeIntervalSince(started) * 1000)])
        }
    }

    private static func readFeed(_ s: String) async -> ([FeedParser.Item], String) {
        guard let url = URL(string: s), url.scheme == "https" else { return ([], "bad address") }
        var req = URLRequest(url: url)
        let info = Bundle.main.infoDictionary
        req.setValue("\(info?["CFBundleDisplayName"] as? String ?? "Reader")/\(info?["CFBundleShortVersionString"] as? String ?? "1") (iPhone; feed reader)", forHTTPHeaderField: "User-Agent")
        req.setValue("application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.8", forHTTPHeaderField: "Accept")
        do {
            let (data, resp) = try await feedSession.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard code == 200 else { return ([], "answered \(code)") }
            guard data.count < 8 << 20 else { return ([], "too big") }
            let items = FeedParser.parse(data)
            return (items, items.isEmpty ? "no articles" : "")
        } catch {
            return ([], (error as? URLError)?.code == .timedOut ? "timed out" : "couldn't connect")
        }
    }

    /// { items: [text], likes: [text] } -> { matches: [{ i, c }], ms }: for each item, the closest
    /// reading and the cosine. `matches` is empty when the phone has no English sentence model.
    @objc func closeness(_ call: CAPPluginCall) {
        let items = (call.getArray("items") ?? []).compactMap { $0 as? String }
        let likes = (call.getArray("likes") ?? []).compactMap { $0 as? String }
        let started = Date()
        Self.meaning.async {
            guard !likes.isEmpty, let model = NLEmbedding.sentenceEmbedding(for: .english) else { call.resolve(["matches": [], "ms": 0]); return }
            func unit(_ s: String) -> [Double]? {
                if let hit = Self.vectors.object(forKey: s as NSString) as? [Double] { return hit }
                guard let v = model.vector(for: s) else { return nil }
                let len = v.reduce(0) { $0 + $1 * $1 }.squareRoot()
                guard len > 0 else { return nil }
                let u = v.map { $0 / len }
                Self.vectors.setObject(u as NSArray, forKey: s as NSString)
                return u
            }
            let mine = likes.map { unit($0) }
            let matches: [[String: Any]] = items.map { text in
                autoreleasepool {
                    var best = 0, top = -1.0
                    if let v = unit(text) {
                        for (i, m) in mine.enumerated() {
                            guard let m = m, m.count == v.count else { continue }
                            var dot = 0.0
                            for k in 0..<v.count { dot += v[k] * m[k] }
                            if dot > top { top = dot; best = i }
                        }
                    }
                    return ["i": best, "c": top]
                }
            }
            call.resolve(["matches": matches, "ms": Int(Date().timeIntervalSince(started) * 1000)])
        }
    }
}
