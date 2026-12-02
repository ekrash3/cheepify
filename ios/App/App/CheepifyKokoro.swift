import Foundation
import AVFoundation
import SherpaOnnx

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

/// Loads the model once and generates audio. All calls run on one serial background queue.
final class KokoroEngine {
    enum Status: String { case loading, ready, failed }

    static let sampleRate: Double = 24000
    let queue = DispatchQueue(label: "cheepify.kokoro", qos: .userInitiated)
    private(set) var status: Status = .loading
    private(set) var error = ""
    private var tts: SherpaOnnxOfflineTtsWrapper?

    /// Seconds of generation per second of audio, averaged over recent sentences.
    private(set) var rtf: Double = 0

    func load() {
        queue.async {
            guard let dir = Bundle.main.url(forResource: "kokoro", withExtension: nil),
                  FileManager.default.fileExists(atPath: dir.appendingPathComponent("model.int8.onnx").path) else {
                self.fail("The Kokoro model isn't in this build. Run npm run ios, then build again.")
                return
            }
            let p = { (f: String) in dir.appendingPathComponent(f).path }
            let kokoro = sherpaOnnxOfflineTtsKokoroModelConfig(
                model: p("model.int8.onnx"), voices: p("voices.bin"), tokens: p("tokens.txt"),
                dataDir: p("espeak-ng-data"), lexicon: p("lexicon-us-en.txt"))
            let threads = min(4, max(1, ProcessInfo.processInfo.activeProcessorCount / 2))
            let model = sherpaOnnxOfflineTtsModelConfig(kokoro: kokoro, numThreads: threads, debug: 0)
            var config = sherpaOnnxOfflineTtsConfig(model: model)
            let t = SherpaOnnxOfflineTtsWrapper(config: &config)
            guard t.tts != nil, t.sampleRate > 0 else {
                self.fail("The Kokoro model failed to load.")
                return
            }
            self.tts = t
            DispatchQueue.main.async { self.status = .ready }
            CAPLogShim.log("Kokoro ready: \(t.numSpeakers) speakers at \(t.sampleRate) Hz, \(threads) threads")
        }
    }

    private func fail(_ msg: String) {
        DispatchQueue.main.async { self.status = .failed; self.error = msg }
        CAPLogShim.log("Kokoro: \(msg)")
    }

    /// Call on `queue`. Returns 24 kHz mono float samples.
    func generate(_ text: String, sid: Int, speed: Float) -> [Float] {
        guard let tts = tts else { return [] }
        let t0 = CFAbsoluteTimeGetCurrent()
        let samples = tts.generate(text: text, sid: sid, speed: max(0.7, min(2.0, speed))).samples
        let audio = Double(samples.count) / Self.sampleRate
        if audio > 0.3 {
            let r = (CFAbsoluteTimeGetCurrent() - t0) / audio
            rtf = rtf == 0 ? r : rtf * 0.7 + r * 0.3
        }
        return samples
    }
}

/// Plays a reading with Kokoro: generates a few sentences ahead on the engine's queue and
/// schedules them on an AVAudioPlayerNode. The pause before each sentence is silence at the
/// start of its buffer, so stopping right after a sentence never clips the next one.
final class KokoroPlayer {
    let engine: KokoroEngine
    private let audio = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: KokoroEngine.sampleRate, channels: 1, interleaved: false)!

    // Callbacks (main thread)
    var onStart: ((Int) -> Void)?
    /// Called when sentence i finished. Return true to keep going.
    var onFinish: ((Int) -> Bool)?
    var onSlow: (() -> Void)?

    // Set by the plugin before playing
    var sentences: [String] = []
    var paraEnds = Set<Int>()
    var sid = 3
    var speed: Float = 1

    // State, main thread only
    private var token = 0 { didSet { liveToken.set(token) } }
    private let liveToken = AtomicInt()    // readable from the generation queue
    private var nextIndex = 0              // next sentence to schedule
    private var cache: [Int: [Float]] = [:]
    private var requested = Set<Int>()
    private var scheduled: [Int] = []      // indices on the node, in order
    private var current: Int?              // the sentence playing now
    private var firstIndex = 0             // no lead-in silence for the first sentence after a (re)start
    private var lookAhead = 3
    private var warnedSlow = false
    private(set) var isPaused = false

    init(engine: KokoroEngine) {
        self.engine = engine
        audio.attach(node)
        audio.connect(node, to: audio.mainMixerNode, format: format)
    }

    /// Start (or restart) at sentence i. Drops anything generated for other settings.
    func start(at i: Int) {
        reset(keepCache: true)
        cache = cache.filter { $0.key >= i && $0.key <= i + lookAhead }
        firstIndex = i
        nextIndex = i
        startEngine()
        node.play()
        fill(from: i)
    }

    func pause() {
        node.pause()
        isPaused = true
    }

    func resume() {
        startEngine()
        node.play()
        isPaused = false
    }

    func stop() {
        reset(keepCache: true)
    }

    /// Stop the audio engine so the audio session can be deactivated.
    func shutdown() {
        if audio.isRunning { audio.stop() }
    }

    /// Voice or speed changed: what's generated ahead no longer applies.
    func invalidate() {
        token += 1
        cache.removeAll()
        requested.removeAll()
    }

    private func reset(keepCache: Bool) {
        token += 1
        node.stop()
        scheduled.removeAll()
        current = nil
        isPaused = false
        requested.removeAll()
        if !keepCache { cache.removeAll() }
    }

    private func startEngine() {
        if !audio.isRunning {
            audio.prepare()
            do { try audio.start() } catch { CAPLogShim.log("Kokoro: audio engine failed to start: \(error)") }
        }
    }

    /// Make sure sentences from `from` up to the look-ahead are generated and scheduled.
    private func fill(from: Int) {
        let t = token
        let last = min(sentences.count - 1, from + lookAhead)
        guard from <= last else { return }
        for j in from...last where cache[j] == nil && !requested.contains(j) {
            requested.insert(j)
            let text = sentences[j], sid = self.sid, speed = self.speed
            engine.queue.async { [weak self] in
                guard let self = self else { return }
                // Skip work that a seek or a voice change made stale.
                if self.liveToken.get() != t { return }
                let samples = self.engine.generate(text, sid: sid, speed: speed)
                DispatchQueue.main.async {
                    guard t == self.token else { return }
                    self.cache[j] = samples.isEmpty ? [0] : samples
                    self.requested.remove(j)
                    self.checkSpeed()
                    self.scheduleReady()
                }
            }
        }
        scheduleReady()
    }

    /// Schedule cached sentences in order, as far as they're contiguous.
    private func scheduleReady() {
        while nextIndex < sentences.count, let samples = cache[nextIndex], scheduled.count < lookAhead + 1 {
            schedule(nextIndex, samples)
            nextIndex += 1
        }
    }

    private func schedule(_ j: Int, _ samples: [Float]) {
        let lead = j == firstIndex ? 0 : (paraEnds.contains(j - 1) ? 0.45 : 0.12)
        let leadFrames = Int(lead * KokoroEngine.sampleRate)
        let n = leadFrames + samples.count
        guard let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)),
              let ch = buf.floatChannelData?[0] else { return }
        buf.frameLength = AVAudioFrameCount(n)
        for k in 0..<leadFrames { ch[k] = 0 }
        samples.withUnsafeBufferPointer { src in
            (ch + leadFrames).update(from: src.baseAddress!, count: samples.count)
        }
        let t = token
        let wasIdle = scheduled.isEmpty && current == nil
        scheduled.append(j)
        node.scheduleBuffer(buf, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            DispatchQueue.main.async { self?.finished(j, token: t) }
        }
        if wasIdle { begin(j) }
    }

    private func begin(_ j: Int) {
        current = j
        onStart?(j)
    }

    private func finished(_ j: Int, token t: Int) {
        guard t == token, scheduled.first == j else { return }
        scheduled.removeFirst()
        cache[j] = nil
        current = nil
        guard onFinish?(j) ?? false else { reset(keepCache: false); return }
        if let n = scheduled.first { begin(n) }
        // Keep the look-ahead topped up from whatever plays next.
        fill(from: j + 1)
        scheduleReady()
    }

    private func checkSpeed() {
        let r = engine.rtf
        // Generation slower than real time: look further ahead; if that can't help, say so once.
        if r > 0.7 && lookAhead < 6 { lookAhead = 6 }
        if r > 1.05 && !warnedSlow { warnedSlow = true; onSlow?() }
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
