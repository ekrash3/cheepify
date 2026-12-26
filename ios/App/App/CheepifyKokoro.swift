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
    /// The second voice of a two-voice reading: Michael, or Heart when the first is a man's voice.
    static func partner(of sid: Int) -> Int {
        let key = all.first { $0.sid == sid }?.key ?? ""
        return key.dropFirst().first == "m" ? 3 : 16
    }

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
    /// Text to phonemes. Stays loaded when the model is released; used only on `queue`.
    private var g2p: EnglishG2P?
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
            self.g2p = EnglishG2P(lexicon: dir.appendingPathComponent("lexicon-us-en.txt"), names: BARTG2P.resource("names.txt"), bart: BARTG2P.fromBundle())
            guard let g2p = self.g2p else { self.finish(nil, error: "the pronunciation list isn't in this build"); return }
            // Thread count: measured once per phone and app build, then remembered.
            let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0"
            let key = "\(Self.threadsKey).\(build)"
            let saved = UserDefaults.standard.integer(forKey: key)
            var best: (threads: Int, rtf: Double)?
            if saved == 0 {
                // One model in memory at a time: each is measured, then released.
                for n in [2, 3, 4] {
                    autoreleasepool {
                        guard let t = Self.make(dir, threads: n) else { return }
                        _ = Self.speak(t, g2p.phonemes("Hello."), sid: 3, speed: 1)  // warm-up
                        let t0 = CFAbsoluteTimeGetCurrent()
                        let a = Self.speak(t, g2p.phonemes("The quick brown fox jumps over the lazy dog, and then it rests a while."), sid: 3, speed: 1)
                        let r = (CFAbsoluteTimeGetCurrent() - t0) / max(0.1, Double(a.count) / Self.sampleRate)
                        CAPLogShim.log(String(format: "Kokoro benchmark: %d threads, RTF %.2f", n, r))
                        if best == nil || r < best!.rtf { best = (n, r) }
                    }
                }
            }
            let n = saved > 0 ? saved : (best?.threads ?? 0)
            guard n > 0, let t = Self.make(dir, threads: n) else { self.finish(nil, error: "the model failed to load"); return }
            _ = Self.speak(t, g2p.phonemes("Hello."), sid: 3, speed: 1)  // warm-up
            UserDefaults.standard.set(n, forKey: key)
            self.threads = n
            self.finish(t, error: "")
            CAPLogShim.log("Kokoro ready with \(n) threads")
        }
    }

    private static func make(_ dir: URL, threads: Int) -> SherpaOnnxOfflineTtsWrapper? {
        let p = { (f: String) in dir.appendingPathComponent(f).path }
        let kokoro = sherpaOnnxOfflineTtsKokoroModelConfig(
            model: p("model.int8.onnx"), voices: p("voices.bin"), tokens: p("tokens.txt"),
            lexicon: p("lexicon-us-en.txt"))
        let model = sherpaOnnxOfflineTtsModelConfig(kokoro: kokoro, numThreads: threads, debug: 0)
        var config = sherpaOnnxOfflineTtsConfig(model: model)
        let t = SherpaOnnxOfflineTtsWrapper(config: &config)
        return t.tts != nil && t.sampleRate > 0 ? t : nil
    }

    /// Kokoro says exactly these phonemes. sherpa-onnx's own text path would skip words that aren't
    /// in its list, so text never goes to it directly.
    private static func speak(_ t: SherpaOnnxOfflineTtsWrapper, _ phonemes: String, sid: Int, speed: Float) -> [Float] {
        guard !phonemes.isEmpty else { return [] }
        let c = SherpaOnnxGenerationConfigSwift(speed: speed, sid: sid, phonemeCodepoints: [phonemes.unicodeScalars.map { Int32($0.value) }])
        return t.generateWithConfig(text: phonemes, config: c, callback: nil, arg: nil).samples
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

    /// Frees the model (about 400 MB) while nothing needs it; the next `generate` loads it again.
    /// Call on `queue`.
    func unload() {
        guard tts != nil, threads > 0 else { return }
        tts = nil
        unloaded = true
        CAPLogShim.log("Kokoro model released to save memory")
    }
    private var unloaded = false

    /// Call on `queue`. Returns 24 kHz mono float samples.
    func generate(_ text: String, sid: Int, speed: Float) -> [Float] {
        if tts == nil && unloaded, let dir = modelDir {
            tts = Self.make(dir, threads: threads)
            unloaded = tts == nil
        }
        guard let tts = tts, let g2p = g2p else { return [] }
        let t0 = CFAbsoluteTimeGetCurrent()
        let samples = Loudness.apply(Self.speak(tts, g2p.phonemes(text), sid: sid, speed: max(0.7, min(2.0, speed))))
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

/// Kokoro's raw output peaks around 0.35 to 0.45 of full scale, about 8 dB quieter than it could be,
/// so the phone's volume ends up high and its hiss with it. A fixed gain (the same for every
/// sentence, so loudness stays even) with a soft limiter for the rare peak that would clip.
/// Loudness normalization (#8), the same as the web's `polish` in app/js/locked.js: every sentence
/// is brought to the same loudness (RMS of its voiced samples, -16 dBFS: about the +7 dB fixed
/// boost the maintainer liked, since Kokoro's raw voiced level is about -22 dBFS), at most +12 dB, then a
/// soft limiter for peaks and 6 ms fades so joins don't click.
enum Loudness {
    static let targetDb: Float = -16
    static let maxGainDb: Float = 12
    static let knee: Float = 0.8

    static func apply(_ x: [Float]) -> [Float] {
        guard !x.isEmpty else { return x }
        var sum: Float = 0, count = 0
        for v in x where abs(v) > 0.01 { sum += v * v; count += 1 }
        var gain: Float = 1
        if count > 0 {
            let rms = (sum / Float(count)).squareRoot()
            gain = min(powf(10, maxGainDb / 20), powf(10, targetDb / 20) / rms)
        }
        var y = x.map { v -> Float in
            let s = v * gain, a = abs(s)
            guard a > knee else { return s }
            let over = (1 - knee) * Float(tanh(Double((a - knee) / (1 - knee))))
            return s < 0 ? -(knee + over) : knee + over
        }
        let f = min(y.count / 2, Int(KokoroEngine.sampleRate * 0.006))
        if f > 0 { for k in 0..<f { let g = Float(k) / Float(f); y[k] *= g; y[y.count - 1 - k] *= g } }
        return y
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
        // "v5": audio made with EnglishG2P's pronunciations (v4 used espeak-ng for unlisted words).
        let d = SHA256.hash(data: Data("v5|\(sid)|\(String(format: "%.2f", speed))|\(text)".utf8))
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

    /// A whole sentence from the cache (cut in pieces either way playback cuts them), or nil.
    func sentence(_ reading: String, _ text: String, sid: Int, speed: Float) -> [Float]? {
        for fast in [false, true] {
            var out: [Float] = []
            var ok = true
            for (k, p) in Pieces.of(text, fast: fast).enumerated() {
                guard let a = read(reading, AudioCache.key(p, sid: sid, speed: speed)) else { ok = false; break }
                if k > 0 { out += [Float](repeating: 0, count: Int(Pieces.gap * KokoroEngine.sampleRate)) }
                out += a
            }
            if ok { return out }
        }
        return nil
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

/// How a sentence is generated. Long sentences go in pieces of at most about 150 characters,
/// split at a comma or clause break where possible: Kokoro's working memory grows with the
/// length of what it generates (on the Mac, about 410 MB for short text and 775 MB for 345
/// characters), and ONNX Runtime keeps that peak. `fast` also makes the first piece short.
enum Pieces {
    static let maxChars = 150
    /// Silence between the pieces of one sentence, in seconds.
    static let gap = 0.05

    static func of(_ s: String, fast: Bool) -> [String] {
        (fast ? FastStart.split(s) : [s]).flatMap(cap)
    }

    static func cap(_ s: String) -> [String] {
        guard s.count > maxChars else { return [s] }
        var out: [String] = []
        var cur: [Substring] = []
        var len = 0
        var clause = -1  // index in `cur` of the last word that ends a clause
        for w in s.split(separator: " ", omittingEmptySubsequences: true) {
            if len > 0 && len + 1 + w.count > maxChars {
                let cut = clause >= 0 && cur[...clause].joined(separator: " ").count >= 40 ? clause : cur.count - 1
                out.append(cur[...cut].joined(separator: " "))
                cur = Array(cur[(cut + 1)...])
                len = cur.isEmpty ? 0 : cur.joined(separator: " ").count
                clause = -1
            }
            cur.append(w)
            len += (len > 0 ? 1 : 0) + w.count
            if w.hasSuffix(",") || w.hasSuffix(";") || w.hasSuffix(":") || w.hasSuffix("—") { clause = cur.count - 1 }
        }
        if !cur.isEmpty {
            let rest = cur.joined(separator: " ")
            // A tiny tail sounds odd on its own; keep it with the piece before.
            if rest.count < 20, let last = out.popLast() { out.append(last + " " + rest) } else { out.append(rest) }
        }
        return out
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
    /// Sentences the second voice speaks (summaries).
    var alt = Set<Int>()
    private func sid(at i: Int) -> Int { alt.contains(i) ? KokoroVoices.partner(of: sid) : sid }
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
        let whole = Pieces.of(sentences[i], fast: false)
        let parts = whole.allSatisfy({ cache.has(readingId, AudioCache.key($0, sid: sid(at: i), speed: speedKey)) }) ? whole : Pieces.of(sentences[i], fast: true)
        for (k, t) in parts.enumerated() {
            plan.append(Unit(sentence: i, text: t, first: k == 0, last: k == parts.count - 1, lead: k == 0 ? 0 : Pieces.gap))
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
            let parts = Pieces.of(sentences[j], fast: false)
            for (k, t) in parts.enumerated() {
                plan.append(Unit(sentence: j, text: t, first: k == 0, last: k == parts.count - 1,
                                 lead: k > 0 ? Pieces.gap : paraEnds.contains(j - 1) ? 0.45 : 0.12))
            }
        }
        let u = plan.removeFirst()
        busy = true
        let t = token, sid = self.sid(at: u.sentence), speed = speedKey, reading = readingId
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

    /// Audio for one whole sentence from the cache (its usual pieces, or its fast-start pieces),
    /// if all of it is there. Call off the main thread.
    func cachedSentence(_ text: String, sid: Int, speed: Float) -> [Float]? {
        cache.sentence(readingId, text, sid: sid, speed: speed)
    }

    /// Whether `cachedSentence` would find it. Call off the main thread.
    static func isCached(_ text: String, reading: String, sid: Int, speed: Float) -> Bool {
        [false, true].contains { fast in Pieces.of(text, fast: fast).allSatisfy { AudioCache.shared.has(reading, AudioCache.key($0, sid: sid, speed: speed)) } }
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
