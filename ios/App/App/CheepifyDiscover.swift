import Foundation
import NaturalLanguage
import Capacitor

/// Discover: fetches the chosen sources' public feeds straight from the publishers, and scores how
/// close each headline is in meaning to the person's readings with Apple's on-device language
/// tools. No server, and what the person reads never leaves the phone. discover.js does the ranking.
extension CheepifySpeech {
    private static let feedSession: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 9
        c.timeoutIntervalForResource = 20
        c.httpMaximumConnectionsPerHost = 3
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.urlCache = URLCache(memoryCapacity: 2 << 20, diskCapacity: 40 << 20)   // unchanged feeds cost nothing
        return URLSession(configuration: c)
    }()
    private static let meaning = DispatchQueue(label: "cheepify.meaning", qos: .userInitiated)
    private static let vectors: NSCache<NSString, NSArray> = { let c = NSCache<NSString, NSArray>(); c.countLimit = 3000; return c }()

    /// { feeds: [{ urls, links? }] } -> { feeds: [{ url, items: [{ title, url, summary, time }], error }], ms, debug },
    /// in order. Each feed's addresses are tried until one has articles; `links` reads a page's own links.
    @objc func scanFeeds(_ call: CAPPluginCall) {
        let feeds: [(urls: [String], links: String)] = (call.getArray("feeds") ?? []).compactMap { $0 as? [String: Any] }.map { ($0["urls"] as? [String] ?? [], $0["links"] as? String ?? "") }
        let started = Date()
        Task.detached(priority: .userInitiated) {
            let got = await Self.gather(feeds.count) { i in await Self.readFeed(feeds[i].urls, links: feeds[i].links) }
            let out: [[String: Any]] = got.enumerated().map { i, r in
                ["url": feeds[i].urls.first ?? "", "error": r.1, "items": r.0.map { ["title": $0.title, "url": $0.url, "summary": $0.summary, "time": $0.time] as [String: Any] }]
            }
            var debug = false
            #if DEBUG
            debug = true
            #endif
            call.resolve(["feeds": out, "ms": Int(Date().timeIntervalSince(started) * 1000), "debug": debug])
        }
    }

    /// { urls } -> { pages: [{ free: "yes" | "no" | "", words }], ms }, in order: whether the publisher
    /// labels each article as free. Wi-Fi only, since it loads each page once.
    @objc func checkFree(_ call: CAPPluginCall) {
        let urls = (call.getArray("urls") ?? []).compactMap { $0 as? String }
        let started = Date()
        Task.detached(priority: .utility) {
            let out: [[String: Any]] = await Self.gather(urls.count) { i -> (String, Int, Int) in
                guard let u = URL(string: urls[i]), let (html, code) = await Self.page(u, wifi: true) else { return ("", 0, 0) }
                guard code == 200 else { return ("", 0, code) }
                let free = FeedParser.isFree(html)
                return (free == nil ? "" : free! ? "yes" : "no", free == false ? 0 : FeedParser.words(html), code)
            }.map { ["free": $0.0, "words": $0.1, "code": $0.2] }
            call.resolve(["pages": out, "ms": Int(Date().timeIntervalSince(started) * 1000)])
        }
    }

    /// Runs `work` for 0..<count, eight at a time, and returns the results in order.
    private static func gather<T: Sendable>(_ count: Int, _ work: @escaping @Sendable (Int) async -> T) async -> [T] {
        var out = [T?](repeating: nil, count: count)
        await withTaskGroup(of: (Int, T).self) { group in
            var next = 0
            while next < min(8, count) { let i = next; next += 1; group.addTask { (i, await work(i)) } }
            for await (i, r) in group {
                out[i] = r
                if next < count { let j = next; next += 1; group.addTask { (j, await work(j)) } }
            }
        }
        return out.compactMap { $0 }
    }

    private static func request(_ url: URL, _ accept: String, _ what: String) -> URLRequest {
        var req = URLRequest(url: url)
        let info = Bundle.main.infoDictionary
        req.setValue("\(info?["CFBundleDisplayName"] as? String ?? "Reader")/\(info?["CFBundleShortVersionString"] as? String ?? "1") (iPhone; \(what))", forHTTPHeaderField: "User-Agent")
        req.setValue(accept, forHTTPHeaderField: "Accept")
        return req
    }

    private static func page(_ url: URL, wifi: Bool) async -> (String, Int)? {
        guard url.scheme == "https" else { return nil }
        var req = request(url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", "user-requested page")
        req.allowsExpensiveNetworkAccess = !wifi
        req.allowsConstrainedNetworkAccess = !wifi
        guard let (data, resp) = try? await feedSession.data(for: req), data.count < 8 << 20 else { return nil }
        return (String(decoding: data, as: UTF8.self), (resp as? HTTPURLResponse)?.statusCode ?? 0)
    }

    private static func readFeed(_ urls: [String], links: String) async -> ([FeedParser.Item], String) {
        var why = "bad address"
        for s in urls {
            guard let url = URL(string: s), url.scheme == "https" || url.host == "feeds.harvardbusiness.org" else { continue }
            do {
                let (data, resp) = try await feedSession.data(for: request(url, "application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.8", "feed reader"))
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard code == 200 else { why = "answered \(code)"; continue }
                guard data.count < 8 << 20 else { why = "too big"; continue }
                var items = FeedParser.parse(data)
                if items.isEmpty {
                    let html = String(decoding: data, as: UTF8.self), base = resp.url ?? url
                    if !links.isEmpty { items = FeedParser.links(html, base: base, prefix: links) }
                    else if let moved = FeedParser.feedLink(html, base: base), moved != url,
                            let (d, r) = try? await feedSession.data(for: request(moved, "application/rss+xml,application/xml;q=0.9,*/*;q=0.8", "feed reader")),
                            (r as? HTTPURLResponse)?.statusCode == 200 { items = FeedParser.parse(d) }
                }
                if !items.isEmpty { return (items, "") }
                why = "no articles"
            } catch {
                why = (error as? URLError)?.code == .timedOut ? "timed out" : "couldn't connect"
            }
        }
        return ([], why)
    }

    /// { items: [text], likes: [text] } -> { matches: [{ i, c }], ms }: for each item, the closest
    /// reading and the cosine. `matches` is empty when the phone has no English sentence model.
    @objc func closeness(_ call: CAPPluginCall) {
        let items = (call.getArray("items") ?? []).compactMap { $0 as? String }
        let likes = (call.getArray("likes") ?? []).compactMap { $0 as? String }
        let started = Date()
        Self.meaning.async {
            guard !likes.isEmpty, let (engine, model) = Self.reader() else { call.resolve(["matches": [], "ms": 0, "engine": "none"]); return }
            func unit(_ s: String) -> [Double]? {
                if let hit = Self.vectors.object(forKey: (engine + s) as NSString) as? [Double] { return hit }
                guard let v = model(s) else { return nil }
                let len = v.reduce(0) { $0 + $1 * $1 }.squareRoot()
                guard len > 0 else { return nil }
                let u = v.map { $0 / len }
                Self.vectors.setObject(u as NSArray, forKey: (engine + s) as NSString)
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
            call.resolve(["matches": matches, "ms": Int(Date().timeIntervalSince(started) * 1000), "engine": engine])
        }
    }

    /// The best way this phone has to turn text into numbers: Apple's sentence model, else its
    /// newer contextual model (iOS fetches it once), else the average of its word vectors.
    private static func reader() -> (String, (String) -> [Double]?)? {
        if let m = NLEmbedding.sentenceEmbedding(for: .english) { return ("sentence", { m.vector(for: $0) }) }
        func add(_ sum: inout [Double], _ v: [Double]) { if sum.isEmpty { sum = v } else if sum.count == v.count { for i in 0..<v.count { sum[i] += v[i] } } }
        if #available(iOS 17.0, *), let m = NLContextualEmbedding(language: .english) {
            if m.hasAvailableAssets, (try? m.load()) != nil {
                return ("contextual", { text in
                    guard let r = try? m.embeddingResult(for: text, language: .english) else { return nil }
                    var sum: [Double] = []
                    r.enumerateTokenVectors(in: text.startIndex..<text.endIndex) { v, _ in add(&sum, v); return true }
                    return sum.isEmpty ? nil : sum
                })
            }
            m.requestAssets { _, _ in }   // ready for a later scan
        }
        if let m = NLEmbedding.wordEmbedding(for: .english) {
            return ("words", { text in
                var sum: [Double] = []
                for w in text.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted) where w.count > 3 { if let v = m.vector(for: w) { add(&sum, v) } }
                return sum.isEmpty ? nil : sum
            })
        }
        return nil
    }
}
