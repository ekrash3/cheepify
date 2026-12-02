import Foundation
import AVFoundation
import SherpaOnnx
import CryptoKit

/// Kokoro voices from the bundled model (kokoro-int8-multi-lang-v1_0).
/// Speaker ids come from the model's own `speaker2id` metadata, read from the exact file that
/// scripts/fetch-kokoro-model.sh pins by checksum. Only the English voices are offered, because
/// the bundle keeps only English pronunciation data.
enum KokoroVoices {
    struct Voice { let key: String; let sid: Int; let name: String; let lang: String }

    static let all: [Voice] = [
        ("af_alloy", 0), ("af_aoede", 1), ("af_bella", 2), ("af_heart", 3), ("af_jessica", 4), ("af_kore", 5),
        ("af_nicole", 6), ("af_nova", 7), ("af_river", 8), ("af_sarah", 9), ("af_sky", 10),
        ("am_adam", 11), ("am_echo", 12), ("am_eric", 13), ("am_fenrir", 14), ("am_liam", 15), ("am_michael", 16),
        ("am_onyx", 17), ("am_puck", 18), ("am_santa", 19),
        ("bf_alice", 20), ("bf_emma", 21), ("bf_isabella", 22), ("bf_lily", 23),
        ("bm_daniel", 24), ("bm_fable", 25), ("bm_george", 26), ("bm_lewis", 27),
    ].map { key, sid in
        let name = key.dropFirst(3).prefix(1).uppercased() + key.dropFirst(4)
        return Voice(key: key, sid: sid, name: String(name), lang: key.hasPrefix("b") ? "en-GB" : "en-US")
    }

    /// Heart first, then the rest by accent and name.
    static let ordered: [Voice] = all.sorted { a, b in
        if a.key == "af_heart" || b.key == "af_heart" { return a.key == "af_heart" }
        return a.lang == b.lang ? a.name < b.name : a.lang > b.lang
    }

    static let defaultKey = "af_heart"
    static func sid(for key: String) -> Int? { all.first { $0.key == key }?.sid }
}

/// Loads the model once at launch, picks the fastest thread count for this phone, warms up,
/// and generates audio. Generation runs on one serial queue at .userInitiated.
final class KokoroEngine {
    enum Status: String { case loading, ready, failed }

    static let sampleRate: Double = 24000
    let queue = DispatchQueue(label: "cheepify.kokoro", qos: .userInitiated)
    /// Main thread.
    private(set) var status: Status = .loading
    private(set) var error = ""
    var onStatus: (() -> Void)?

    private var tts: SherpaOnnxOfflineTtsWrapper?
    private(set) var threads = 0
    /// Seconds of generation per second of audio: recent average, and the last sentence.
    private(set) var rtf: Double = 0
    private(set) var lastRtf: Double = 0

    private static let threadsKey = "cheepify.kokoro.threads.v1"
    /// The bundled model folder; tests point it elsewhere.
    var modelDir: URL? = Bundle.main.url(forResource: "kokoro", withExtension: nil)

    func load() {
        queue.async {
            guard let dir = self.modelDir,
                  FileManager.default.fileExists(atPath: dir.appendingPathComponent("model.int8.onnx").path) else {
                self.finish(nil, error: "the model isn't in this build (run npm run ios, then build again)")
                return
            }
            // Thread count: measured once per phone and app build, then remembered.
            let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0"
            let key = "\(Self.threadsKey).\(build)"
            let saved = UserDefaults.standard.integer(forKey: key)
            var best: (tts: SherpaOnnxOfflineTtsWrapper, threads: Int, rtf: Double)?
            let candidates = saved > 0 ? [saved] : [2, 3, 4]
            for n in candidates {
                guard let t = Self.make(dir, threads: n) else { continue }
                _ = t.generate(text: "Hello.", sid: 3, speed: 1)  // warm-up
                if candidates.count == 1 { best = (t, n, 0); break }
                let t0 = CFAbsoluteTimeGetCurrent()
                let a = t.generate(text: "The quick brown fox jumps over the lazy dog, and then it rests a while.", sid: 3, speed: 1)
                let r = (CFAbsoluteTimeGetCurrent() - t0) / max(0.1, Double(a.n) / Self.sampleRate)
                CAPLogShim.log(String(format: "Kokoro benchmark: %d threads, RTF %.2f", n, r))
                if best == nil || r < best!.rtf { best = (t, n, r) }  // the slower instance is released here
            }
            guard let b = best else { self.finish(nil, error: "the model failed to load"); return }
            UserDefaults.standard.set(b.threads, forKey: key)
            self.threads = b.threads
            self.finish(b.tts, error: "")
            CAPLogShim.log("Kokoro ready with \(b.threads) threads")
        }
    }

    private static func make(_ dir: URL, threads: Int) -> SherpaOnnxOfflineTtsWrapper? {
        let p = { (f: String) in dir.appendingPathComponent(f).path }
        let kokoro = sherpaOnnxOfflineTtsKokoroModelConfig(
            model: p("model.int8.onnx"), voices: p("voices.bin"), tokens: p("tokens.txt"),
            dataDir: p("espeak-ng-data"), lexicon: p("lexicon-us-en.txt"))
        let model = sherpaOnnxOfflineTtsModelConfig(kokoro: kokoro, numThreads: threads, debug: 0)
        var config = sherpaOnnxOfflineTtsConfig(model: model)
        let t = SherpaOnnxOfflineTtsWrapper(config: &config)
        return t.tts != nil && t.sampleRate > 0 ? t : nil
    }

    private func finish(_ t: SherpaOnnxOfflineTtsWrapper?, error: String) {
        tts = t
        DispatchQueue.main.async {
            self.status = t != nil ? .ready : .failed
            self.error = error
            if t == nil { CAPLogShim.log("Kokoro failed: \(error)") }
            self.onStatus?()
        }
    }

    /// Call on `queue`. Returns 24 kHz mono float samples.
    func generate(_ text: String, sid: Int, speed: Float) -> [Float] {
        guard let tts = tts else { return [] }
        let t0 = CFAbsoluteTimeGetCurrent()
        let samples = tts.generate(text: text, sid: sid, speed: max(0.7, min(2.0, speed))).samples
        let audio = Double(samples.count) / Self.sampleRate
        if audio > 0.3 {
            let r = (CFAbsoluteTimeGetCurrent() - t0) / audio
            lastRtf = r
            rtf = rtf == 0 ? r : rtf * 0.8 + r * 0.2
            #if DEBUG
            CAPLogShim.log(String(format: "Kokoro RTF %.2f (avg %.2f) for %.1fs: %@", r, rtf, audio, String(text.prefix(40))))
            #endif
        }
        return samples
    }
}

/// Generated Kokoro audio for the open reading, on disk as 16-bit PCM, keyed by voice, speed and text.
/// Pause and resume, rewinds, re-reads and MP3 export reuse it.
final class AudioCache {
    static let shared = AudioCache()
    let io = DispatchQueue(label: "cheepify.audiocache", qos: .userInitiated)
    private let root: URL
    private let capBytes: Int64 = 400 * 1024 * 1024
    private var writes = 0

    init() {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        root = caches.appendingPathComponent("cheepify-audio", isDirectory: true)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    static func key(_ text: String, sid: Int, speed: Float) -> String {
        let d = SHA256.hash(data: Data("\(sid)|\(String(format: "%.2f", speed))|\(text)".utf8))
        return d.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    private func dir(_ reading: String) -> URL {
        root.appendingPathComponent(reading.isEmpty ? "_" : reading.replacingOccurrences(of: "/", with: "_"), isDirectory: true)
    }
    private func file(_ reading: String, _ key: String) -> URL { dir(reading).appendingPathComponent(key + ".pcm") }

    func has(_ reading: String, _ key: String) -> Bool { FileManager.default.fileExists(atPath: file(reading, key).path) }

    /// Synchronous read; call off the main thread.
    func read(_ reading: String, _ key: String) -> [Float]? {
        guard let data = try? Data(contentsOf: file(reading, key)), data.count >= 2 else { return nil }
        return data.withUnsafeBytes { raw in
            raw.bindMemory(to: Int16.self).map { Float($0) / 32767 }
        }
    }

    func write(_ reading: String, _ key: String, _ samples: [Float]) {
        io.async {
            try? FileManager.default.createDirectory(at: self.dir(reading), withIntermediateDirectories: true)
            var pcm = [Int16](repeating: 0, count: samples.count)
            for i in 0..<samples.count { pcm[i] = Int16(max(-1, min(1, samples[i])) * 32767) }
            let data = pcm.withUnsafeBufferPointer { Data(buffer: $0) }
            try? data.write(to: self.file(reading, key), options: .atomic)
            self.writes += 1
            if self.writes % 25 == 0 { self.enforceCap() }
        }
    }

    func remove(_ reading: String) { io.async { try? FileManager.default.removeItem(at: self.dir(reading)) } }

    /// Drop every reading's audio except `keep` (the one that may reopen after a relaunch).
    func removeAll(except keep: String) {
        io.async {
            let keepDir = self.dir(keep).lastPathComponent
            for d in (try? FileManager.default.contentsOfDirectory(at: self.root, includingPropertiesForKeys: nil)) ?? [] where d.lastPathComponent != keepDir {
                try? FileManager.default.removeItem(at: d)
            }
            self.enforceCap()
        }
    }

    /// Oldest files go first once the cache passes its size cap.
    private func enforceCap() {
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey]
        guard let e = fm.enumerator(at: root, includingPropertiesForKeys: keys) else { return }
        var files: [(URL, Int64, Date)] = []
        var total: Int64 = 0
        for case let u as URL in e {
            guard let v = try? u.resourceValues(forKeys: Set(keys)), let size = v.fileSize else { continue }
            files.append((u, Int64(size), v.contentModificationDate ?? .distantPast))
            total += Int64(size)
        }
        guard total > capBytes else { return }
        for (u, size, _) in files.sorted(by: { $0.2 < $1.2 }) {
            try? fm.removeItem(at: u)
            total -= size
            if total <= capBytes * 8 / 10 { break }
        }
    }
}

/// Splits a sentence for a fast start: the first piece ends at a comma or clause break,
/// or after about 8 words, so the first audio is ready in a second or two.
enum FastStart {
    static func split(_ s: String) -> [String] {
        let words = s.split(separator: " ", omittingEmptySubsequences: true)
        guard words.count > 10 else { return [s] }
        var count = 0
        for (i, w) in words.enumerated() {
            count += 1
            let breakHere = count >= 3 && (w.hasSuffix(",") || w.hasSuffix(";") || w.hasSuffix(":") || w.hasSuffix("—")) || count >= 8
            if breakHere {
                let first = words[...i].joined(separator: " ")
                let rest = words[(i + 1)...].joined(separator: " ")
                return rest.split(separator: " ").count >= 3 ? [first, rest] : [s]
            }
        }
        return [s]
    }
}

/// Plays a reading with Kokoro. Keeps about 50 seconds of audio generated ahead, starts with a
/// short first piece, and never lets the player go idle: if generation falls behind it plays
/// short silence until the next piece is ready, so iOS keeps the app running while locked.
/// The pause before each sentence is silence at the start of its buffer, so stopping right after
/// a sentence never clips the next one.
final class KokoroPlayer {
    struct Unit {
        let sentence: Int
        let text: String
        let first: Bool   // first piece of the sentence (fires the sentence event)
        let last: Bool    // last piece (finishing it finishes the sentence)
        let lead: Double  // silence before it, in seconds
    }
    private enum Item { case unit(Unit, Double), silence }

    let engine: KokoroEngine
    let cache = AudioCache.shared
    private let audio = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: KokoroEngine.sampleRate, channels: 1, interleaved: false)!

    // Callbacks (main thread)
    var onStart: ((Int) -> Void)?
    /// Sentence i finished. Return true to keep going.
    var onFinish: ((Int) -> Bool)?
    var onSlow: (() -> Void)?
    var onStats: ((_ buffered: Double, _ waiting: Bool) -> Void)?

    // Set by the plugin
    var sentences: [String] = []
    var paraEnds = Set<Int>()
    var readingId = ""
    var sid = 3
    var speed: Float = 1

    /// Seconds of audio to keep generated ahead of playback.
    var targetAhead: Double = 50

    // State, main thread only
    private var token = 0 { didSet { liveToken.set(token) } }
    private let liveToken = AtomicInt()
    private var plan: [Unit] = []          // units still to produce, in order
    private var nextSentence = 0           // next sentence to add to the plan
    private var startSentence = 0
    private var busy = false               // one produce job (cache read or generation) at a time
    private var queue: [Item] = []         // what's on the player node, in order
    private var bufferedAhead: Double = 0  // seconds of speech on the node
    private var waiting = false            // playing silence while generation catches up
    private var warnedSlow = false
    private(set) var isPaused = false
    private(set) var active = false

    init(engine: KokoroEngine) {
        self.engine = engine
        audio.attach(node)
        audio.connect(node, to: audio.mainMixerNode, format: format)
        #if os(macOS)
        audio.mainMixerNode.outputVolume = 0  // the macOS test harness runs silently
        #endif
    }

    var speedKey: Float { max(0.7, min(2.0, speed)) }

    /// Start (or restart) at sentence i, with a short first piece unless it's already cached.
    func start(at i: Int) {
        reset()
        guard i < sentences.count else { return }
        active = true
        startSentence = i
        nextSentence = i
        let whole = AudioCache.key(sentences[i], sid: sid, speed: speedKey)
        let parts = cache.has(readingId, whole) ? [sentences[i]] : FastStart.split(sentences[i])
        for (k, t) in parts.enumerated() {
            plan.append(Unit(sentence: i, text: t, first: k == 0, last: k == parts.count - 1, lead: k == 0 ? 0 : 0.05))
        }
        nextSentence = i + 1
        startEngine()
        node.play()
        pump()
    }

    func pause() { node.pause(); isPaused = true }

    func resume() {
        startEngine()
        node.play()
        isPaused = false
    }

    func stop() { reset() }

    /// Stop the audio engine so the audio session can be deactivated.
    func shutdown() { if audio.isRunning { audio.stop() } }

    /// Voice or speed changed. Audio cached on disk for other settings stays valid for later.
    func invalidate() { token += 1; busy = false }

    private func reset() {
        token += 1
        node.stop()
        queue.removeAll()
        plan.removeAll()
        bufferedAhead = 0
        busy = false
        waiting = false
        isPaused = false
        active = false
    }

    private func startEngine() {
        if !audio.isRunning {
            audio.prepare()
            do { try audio.start() } catch { CAPLogShim.log("Kokoro: audio engine failed to start: \(error)") }
        }
    }

    /// Produce the next unit if the buffer is short. Cached audio is read from disk; the rest is generated.
    private func pump() {
        guard active, !busy, bufferedAhead < targetAhead else { return }
        if plan.isEmpty {
            guard nextSentence < sentences.count else { return }
            let j = nextSentence
            nextSentence += 1
            plan.append(Unit(sentence: j, text: sentences[j], first: true, last: true,
                             lead: paraEnds.contains(j - 1) ? 0.45 : 0.12))
        }
        let u = plan.removeFirst()
        busy = true
        let t = token, sid = self.sid, speed = speedKey, reading = readingId
        let key = AudioCache.key(u.text, sid: sid, speed: speed)
        let deliver: ([Float]) -> Void = { samples in
            DispatchQueue.main.async {
                guard t == self.token else { return }
                self.busy = false
                self.enqueue(u, samples.isEmpty ? [Float](repeating: 0, count: 2400) : samples)
                self.pump()
            }
        }
        cache.io.async {
            if let hit = self.cache.read(reading, key) { deliver(hit); return }
            self.engine.queue.async {
                if self.liveToken.get() != t { return }   // a seek or voice change made this stale
                let samples = self.engine.generate(u.text, sid: sid, speed: speed)
                if !samples.isEmpty { self.cache.write(reading, key, samples) }
                deliver(samples)
                DispatchQueue.main.async { self.checkSpeed() }
            }
        }
    }

    private func enqueue(_ u: Unit, _ samples: [Float]) {
        let leadFrames = Int(u.lead * KokoroEngine.sampleRate)
        let n = leadFrames + samples.count
        guard let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)),
              let ch = buf.floatChannelData?[0] else { return }
        buf.frameLength = AVAudioFrameCount(n)
        for k in 0..<leadFrames { ch[k] = 0 }
        samples.withUnsafeBufferPointer { (ch + leadFrames).update(from: $0.baseAddress!, count: samples.count) }
        let secs = Double(n) / KokoroEngine.sampleRate
        let startsNow = queue.isEmpty
        queue.append(.unit(u, secs))
        bufferedAhead += secs
        scheduleOnNode(buf)
        if startsNow && u.first { onStart?(u.sentence) }
        if waiting { waiting = false }
        onStats?(bufferedAhead, waiting)
    }

    private func scheduleOnNode(_ buf: AVAudioPCMBuffer) {
        let t = token
        node.scheduleBuffer(buf, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            DispatchQueue.main.async { self?.itemDone(token: t) }
        }
    }

    /// Short silence keeps the node (and the app) running while generation catches up.
    private func scheduleSilence() {
        let frames = AVAudioFrameCount(0.25 * KokoroEngine.sampleRate)
        guard let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return }
        buf.frameLength = frames
        queue.append(.silence)
        waiting = true
        scheduleOnNode(buf)
        onStats?(bufferedAhead, waiting)
    }

    private func itemDone(token t: Int) {
        guard t == token, !queue.isEmpty else { return }
        let done = queue.removeFirst()
        if case let .unit(u, secs) = done {
            bufferedAhead = max(0, bufferedAhead - secs)
            if u.last {
                guard onFinish?(u.sentence) ?? false else { reset(); return }
            }
        }
        // Whatever is at the head now has started playing.
        if case let .unit(n, _)? = queue.first, n.first { onStart?(n.sentence) }
        let more = !plan.isEmpty || nextSentence < sentences.count
        if queue.isEmpty && more && active { scheduleSilence() }
        pump()
    }

    private func checkSpeed() {
        let r = engine.rtf
        // Generation slower than real time: the buffer drains. Say so once.
        if r > 1.05 && !warnedSlow && bufferedAhead < 5 { warnedSlow = true; onSlow?() }
        onStats?(bufferedAhead, waiting)
    }

    /// Audio for one whole sentence from the cache (whole, or the two fast-start pieces), if present.
    /// Call off the main thread.
    func cachedSentence(_ text: String, sid: Int, speed: Float) -> [Float]? {
        if let whole = cache.read(readingId, AudioCache.key(text, sid: sid, speed: speed)) { return whole }
        let parts = FastStart.split(text)
        guard parts.count == 2,
              let a = cache.read(readingId, AudioCache.key(parts[0], sid: sid, speed: speed)),
              let b = cache.read(readingId, AudioCache.key(parts[1], sid: sid, speed: speed)) else { return nil }
        return a + [Float](repeating: 0, count: Int(0.05 * KokoroEngine.sampleRate)) + b
    }
}

final class AtomicInt {
    private let lock = NSLock()
    private var v = 0
    func get() -> Int { lock.lock(); defer { lock.unlock() }; return v }
    func set(_ n: Int) { lock.lock(); v = n; lock.unlock() }
}

/// Logging that works without importing Capacitor here.
enum CAPLogShim {
    static func log(_ s: String) { NSLog("⚡️ Cheepify: %@", s) }
}
