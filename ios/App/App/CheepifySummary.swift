import Foundation
import UIKit
import Capacitor
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Writes summaries with Apple's on-device model (iOS 26 and later, on phones with Apple
/// Intelligence). The web code (summary.js) splits the reading, builds the prompts and puts the
/// answers together; this answers one prompt at a time. Nothing leaves the phone.
extension CheepifySpeech {
    /// { available, fixable, reason }: `fixable` when a setting or a download is what's missing.
    @objc func summaryStatus(_ call: CAPPluginCall) {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available:
                call.resolve(["available": true, "fixable": false, "reason": ""])
            case .unavailable(let why):
                switch why {
                case .appleIntelligenceNotEnabled:
                    call.resolve(["available": false, "fixable": true, "reason": "Turn on Apple Intelligence in the iPhone's Settings to make summaries."])
                case .modelNotReady:
                    call.resolve(["available": false, "fixable": true, "reason": "This iPhone is still downloading Apple's model. Try again later, on Wi-Fi."])
                default:
                    call.resolve(["available": false, "fixable": false, "reason": "This iPhone doesn't support Apple Intelligence."])
                }
            }
            return
        }
        #endif
        call.resolve(["available": false, "fixable": false, "reason": "Summaries need iOS 26 and Apple Intelligence."])
    }

    /// { instructions, prompt, words } -> { text }. Rejects with code CONTEXT (too long for the
    /// model), REFUSED, BUSY (try again), LANGUAGE or FAILED.
    @objc func summarize(_ call: CAPPluginCall) {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            let instructions = call.getString("instructions") ?? ""
            let prompt = call.getString("prompt") ?? ""
            let words = call.getInt("words") ?? 300
            Task { @MainActor in
                UIApplication.shared.isIdleTimerDisabled = true
                do {
                    // Readings cover hard subjects (war, illness, crime). This mode is for rewriting
                    // text the person already has; the model can still decline, which summary.js detects.
                    let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
                    let session = LanguageModelSession(model: model, instructions: instructions)
                    // Room for the length asked for and more; the cap only stops a runaway answer.
                    let options = GenerationOptions(temperature: 0.4, maximumResponseTokens: min(1100, words * 3 + 60))
                    let answer = try await session.respond(to: prompt, options: options)
                    call.resolve(["text": answer.content])
                } catch {
                    let (code, message) = Self.summaryError(error)
                    call.reject(message, code, error)
                }
            }
            return
        }
        #endif
        call.reject("Summaries need iOS 26 and Apple Intelligence.", "FAILED")
    }

    /// The summary finished or was cancelled: the screen may sleep again.
    @objc func summaryEnd(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = false
            call.resolve()
        }
    }

    /// iOS 26 and 27 throw different error types for the same problems, so this goes by the case's name.
    static func summaryError(_ error: Error) -> (code: String, message: String) {
        let name = String(describing: error).lowercased()
        if name.hasPrefix("guardrail") || name.hasPrefix("refusal") { return ("REFUSED", "The phone's model declined this part.") }
        if name.contains("contextwindow") || name.contains("contextsize") { return ("CONTEXT", "That part is too long for the phone's model.") }
        if name.contains("unsupportedlanguage") { return ("LANGUAGE", "Apple's model doesn't support this reading's language.") }
        if name.contains("ratelimited") || name.contains("concurrentrequests") || error is CancellationError { return ("BUSY", "The phone's model is busy. Try again in a minute.") }
        return ("FAILED", error.localizedDescription)
    }
}
