// Runs the app's broadcast chain on raw float32 mono 24 kHz audio: polish in.f32 out.f32
import Foundation
let d = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let x = d.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
let t0 = Date(), y = VoicePolish.apply(x)
precondition(y.count == x.count && y.allSatisfy { $0.isFinite && abs($0) <= 0.9 }, "length, finite, under the ceiling")
try! y.withUnsafeBytes { Data($0) }.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
FileHandle.standardError.write(String(format: "%.1f s of audio in %.0f ms\n", Double(x.count) / 24000, Date().timeIntervalSince(t0) * 1000).data(using: .utf8)!)
