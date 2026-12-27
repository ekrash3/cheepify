import Foundation

/// The broadcast chain: what a good radio studio does to a voice after the microphone. Warmth in the
/// lows, less boxiness, clear presence, smoothed "s" sounds, gentle compression in two stages, then an
/// even level with a limiter that never clips. Each piece of speech goes through on its own, so
/// nothing carries over between pieces. Foundation only, so it can be checked on Linux.
enum VoicePolish {
    /// Level of the speech itself (pauses not counted), and the highest peak.
    static let targetDb: Float = -17
    static let ceiling: Float = 0.89

    static func apply(_ input: [Float], sampleRate sr: Float = 24000) -> [Float] {
        guard input.count > 240 else { return input }
        guard let g0 = gain(input, to: -22, floor: 0.01) else { return input }
        var x = input.map { $0 * g0 }

        // Tone
        let tone = [
            Biquad.highPass(65, q: 0.7, sr), Biquad.lowShelf(190, db: 3.5, sr), Biquad.peak(420, db: -1.8, q: 0.9, sr),
            Biquad.peak(3200, db: 1.0, q: 1.0, sr), Biquad.highShelf(9000, db: -1.0, sr),
        ]
        for b in tone { b.run(&x) }

        deEss(&x, sr)
        // Slow and gentle for an even read, then quicker for the close, dense radio sound.
        compress(&x, threshold: -27, ratio: 2, knee: 10, attack: 0.020, release: 0.250, sr)
        compress(&x, threshold: -20, ratio: 3, knee: 8, attack: 0.005, release: 0.090, sr)
        // A trace of saturation: thickens quiet harmonics without audible distortion.
        for i in x.indices { let d = x[i] * 1.6; x[i] = 0.8 * x[i] + 0.2 * tanhf(d) / 1.6 }

        if let g = gain(x, to: targetDb, floor: 0.02) { for i in x.indices { x[i] *= g } }
        limit(&x, sr)
        let f = min(x.count / 2, Int(sr * 0.006))
        for k in 0..<f { let g = Float(k) / Float(f); x[k] *= g; x[x.count - 1 - k] *= g }
        return x
    }

    private static func db(_ v: Float) -> Float { 20 * log10f(max(v, 1e-6)) }
    private static func lin(_ d: Float) -> Float { powf(10, d / 20) }

    /// Gain that brings the speech (10 ms frames above the floor) to a level.
    private static func gain(_ x: [Float], to target: Float, floor: Float) -> Float? {
        var sum: Float = 0, n: Float = 0
        for s in stride(from: 0, to: x.count - 240, by: 240) {
            var e: Float = 0
            for i in s..<(s + 240) { e += x[i] * x[i] }
            if e / 240 > floor * floor { sum += e; n += 240 }
        }
        return n > 0 ? min(lin(target) / (sum / n).squareRoot(), 12) : nil
    }

    /// Turns down only the band above 5 kHz, and only while it is strong for the voice around it.
    private static func deEss(_ x: inout [Float], _ sr: Float) {
        var low = x
        Biquad.lowPass(5000, q: 0.7, sr).run(&low)
        let att = expf(-1 / (0.001 * sr)), rel = expf(-1 / (0.040 * sr)), slow = expf(-1 / (0.120 * sr))
        var eh: Float = 0, ea: Float = 0.05
        for i in x.indices {
            let h = x[i] - low[i], a = abs(h)
            eh = a > eh ? att * eh + (1 - att) * a : rel * eh + (1 - rel) * a
            ea = slow * ea + (1 - slow) * abs(x[i])
            let over = db(eh) - db(max(ea, 0.01)) + 1
            let g = over > 0 ? lin(-min(over * 0.6, 7)) : 1
            x[i] = low[i] + h * g
        }
    }

    private static func compress(_ x: inout [Float], threshold t: Float, ratio: Float, knee: Float, attack: Float, release: Float, _ sr: Float) {
        let a = expf(-1 / (attack * sr)), r = expf(-1 / (release * sr)), det = expf(-1 / (0.008 * sr))
        var p: Float = 0, cut: Float = 0
        // Start from the level of the first moments, so a piece doesn't open with a loud syllable.
        for v in x.prefix(Int(sr * 0.05)) { p = max(p, v * v * 0.5) }
        for i in x.indices {
            p = det * p + (1 - det) * x[i] * x[i]
            let over = 10 * log10f(max(p, 1e-10)) - t
            var want: Float = 0
            if over > knee / 2 { want = over * (1 - 1 / ratio) } else if over > -knee / 2 { let k = over + knee / 2; want = (1 - 1 / ratio) * k * k / (2 * knee) }
            cut = want > cut ? a * cut + (1 - a) * want : r * cut + (1 - r) * want
            x[i] *= lin(-cut)
        }
    }

    /// Looks 4 ms ahead and eases down before a peak, instead of flattening it.
    private static func limit(_ x: inout [Float], _ sr: Float) {
        let n = x.count, look = Int(sr * 0.004), rel = expf(-1 / (0.060 * sr))
        var need = [Float](repeating: 1, count: n)
        for i in 0..<n { let a = abs(x[i]); if a > ceiling { need[i] = ceiling / a } }
        // Lowest gain needed in the next 4 ms, reached in a straight line.
        var g = need
        for i in stride(from: n - 2, through: 0, by: -1) { g[i] = min(g[i], g[i + 1] + 1 / Float(look)) }
        var cur: Float = 1
        for i in 0..<n { cur = g[i] < cur ? g[i] : min(g[i], rel * cur + (1 - rel)); x[i] *= cur }
    }

    struct Biquad {
        var b0: Float, b1: Float, b2: Float, a1: Float, a2: Float
        private init(_ b0: Float, _ b1: Float, _ b2: Float, _ a0: Float, _ a1: Float, _ a2: Float) {
            self.b0 = b0 / a0; self.b1 = b1 / a0; self.b2 = b2 / a0; self.a1 = a1 / a0; self.a2 = a2 / a0
        }
        func run(_ x: inout [Float]) {
            var z1: Float = 0, z2: Float = 0
            for i in x.indices { let v = x[i], y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; x[i] = y }
        }
        private static func wa(_ f: Float, _ q: Float, _ sr: Float) -> (Float, Float) { let w = 2 * Float.pi * f / sr; return (cosf(w), sinf(w) / (2 * q)) }
        static func highPass(_ f: Float, q: Float, _ sr: Float) -> Biquad { let (c, a) = wa(f, q, sr); return Biquad((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a) }
        static func lowPass(_ f: Float, q: Float, _ sr: Float) -> Biquad { let (c, a) = wa(f, q, sr); return Biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a) }
        static func peak(_ f: Float, db: Float, q: Float, _ sr: Float) -> Biquad { let (c, a) = wa(f, q, sr), A = powf(10, db / 40); return Biquad(1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A) }
        static func lowShelf(_ f: Float, db: Float, _ sr: Float) -> Biquad {
            let (c, a) = wa(f, 0.707, sr), A = powf(10, db / 40), s = 2 * A.squareRoot() * a
            return Biquad(A * ((A + 1) - (A - 1) * c + s), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - s), (A + 1) + (A - 1) * c + s, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - s)
        }
        static func highShelf(_ f: Float, db: Float, _ sr: Float) -> Biquad {
            let (c, a) = wa(f, 0.707, sr), A = powf(10, db / 40), s = 2 * A.squareRoot() * a
            return Biquad(A * ((A + 1) + (A - 1) * c + s), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - s), (A + 1) - (A - 1) * c + s, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - s)
        }
    }
}
