// From https://github.com/Jud/swift-bart-g2p (Apache-2.0, see g2p-model). Changed: loads from `resourceDir`.
import Foundation

/// Errors thrown by the BART G2P model loader.
enum BARTG2PError: Error, LocalizedError {
    /// Safetensors file is malformed or unreadable.
    case invalidSafetensors(String)
    /// A required tensor is missing from the safetensors file.
    case missingTensor(String)

    var errorDescription: String? {
        switch self {
        case .invalidSafetensors(let reason):
            "Invalid safetensors file: \(reason)"
        case .missingTensor(let name):
            "Missing tensor: \(name)"
        }
    }
}
