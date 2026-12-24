import Foundation
import UIKit
import Vision
import Capacitor

/// Text recognition for scans and photos, on the phone (Apple's Vision framework). The web code
/// draws a page and gets its lines back with their boxes; its layout code then finds the columns,
/// headings and sidebars, the same as for a scan that already has text.
extension CheepifySpeech {
    private static let ocrQueue = DispatchQueue(label: "cheepify.ocr", qos: .userInitiated)

    /// { image: base64 JPEG or PNG } -> { lines: [{ s, x, y, w, h }] }, in fractions of the page from its top left.
    @objc func recognizeText(_ call: CAPPluginCall) {
        guard let b64 = call.getString("image"), let data = Data(base64Encoded: b64), let img = UIImage(data: data)?.cgImage else {
            call.reject("That page couldn't be read as a picture."); return
        }
        Self.ocrQueue.async {
            autoreleasepool {
                let req = VNRecognizeTextRequest()
                req.recognitionLevel = .accurate
                req.usesLanguageCorrection = true
                do {
                    try VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
                    let lines: [[String: Any]] = (req.results ?? []).compactMap { o in
                        guard let t = o.topCandidates(1).first, t.confidence > 0.2 else { return nil }
                        let b = o.boundingBox
                        return ["s": t.string, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height]
                    }
                    call.resolve(["lines": lines])
                } catch { call.reject(error.localizedDescription) }
            }
        }
    }
}
