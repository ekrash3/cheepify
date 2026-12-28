import Foundation
import UIKit
import AVFoundation
import MediaPlayer
import Capacitor
import BackgroundTasks
import UserNotifications

/// Native playback for Cheepify. JS hands over the whole sentence queue once per reading,
/// and this plugin reads it continuously, so it keeps going after the phone locks and
/// JavaScript is frozen. Progress is reported back as `sentence` and `state` events.
@objc(CheepifySpeech)
public class CheepifySpeech: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "CheepifySpeech"
    public let jsName = "CheepifySpeech"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "load", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVoice", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "voices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSleep", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearSleep", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "state", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recognizeText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "summaryStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "summarize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "summaryEnd", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelExport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeReading", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forgetReading", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportEstimate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fetchPage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeInbox", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanFeeds", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeness", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkFree", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadSignedIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forgetSite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libChoose", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libForget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libList", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libRead", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libRemove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "libMove", returnType: CAPPluginReturnPromise),
    ]

    private var shareObserver: NSObjectProtocol?

    // Queue
    private var sentences: [String] = []
    private var paraEnds = Set<Int>()
    private var alt = Set<Int>()   // sentences the second voice speaks (summaries)
    private var wordsBefore: [Int] = [0]
    private var title = "Cheepify"
    private var readingId = ""
    private var index = 0

    // Playback
    private let synth = AVSpeechSynthesizer()
    private var current: AVSpeechUtterance?
    private var playing = false
    private var paused = false        // paused mid-sentence, can continue where it stopped
    private var interrupted = false   // paused by a call or Siri, resume when it ends
    private var rate: Float = 1       // the UI's 0.75x to 3x
    private var voice: AVSpeechSynthesisVoice?

    // Kokoro (default voice). `kokoroSid` nil means a device voice is selected.
    private let kokoro = KokoroEngine()
    private lazy var kplayer = KokoroPlayer(engine: kokoro)
    private var kokoroSid: Int?
    // While the model is still loading (first launch measures the phone), Kokoro playback waits for it.
    private var useKokoro: Bool { kokoroSid != nil && kokoro.status != .failed }
    private var exportBackgroundObserver: NSObjectProtocol?

    // Sleep timer
    private var sleepUntil: Date?
    private var sleepStopAt: Int?
    private var sleepAt = ""   // what the stop point is ("section", "chapter", "end"), for the UI after a reload

    // Export
    private var exportSynth: AVSpeechSynthesizer?
    private var exportCancelled = false
    private var exportExpired = false
    private var exportKeep: ExportKeepAlive?
    private var abortRender: (() -> Void)?

    // Audio session work (setCategory, setActive) can block for a while, so it runs off the main thread.
    private let sessionQueue = DispatchQueue(label: "cheepify.audiosession", qos: .userInitiated)
    private var sessionActive = false   // main thread
    private var startToken = 0          // a newer start, pause or stop cancels a start waiting for the session

    // Whether the reader screen is showing (else the library, with the mini player), so a relaunch
    // after iOS closed the app comes back to the same screen.
    private var readerOpen = true
    // How many times iOS killed the web view (it reloads and reattaches to this player).
    private var webReloads = 0
    private var lastWebReload: Date?

    private static let posKey = "cheepify.native.position"

    override public func load() {
        synth.delegate = self
        synth.usesApplicationAudioSession = true
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(onInterruption(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(onRouteChange(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        if #available(iOS 17.0, *) {
            nc.addObserver(self, selector: #selector(onVoicesChanged), name: AVSpeechSynthesizer.availableVoicesDidChangeNotification, object: nil)
        }
        nc.addObserver(self, selector: #selector(onEngineConfigChange), name: .AVAudioEngineConfigurationChange, object: nil)
        nc.addObserver(self, selector: #selector(onForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(onInboxChanged), name: .cheepifyInbox, object: nil)
        nc.addObserver(self, selector: #selector(onMemoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        nc.addObserver(self, selector: #selector(onWebReload), name: .cheepifyWebReload, object: nil)
        sessionQueue.async {
            do { try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: []) } catch {
                CAPLog.print("CheepifySpeech: audio session category error \(error)")
            }
        }
        // Load and warm up Kokoro now, in the background, so the first play is quick.
        kokoro.load()
        // Keep cached audio only for the reading that may come back after a relaunch.
        let saved = UserDefaults.standard.dictionary(forKey: Self.posKey)
        AudioCache.shared.removeAll(except: (saved?["closed"] as? Bool ?? false) ? "" : (saved?["id"] as? String ?? ""))
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.setupRemoteCommands()
            self.kokoro.onStatus = { [weak self] in
                guard let self = self else { return }
                if self.kokoro.status == .failed && self.kokoroSid != nil && self.playing {
                    self.kokoroSid = nil
                    self.startPlaying(at: self.index, notify: false)
                }
                self.notifyListeners("kokoroStatus", data: ["status": self.kokoro.status.rawValue, "error": self.kokoro.error, "threads": self.kokoro.threads])
            }
            self.kplayer.onStats = { [weak self] buffered, waiting in
                guard let self = self, UIApplication.shared.applicationState != .background else { return }
                self.notifyListeners("kokoroStats", data: ["rtf": self.kokoro.rtf, "lastRtf": self.kokoro.lastRtf, "threads": self.kokoro.threads, "buffered": buffered, "waiting": waiting])
            }
            self.kplayer.onStart = { [weak self] j in
                guard let self = self else { return }
                self.index = j
                self.sentenceStarted()
            }
            self.kplayer.onFinish = { [weak self] j in self?.sentenceFinished(j) ?? false }
            self.kplayer.onSlow = { [weak self] in
                self?.notifyListeners("kokoroSlow", data: ["rtf": self?.kokoro.rtf ?? 0])
            }
        }
    }

    // MARK: - JS API

    @objc func load(_ call: CAPPluginCall) {
        let list = call.getArray("sentences", String.self) ?? []
        let ends = call.getArray("paraEnds", Int.self) ?? []
        let second = Set(call.getArray("alt", Int.self) ?? [])
        let start = call.getInt("start") ?? 0
        let t = call.getString("title") ?? "Cheepify"
        let id = call.getString("id") ?? ""
        let open = call.getBool("open") ?? true
        DispatchQueue.main.async {
            self.halt()
            if !self.readingId.isEmpty && self.readingId != id { AudioCache.shared.remove(self.readingId) }
            self.readerOpen = open
            self.sentences = list
            self.paraEnds = Set(ends)
            self.kplayer.sentences = list
            self.kplayer.paraEnds = Set(ends)
            self.alt = second
            self.kplayer.alt = second
            self.kplayer.readingId = id
            self.kplayer.invalidate()
            self.title = t
            self.readingId = id
            var acc = 0
            self.wordsBefore = [0]
            for s in list { acc += s.split(whereSeparator: { $0.isWhitespace }).count; self.wordsBefore.append(acc) }
            self.index = max(0, min(start, max(0, list.count - 1)))
            self.clearSleepState()
            self.savePosition()
            self.updateNowPlaying()
            call.resolve()
        }
    }

    /// The reading was closed (the mini player's close button, or removed): stop, forget its cached
    /// audio, and don't bring it back at launch.
    @objc func closeReading(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            if id == self.readingId || id.isEmpty {
                self.halt()
                self.savePosition(closed: true)
                self.sentences = []
                self.kplayer.sentences = []
                self.updateNowPlaying()
            }
            if !id.isEmpty { AudioCache.shared.remove(id) }
            call.resolve()
        }
    }

    /// The reader screen opened or closed (playback carries on either way).
    @objc func setOpen(_ call: CAPPluginCall) {
        let open = call.getBool("open") ?? true
        DispatchQueue.main.async {
            self.readerOpen = open
            self.savePosition()
            call.resolve()
        }
    }

    /// A reading was removed from the library.
    @objc func forgetReading(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        if !id.isEmpty { AudioCache.shared.remove(id) }
        call.resolve()
    }

    @objc func play(_ call: CAPPluginCall) {
        let i = call.getInt("index")
        DispatchQueue.main.async {
            self.startPlaying(at: i, notify: false)
            call.resolve()
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pausePlaying(reason: "paused", notify: false)
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.halt()
            call.resolve()
        }
    }

    /// Moves the position without playing, so the lock screen's play starts there.
    @objc func seek(_ call: CAPPluginCall) {
        let i = call.getInt("index") ?? 0
        DispatchQueue.main.async {
            guard !self.sentences.isEmpty else { call.resolve(); return }
            if self.playing { self.startPlaying(at: i, notify: false) } else {
                self.index = max(0, min(i, self.sentences.count - 1))
                self.paused = false
                self.cancelSpeech()
                self.savePosition()
                self.updateNowPlaying()
            }
            call.resolve()
        }
    }

    @objc func setRate(_ call: CAPPluginCall) {
        let r = Float(call.getDouble("rate") ?? 1)
        DispatchQueue.main.async {
            let new = max(0.5, min(3, r))
            // Same speed: keep the audio generated ahead.
            guard new != self.rate else { call.resolve(); return }
            self.rate = new
            self.kplayer.speed = max(0.7, min(2.0, self.rate))
            self.kplayer.invalidate()  // what's generated ahead was for the old speed
            self.updateNowPlaying()
            call.resolve()
        }
    }

    @objc func setVoice(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            let wasKokoro = self.useKokoro, oldSid = self.kokoroSid, oldVoice = self.voice
            if id.hasPrefix("kokoro:"), let sid = KokoroVoices.sid(for: String(id.dropFirst(7))) {
                self.kokoroSid = sid
                self.kplayer.sid = sid
            } else {
                self.kokoroSid = nil
                self.voice = id.isEmpty ? nil : AVSpeechSynthesisVoice(identifier: id)
            }
            let changed = wasKokoro != self.useKokoro || oldSid != self.kokoroSid || oldVoice != self.voice
            if changed {
                self.kplayer.invalidate()
                // Switch mid-reading: pick up again at the current sentence with the new voice.
                if self.playing {
                    self.cancelSpeech()
                    self.paused = false
                    self.startPlaying(at: self.index, notify: false)
                }
            }
            call.resolve()
        }
    }

    @objc func voices(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.resolveVoices(call) }
    }

    private func resolveVoices(_ call: CAPPluginCall) {
        var list: [[String: Any]] = []
        if kokoro.status != .failed {
            list += KokoroVoices.ordered.map {
                ["id": "kokoro:" + $0.key, "name": $0.name, "lang": $0.lang, "quality": "kokoro", "backend": "kokoro", "novelty": false]
            }
        }
        list += AVSpeechSynthesisVoice.speechVoices().map { v in
            let q: String
            switch v.quality {
            case .premium: q = "premium"
            case .enhanced: q = "enhanced"
            default: q = "default"
            }
            var novelty = false
            if #available(iOS 17.0, *) { novelty = v.voiceTraits.contains(.isNoveltyVoice) }
            return ["id": v.identifier, "name": v.name, "lang": v.language, "quality": q, "backend": "system", "novelty": novelty]
        }
        call.resolve(["voices": list, "kokoro": ["status": kokoro.status.rawValue, "error": kokoro.error, "threads": kokoro.threads]])
    }

    @objc private func onVoicesChanged() {
        // A voice was downloaded or removed in Settings.
        DispatchQueue.main.async { self.notifyListeners("voicesChanged", data: [:]) }
    }

    @objc private func onEngineConfigChange() {
        // The audio engine stops when the output changes; carry on from the current sentence.
        DispatchQueue.main.async {
            guard self.playing, self.useKokoro else { return }
            self.startPlaying(at: self.index, notify: false)
        }
    }

    /// `minutes`: stop at the end of the sentence playing when the time is up.
    /// `stopAt`: stop before reading sentence `stopAt` (end of section, chapter or reading).
    @objc func setSleep(_ call: CAPPluginCall) {
        let minutes = call.getDouble("minutes")
        let stopAt = call.getInt("stopAt")
        let at = call.getString("at") ?? ""
        DispatchQueue.main.async {
            self.sleepUntil = minutes.map { Date().addingTimeInterval($0 * 60) }
            self.sleepStopAt = stopAt
            self.sleepAt = at
            call.resolve()
        }
    }

    @objc func clearSleep(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.clearSleepState()
            call.resolve()
        }
    }

    @objc func state(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var out: [String: Any] = ["index": self.index, "playing": self.playing, "id": self.readingId, "loaded": !self.sentences.isEmpty,
                                      "open": self.readerOpen, "count": self.sentences.count, "webReloads": self.webReloads,
                                      "voice": self.kokoroSid.flatMap { sid in KokoroVoices.all.first { $0.sid == sid }.map { "kokoro:" + $0.key } } ?? (self.voice?.identifier ?? "")]
            if let u = self.sleepUntil { out["sleepUntil"] = u.timeIntervalSince1970 * 1000 }
            if let s = self.sleepStopAt { out["sleepStopAt"] = s; out["sleepAt"] = self.sleepAt }
            // Last position saved natively, in case the app was closed while locked.
            if self.sentences.isEmpty, let saved = UserDefaults.standard.dictionary(forKey: Self.posKey) {
                out["id"] = saved["id"] as? String ?? ""
                out["index"] = saved["index"] as? Int ?? 0
                out["t"] = saved["t"] as? Double ?? 0
                out["open"] = saved["open"] as? Bool ?? false
                out["closed"] = saved["closed"] as? Bool ?? !(saved["open"] as? Bool ?? false)
            }
            if let w = self.lastWebReload { out["lastWebReload"] = w.timeIntervalSince1970 * 1000 }
            call.resolve(out)
        }
    }

    // MARK: - Playback

    private func startPlaying(at i: Int?, notify: Bool = true) {
        guard !sentences.isEmpty else { return }
        if let i = i, i != index || !paused {
            index = max(0, min(i, sentences.count - 1))
            paused = false
        }
        configureRemoteCommands()
        playing = true
        interrupted = false
        startToken += 1
        let t = startToken
        withActiveSession { [weak self] in
            guard let self = self, t == self.startToken, self.playing else { return }
            self.startBackend()
        }
        updateNowPlaying()
        if notify { emitState("playing") }
    }

    private func startBackend() {
        if useKokoro {
            if paused && kplayer.isPaused { kplayer.resume() } else { synth.stopSpeaking(at: .immediate); kplayer.start(at: index) }
            paused = false
        } else if paused, synth.isPaused {
            paused = false
            synth.continueSpeaking()
        } else {
            paused = false
            speakCurrent(leadIn: false)
        }
    }

    private func pausePlaying(reason: String, notify: Bool = true) {
        guard playing else { return }
        playing = false
        startToken += 1
        if useKokoro { if kplayer.active { kplayer.pause(); paused = true } else { paused = false } } else {
            paused = synth.pauseSpeaking(at: .word)
            if !paused { cancelSpeech() }
        }
        savePosition()
        updateNowPlaying()
        if notify { emitState(reason) }
    }

    /// Stop without a state event; the queue and position stay.
    private func halt() {
        playing = false
        startToken += 1
        paused = false
        interrupted = false
        cancelSpeech()
        savePosition()
        updateNowPlaying()
    }

    private func cancelSpeech() {
        current = nil
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
        kplayer.stop()
    }

    /// Device voices have no partner, so the second speaker is the same voice, lower.
    private static let altPitch: Float = 0.82

    private func speakCurrent(leadIn: Bool) {
        cancelSpeech()
        guard index < sentences.count else { return }
        let u = AVSpeechUtterance(string: sentences[index])
        u.rate = Self.avRate(rate)
        if let v = voice { u.voice = v }
        if alt.contains(index) { u.pitchMultiplier = Self.altPitch }
        // A slightly longer pause where a paragraph ends.
        if leadIn { u.preUtteranceDelay = paraEnds.contains(index - 1) ? 0.35 : 0.04 }
        current = u
        synth.speak(u)
    }

    /// Maps the UI's 0.75x to 3x onto AVSpeechUtterance's 0 to 1 scale (0.5 is normal speed).
    static func avRate(_ r: Float) -> Float {
        let d = AVSpeechUtteranceDefaultSpeechRate
        let v = r <= 1 ? d * r : d + (r - 1) / 2 * (AVSpeechUtteranceMaximumSpeechRate - d)
        return max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, v))
    }

    public func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard utterance === self.current else { return }
            self.sentenceStarted()
        }
    }

    /// Both backends: a sentence (at `index`) started playing.
    private func sentenceStarted() {
        if UIApplication.shared.applicationState != .background {
            notifyListeners("sentence", data: ["index": index])
        }
        savePosition()
        updateNowPlaying()
    }

    /// Both backends: sentence `j` finished. Handles the end and the sleep timer.
    /// Returns true when playback should go on to the next sentence.
    private func sentenceFinished(_ j: Int) -> Bool {
        guard playing else { return false }
        let next = j + 1
        var reason: String?
        if next >= sentences.count {
            index = sentences.count - 1
            reason = "ended"
        } else {
            let timeUp = sleepUntil.map { Date() >= $0 } ?? false
            let reached = sleepStopAt.map { next >= $0 } ?? false
            index = next
            if timeUp || reached { reason = "sleep" }
        }
        guard let r = reason else { return true }
        playing = false
        paused = false
        current = nil
        clearSleepState()
        savePosition()
        updateNowPlaying()
        DispatchQueue.main.async {
            // After the backend has finished its own callback.
            guard !self.playing else { return }
            self.kplayer.stop()
            self.kplayer.shutdown()
            self.deactivateSession()
        }
        emitState(r)
        return false
    }

    public func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard utterance === self.current, self.playing else { return }
            if self.sentenceFinished(self.index) { self.speakCurrent(leadIn: true) }
        }
    }

    private func emitState(_ reason: String) {
        notifyListeners("state", data: ["playing": playing, "reason": reason, "index": index])
    }

    private func clearSleepState() {
        sleepUntil = nil
        sleepStopAt = nil
    }

    private func savePosition(closed: Bool = false) {
        guard !readingId.isEmpty else { return }
        UserDefaults.standard.set(["id": readingId, "index": index, "t": Date().timeIntervalSince1970 * 1000,
                                   "open": readerOpen && !closed, "closed": closed], forKey: Self.posKey)
    }

    // MARK: - Audio session

    /// Activates the audio session on `sessionQueue` (it can block), then runs `then` on the main thread.
    private func withActiveSession(_ then: @escaping () -> Void) {
        if sessionActive { then(); return }
        sessionQueue.async {
            let s = AVAudioSession.sharedInstance()
            do {
                if s.category != .playback || s.mode != .spokenAudio { try s.setCategory(.playback, mode: .spokenAudio, options: []) }
                try s.setActive(true)
            } catch {
                CAPLog.print("CheepifySpeech: audio session error \(error)")
            }
            DispatchQueue.main.async {
                self.sessionActive = true
                then()
            }
        }
    }

    private func deactivateSession() {
        sessionActive = false
        sessionQueue.async {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// Low on memory and nothing is playing or exporting: let the Kokoro model go (it reloads on the
    /// next play). The web view is what iOS closes first under memory pressure.
    @objc private func onMemoryWarning() {
        DispatchQueue.main.async {
            CAPLog.print("CheepifySpeech: memory warning (playing: \(self.playing))")
            guard !self.playing, self.exportSynth == nil else { return }
            self.kokoro.queue.async { self.kokoro.unload() }
        }
    }

    @objc private func onWebReload() {
        DispatchQueue.main.async {
            self.webReloads += 1
            self.lastWebReload = Date()
        }
    }

    @objc private func onInterruption(_ n: Notification) {
        guard let info = n.userInfo, let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async {
            if type == .began {
                self.sessionActive = false
                if self.playing {
                    self.pausePlaying(reason: "interrupted")
                    self.interrupted = true
                }
            } else {
                let opts = AVAudioSession.InterruptionOptions(rawValue: info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
                if self.interrupted && opts.contains(.shouldResume) {
                    // The audio engine was stopped by the interruption; Kokoro restarts the sentence from cache.
                    if self.useKokoro { self.paused = false; self.startPlaying(at: self.index) } else { self.startPlaying(at: nil) }
                }
                self.interrupted = false
            }
        }
    }

    @objc private func onRouteChange(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
        // Headphones unplugged or AirPods taken out: pause, like a podcast app.
        DispatchQueue.main.async { self.pausePlaying(reason: "paused") }
    }

    // MARK: - Lock screen

    private func setupRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in
            guard let self = self, !self.sentences.isEmpty else { return .noActionableNowPlayingItem }
            self.startPlaying(at: nil); return .success
        }
        c.pauseCommand.addTarget { [weak self] _ in self?.pausePlaying(reason: "paused"); return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let self = self, !self.sentences.isEmpty else { return .noActionableNowPlayingItem }
            if self.playing { self.pausePlaying(reason: "paused") } else { self.startPlaying(at: nil) }
            return .success
        }
        c.nextTrackCommand.addTarget { [weak self] _ in self?.skip(1); return .success }
        c.previousTrackCommand.addTarget { [weak self] _ in self?.skip(-1); return .success }
        configureRemoteCommands()
    }

    /// Lock screen and AirPods: previous and next sentence, never ±seconds skips. Re-applied on every
    /// play, because anything else in the process that touches the command center can change it.
    private func configureRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        for cmd in [c.skipForwardCommand, c.skipBackwardCommand, c.seekForwardCommand, c.seekBackwardCommand,
                    c.changePlaybackPositionCommand, c.changePlaybackRateCommand] as [MPRemoteCommand] {
            cmd.removeTarget(nil)
            cmd.isEnabled = false
        }
        for cmd in [c.playCommand, c.pauseCommand, c.togglePlayPauseCommand, c.nextTrackCommand, c.previousTrackCommand] {
            cmd.isEnabled = true
        }
        UIApplication.shared.beginReceivingRemoteControlEvents()
    }

    @objc private func onForeground() {
        DispatchQueue.main.async { self.updateNowPlaying() }
    }

    private func skip(_ d: Int) {
        guard !sentences.isEmpty else { return }
        let i = max(0, min(index + d, sentences.count - 1))
        if playing {
            startPlaying(at: i)
        } else {
            index = i
            paused = false
            cancelSpeech()
            savePosition()
            updateNowPlaying()
            notifyListeners("sentence", data: ["index": index])
        }
    }

    private func updateNowPlaying() {
        let center = MPNowPlayingInfoCenter.default()
        guard !sentences.isEmpty else { center.nowPlayingInfo = nil; return }
        // Times are estimates from word counts at 175 words a minute times the speed.
        let wps = 175.0 * Double(rate) / 60.0
        let total = Double(wordsBefore.last ?? 0) / wps
        let elapsed = Double(wordsBefore[min(index, wordsBefore.count - 1)]) / wps
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: "Cheepify",
            MPMediaItemPropertyPlaybackDuration: total,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        if let img = UIImage(named: "AppIcon") ?? Self.appIcon() {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
        }
        center.nowPlayingInfo = info
        center.playbackState = playing ? .playing : .paused
    }

    private static func appIcon() -> UIImage? {
        guard let icons = Bundle.main.infoDictionary?["CFBundleIcons"] as? [String: Any],
              let primary = icons["CFBundlePrimaryIcon"] as? [String: Any],
              let files = primary["CFBundleIconFiles"] as? [String], let name = files.last else { return nil }
        return UIImage(named: name)
    }

    // MARK: - Export

    /// Renders sentences [start, end) to an M4A in Documents, then opens the share sheet.
    @objc func exportAudio(_ call: CAPPluginCall) {
        let start = call.getInt("start") ?? 0
        let voiceId = call.getString("voiceId") ?? ""
        let r = Float(call.getDouble("rate") ?? 1)
        let name = Self.safeName(call.getString("title") ?? title)
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let end = min(call.getInt("end") ?? self.sentences.count, self.sentences.count)
            guard start < end else { call.reject("Nothing to export."); return }
            let list = Array(self.sentences[start..<end])
            let ends = Set(self.paraEnds.filter { $0 >= start && $0 < end }.map { $0 - start })
            let second = Set(self.alt.filter { $0 >= start && $0 < end }.map { $0 - start })
            let reading = self.readingId
            self.exportCancelled = false
            self.exportExpired = false
            // Keeps running in the background and with the phone locked (iOS shows its progress).
            let keep = ExportKeepAlive()
            self.exportKeep = keep
            keep.onExpire = { [weak self] in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    self.exportExpired = true; self.exportCancelled = true
                    self.exportSynth?.stopSpeaking(at: .immediate); self.abortRender?()
                }
            }
            keep.start(title: "Saving audio", subtitle: name, total: list.count)
            self.notifyListeners("exportMode", data: ["background": keep.continued])
            Self.askToNotify()
            if !keep.continued {
                // Older iOS: only about 30 seconds in the background, so keep the screen awake and
                // say so if Cheepify is sent to the background mid-export.
                UIApplication.shared.isIdleTimerDisabled = true
                self.exportBackgroundObserver = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak plugin = self] _ in
                    plugin?.notifyListeners("exportBackground", data: [:])
                }
            }
            Task { @MainActor in
                var ok = false
                defer {
                    UIApplication.shared.isIdleTimerDisabled = false
                    self.exportSynth = nil
                    if let o = self.exportBackgroundObserver { NotificationCenter.default.removeObserver(o); self.exportBackgroundObserver = nil }
                    keep.finish(success: ok)
                    if self.exportKeep === keep { self.exportKeep = nil }
                }
                do {
                    let url = try await self.render(list, paraEnds: ends, second: second, voiceId: voiceId, rate: r, name: name, reading: reading, keep: keep)
                    ok = true
                    call.resolve(["path": url.path, "name": url.lastPathComponent])
                    if UIApplication.shared.applicationState == .active { self.share(url) } else {
                        Self.notify("Audio ready", "\(url.lastPathComponent) is in Files, On My iPhone, Cheepify.")
                        self.shareWhenActive(url)
                    }
                } catch {
                    let why = self.exportExpired ? "iOS stopped the export in the background. Open Cheepify and export again; what was rendered is reused." : error.localizedDescription
                    if !self.exportCancelled || self.exportExpired, UIApplication.shared.applicationState != .active { Self.notify("Audio export stopped", why) }
                    call.reject(self.exportCancelled && !self.exportExpired ? "cancelled" : why)
                }
            }
        }
    }

    /// The share sheet for a finished export, once Cheepify is back on screen.
    private func shareWhenActive(_ url: URL) {
        shareObserver = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            if let o = self.shareObserver { NotificationCenter.default.removeObserver(o); self.shareObserver = nil }
            self.share(url)
        }
    }

    private static func askToNotify() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    private static func notify(_ title: String, _ body: String) {
        let c = UNMutableNotificationContent()
        c.title = title; c.body = body; c.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "cheepify-export-\(UUID().uuidString)", content: c, trigger: nil))
    }

    @objc func cancelExport(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.exportCancelled = true
            self.exportSynth?.stopSpeaking(at: .immediate)
            self.abortRender?()
            call.resolve()
        }
    }

    /// Saves text (or base64 data) to Documents and opens the share sheet. Used for notes and backups.
    @objc func saveFile(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? "file.txt"
        let data: Data?
        if let b64 = call.getString("base64") { data = Data(base64Encoded: b64) } else { data = call.getString("text")?.data(using: .utf8) }
        guard let data = data else { call.reject("No data"); return }
        do {
            let url = try Self.documents().appendingPathComponent(name.replacingOccurrences(of: "/", with: "-"))
            try data.write(to: url, options: .atomic)
            call.resolve(["path": url.path])
            DispatchQueue.main.async { self.share(url) }
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @MainActor
    private func render(_ list: [String], paraEnds ends: Set<Int>, second: Set<Int>, voiceId: String, rate r: Float, name: String, reading: String, keep: ExportKeepAlive) async throws -> URL {
        let es = AVSpeechSynthesizer()
        exportSynth = es
        // Kokoro by default (same voice as playback); any device voice works too.
        let kokoroKey = voiceId.hasPrefix("kokoro:") ? String(voiceId.dropFirst(7)) : (voiceId.isEmpty && kokoroSid != nil ? "" : nil)
        let exportSid: Int? = kokoroKey.flatMap { $0.isEmpty ? kokoroSid : KokoroVoices.sid(for: $0) }
        if exportSid != nil && kokoro.status != .ready {
            throw NSError(domain: "Cheepify", code: 3, userInfo: [NSLocalizedDescriptionKey: "The Kokoro voice isn't available: \(kokoro.error)"])
        }
        let v = voiceId.isEmpty || exportSid != nil ? voice : AVSpeechSynthesisVoice(identifier: voiceId)
        let kFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: KokoroEngine.sampleRate, channels: 1, interleaved: false)!
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("cheepify-export-\(UUID().uuidString).caf")
        defer { try? FileManager.default.removeItem(at: tmp) }
        var file: AVAudioFile?
        var outFormat: AVAudioFormat?
        var converters: [String: AVAudioConverter] = [:]

        for (i, text) in list.enumerated() {
            if exportCancelled { throw CancellationError() }
            let buffers: [AVAudioPCMBuffer]
            if let main = exportSid {
                let sid = second.contains(i) ? KokoroVoices.partner(of: main) : main
                let samples = await kokoroSamples(text, sid: sid, speed: max(0.7, min(2.0, r)), reading: reading)
                guard let b = AVAudioPCMBuffer(pcmFormat: kFormat, frameCapacity: AVAudioFrameCount(max(1, samples.count))) else { continue }
                b.frameLength = AVAudioFrameCount(samples.count)
                if !samples.isEmpty { samples.withUnsafeBufferPointer { b.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) } }
                buffers = samples.isEmpty ? [] : [b]
            } else {
                let u = AVSpeechUtterance(string: text)
                u.rate = Self.avRate(r)
                if let v = v { u.voice = v }
                if second.contains(i) { u.pitchMultiplier = Self.altPitch }
                buffers = try await renderUtterance(u, with: es)
            }
            for b in buffers {
                if file == nil {
                    // Mono float at the voice's sample rate; the file stores 16-bit PCM.
                    let fmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: b.format.sampleRate, channels: 1, interleaved: false)!
                    outFormat = fmt
                    let settings: [String: Any] = [
                        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: fmt.sampleRate, AVNumberOfChannelsKey: 1,
                        AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
                    ]
                    file = try AVAudioFile(forWriting: tmp, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
                }
                try file!.write(from: try convert(b, to: outFormat!, cache: &converters))
            }
            if let f = file, let fmt = outFormat {
                let gap = AVAudioFrameCount(fmt.sampleRate * (ends.contains(i) ? 0.45 : 0.12))
                if let silence = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: gap) {
                    silence.frameLength = gap  // zero-filled
                    try f.write(from: silence)
                }
            }
            notifyListeners("exportProgress", data: ["done": i + 1, "total": list.count])
            keep.progress(i + 1)
            await Task.yield()
        }
        guard file != nil else { throw NSError(domain: "Cheepify", code: 1, userInfo: [NSLocalizedDescriptionKey: "The voice produced no audio."]) }
        file = nil  // close it before encoding

        let out = try Self.documents().appendingPathComponent(name + ".m4a")
        try await Task.detached(priority: .userInitiated) { try Self.encodeAAC(from: tmp, to: out) }.value
        return out
    }

    /// PCM to AAC in an .m4a with Apple's own encoder. Written beside the target, then moved, so a
    /// stopped export never leaves half a file under the reading's name.
    static func encodeAAC(from src: URL, to dst: URL) throws {
        let part = dst.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).m4a")
        defer { try? FileManager.default.removeItem(at: part) }
        do {
            let input = try AVAudioFile(forReading: src)
            let fmt = input.processingFormat
            let output = try AVAudioFile(forWriting: part, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: fmt.sampleRate, AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: fmt.sampleRate >= 22050 ? 48000 : 24000,
            ], commonFormat: fmt.commonFormat, interleaved: fmt.isInterleaved)
            guard let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: 32768) else { throw CocoaError(.fileWriteUnknown) }
            while input.framePosition < input.length {
                try input.read(into: buf)
                if buf.frameLength == 0 { break }
                try output.write(from: buf)
            }
        }  // closes the file, which writes its index
        try? FileManager.default.removeItem(at: dst)
        try FileManager.default.moveItem(at: part, to: dst)
    }

    /// One sentence with Kokoro: from the playback cache when it's there, otherwise generated
    /// (on the shared queue; playback is paused) and cached.
    private func kokoroSamples(_ text: String, sid: Int, speed: Float, reading: String) async -> [Float] {
        return await withCheckedContinuation { cont in
            AudioCache.shared.io.async {
                if let hit = AudioCache.shared.sentence(reading, text, sid: sid, speed: speed) { cont.resume(returning: hit); return }
                self.kokoro.queue.async {
                    var out: [Float] = []
                    for (k, p) in Pieces.of(text, fast: false).enumerated() {
                        let s = self.kokoro.generate(p, sid: sid, speed: speed)
                        if !s.isEmpty { AudioCache.shared.write(reading, AudioCache.key(p, sid: sid, speed: speed), s) }
                        if k > 0 { out += [Float](repeating: 0, count: Int(Pieces.gap * KokoroEngine.sampleRate)) }
                        out += s
                    }
                    cont.resume(returning: out)
                }
            }
        }
    }

    /// An honest estimate for an export, from this phone's measured Kokoro speed and what's cached.
    @objc func exportEstimate(_ call: CAPPluginCall) {
        let start = call.getInt("start") ?? 0
        let voiceId = call.getString("voiceId") ?? ""
        let r = Float(call.getDouble("rate") ?? 1)
        DispatchQueue.main.async {
            let end = min(call.getInt("end") ?? self.sentences.count, self.sentences.count)
            guard start < end else { call.resolve(["seconds": 0, "audioSeconds": 0, "cached": 0]); return }
            let list = Array(self.sentences[start..<end])
            let isKokoro = voiceId.hasPrefix("kokoro:") || (voiceId.isEmpty && self.kokoroSid != nil)
            let sid = voiceId.hasPrefix("kokoro:") ? (KokoroVoices.sid(for: String(voiceId.dropFirst(7))) ?? 3) : (self.kokoroSid ?? 3)
            let speed = max(0.7, min(2.0, r)), reading = self.readingId, alt = self.alt
            let rtf = self.kokoro.rtf > 0 ? self.kokoro.rtf : 1.2
            AudioCache.shared.io.async {
                var words = 0, uncachedWords = 0, cached = 0
                for (k, t) in list.enumerated() {
                    let w = t.split(separator: " ").count
                    words += w
                    let hit = isKokoro && KokoroPlayer.isCached(t, reading: reading, sid: alt.contains(start + k) ? KokoroVoices.partner(of: sid) : sid, speed: speed)
                    if hit { cached += 1 } else { uncachedWords += w }
                }
                // About 165 words a minute at 1x, plus the pauses between sentences.
                let audio = { (w: Int) in Double(w) / (165 * Double(isKokoro ? speed : r) / 60) + Double(list.count) * 0.15 }
                let secs = isKokoro ? audio(uncachedWords) * rtf + Double(list.count) * 0.02 : audio(words) * 0.3
                call.resolve(["seconds": secs, "audioSeconds": audio(words), "cached": Double(cached) / Double(list.count), "rtf": isKokoro ? rtf : 0])
            }
        }
    }

    @MainActor
    private func renderUtterance(_ u: AVSpeechUtterance, with es: AVSpeechSynthesizer) async throws -> [AVAudioPCMBuffer] {
        defer { abortRender = nil }
        return try await withCheckedThrowingContinuation { (cont: CheckedContinuation<[AVAudioPCMBuffer], Error>) in
            let lock = NSLock()
            var bufs: [AVAudioPCMBuffer] = []
            var finished = false
            // Resumes the continuation exactly once, from the callback or from a cancel.
            let finish: (Result<[AVAudioPCMBuffer], Error>) -> Void = { r in
                lock.lock(); defer { lock.unlock() }
                guard !finished else { return }
                finished = true
                cont.resume(with: r)
            }
            abortRender = { finish(.failure(CancellationError())) }
            es.write(u) { buffer in
                guard let pcm = buffer as? AVAudioPCMBuffer, pcm.frameLength > 0 else {
                    lock.lock(); let out = bufs; lock.unlock()
                    finish(.success(out))
                    return
                }
                // The synthesizer reuses buffers, so copy each one.
                if let copy = AVAudioPCMBuffer(pcmFormat: pcm.format, frameCapacity: pcm.frameLength) {
                    copy.frameLength = pcm.frameLength
                    let n = Int(pcm.frameLength) * Int(pcm.format.streamDescription.pointee.mBytesPerFrame)
                    let src = pcm.audioBufferList.pointee.mBuffers, dst = copy.mutableAudioBufferList.pointee.mBuffers
                    if let s = src.mData, let d = dst.mData { memcpy(d, s, n) }
                    lock.lock(); bufs.append(copy); lock.unlock()
                }
            }
        }
    }

    private func convert(_ b: AVAudioPCMBuffer, to fmt: AVAudioFormat, cache: inout [String: AVAudioConverter]) throws -> AVAudioPCMBuffer {
        if b.format == fmt { return b }
        let key = "\(b.format)"
        let conv: AVAudioConverter
        if let c = cache[key] { conv = c } else {
            guard let c = AVAudioConverter(from: b.format, to: fmt) else { throw NSError(domain: "Cheepify", code: 2, userInfo: [NSLocalizedDescriptionKey: "Unsupported audio format from the voice."]) }
            cache[key] = c; conv = c
        }
        let cap = AVAudioFrameCount(Double(b.frameLength) * fmt.sampleRate / b.format.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: cap) else { return b }
        var fed = false
        var err: NSError?
        conv.convert(to: out, error: &err) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true
            status.pointee = .haveData
            return b
        }
        if let e = err { throw e }
        return out
    }

    private func share(_ url: URL) {
        guard let vc = bridge?.viewController else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = vc.view
            pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 80, width: 1, height: 1)
        }
        var top = vc
        while let p = top.presentedViewController { top = p }
        top.present(sheet, animated: true)
    }

    private static func documents() throws -> URL {
        try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    }

    private static func safeName(_ s: String) -> String {
        let cleaned = s.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || " -_".unicodeScalars.contains($0) }
        let t = String(String.UnicodeScalarView(cleaned)).trimmingCharacters(in: .whitespaces)
        return t.isEmpty ? "reading" : String(t.prefix(80))
    }
}


/// Lets an audio export keep running with Cheepify in the background or the phone locked. On iOS 26
/// and later it's a continued-processing task: the user started it, iOS shows its progress on the
/// Lock Screen, and it runs to the end unless iOS needs the resources back. Earlier iOS only allows
/// about 30 seconds in the background.
final class ExportKeepAlive {
    var onExpire: (() -> Void)?
    /// A continued-processing task was accepted, so the export can leave the screen.
    private(set) var continued = false
    private var bgTask = UIBackgroundTaskIdentifier.invalid
    private var task: AnyObject?
    private var total: Int64 = 1
    private var done: Int64 = 0

    func start(title: String, subtitle: String, total: Int) {
        self.total = Int64(max(1, total))
        bgTask = UIApplication.shared.beginBackgroundTask(withName: "cheepify-export") { [weak self] in self?.endShortTask() }
        guard #available(iOS 26.0, *) else { return }
        let id = "\(Bundle.main.bundleIdentifier ?? "com.ekrash.cheepify").export.\(UUID().uuidString)"
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: .main) { [weak self] t in
            guard let self = self, let t = t as? BGContinuedProcessingTask else { t.setTaskCompleted(success: false); return }
            self.task = t
            t.progress.totalUnitCount = self.total
            t.progress.completedUnitCount = self.done
            t.expirationHandler = { [weak self] in self?.onExpire?() }
        }
        guard registered else { CAPLogShim.log("Background export: couldn't register the task"); return }
        let req = BGContinuedProcessingTaskRequest(identifier: id, title: title, subtitle: subtitle)
        req.strategy = .fail
        do {
            try BGTaskScheduler.shared.submit(req)
            continued = true
        } catch {
            CAPLogShim.log("Background export not available: \(error.localizedDescription)")
        }
    }

    func progress(_ n: Int) {
        done = Int64(n)
        if #available(iOS 26.0, *), let t = task as? BGContinuedProcessingTask { t.progress.completedUnitCount = done }
    }

    func finish(success: Bool) {
        if #available(iOS 26.0, *), let t = task as? BGContinuedProcessingTask { t.setTaskCompleted(success: success) }
        task = nil
        endShortTask()
    }

    private func endShortTask() {
        if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid }
    }
}
