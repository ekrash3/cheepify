import Foundation

/// The mix engineer's chain, tuned for hours of listening on phones, laptops, headphones and cars:
/// each voice's own tone corrected first, then warmth, harshness and "s" sounds held down only when
/// they appear, light compression in stages, bass harmonics so small speakers suggest the low end
/// they can't play, a small quiet room, and an even level. Foundation only, so it runs on Linux.
/// Sources and settings: docs/learnings.md, "Voice quality".
enum VoicePolish {
    /// Level of the speech itself (pauses not counted), and the highest peak.
    static let targetDb: Float = -17
    static let ceiling: Float = 0.89
    /// The room rings on this long after a sentence, so its end is never a hard cut.
    static let tail = 0.22

    /// EQ per voice in dB at 200, 500, 1000, 2000, 3200 and 5600 Hz, then a shelf from 8 kHz up:
    /// 60% of the way from the voice's average spectrum to that of average human speech.
    private static let voice: [Int: [Float]] = [
        0: [-1.5, 0.5, -0.2, 0.6, 0.3, -1.9, 0],
        1: [-1.5, 1.0, 0.5, 3, 3, 3, 0],
        2: [-1.5, 0.1, 0.3, 3.0, 2.5, -0.4, -4.1],
        3: [-1.5, 1.0, -0.9, 0.4, 0.6, -0.4, -3.6],
        4: [0.2, 0.2, -1.1, -0.8, -0.8, 0.1, 0],
        5: [-1.5, 0.4, 1.5, 2.3, 2.8, 1.3, -1.9],
        6: [-1.5, 1.4, -0.7, -1.9, -4, -4, -4.3],
        7: [-1.4, 1.4, -1.3, 3.0, 2.8, 2.5, 0],
        8: [0.9, 0.2, -1.2, -0.8, -1.0, 1.1, 0],
        9: [-1.2, -0.3, 0.6, -0.1, -1.1, -1.4, -2.1],
        10: [-1.5, 1.2, -0.5, 0.7, 3, 3, 0],
        11: [0.1, 0.2, 0.2, -0.9, 0.3, 0.0, 0],
        12: [-1.5, 0.7, -0.4, 2.1, 2.8, -1.6, -0.6],
        13: [-1.5, 0.4, -0.7, -1.9, -2.3, -1.5, 0],
        14: [0.1, 0.7, -0.3, -0.9, 0.0, 1.0, 0],
        15: [-1.3, 1.0, -0.9, -1.8, -0.3, -1.9, -0.2],
        16: [0.8, 0.0, 0.0, 1.4, -1.8, -3.6, 0],
        17: [-0.4, -0.5, 0.3, 2.5, 3, 3, 0],
        18: [-0.8, 0.3, -0.2, 0.9, 1.2, -0.5, -2.2],
        19: [0.6, 0.2, -0.2, -0.2, -0.4, 2.4, 0],
        20: [0.5, -0.4, 0.6, 0.2, 0.9, 1.7, 0],
        21: [-1.2, -1.6, 0.1, -2.5, -3.3, -2.4, -5.3],
        22: [-1.5, 0.7, -0.9, -0.6, -1.5, -0.4, -6],
        23: [-1.1, 1.0, -0.2, 1.8, 1.6, 1.2, 0],
        24: [-0.0, 0.1, 0.7, 0.8, 1.2, 0.6, 0],
        25: [-1.3, 0.8, -1.3, -0.4, -1.6, -4, -6],
        26: [-1.5, 0.6, -0.0, -1.0, -2.4, -3.4, -0.5],
        27: [-1.2, -0.2, 0.5, -1.3, -0.1, 1.4, 0],
        45: [-1.5, 0.6, -0.4, 1.4, 1.4, -0.4, -3.8],
        47: [0.5, 0.3, -0.1, 0.5, -1.1, -1.8, 0],
    ]

    static func apply(_ input: [Float], voice sid: Int = 3, tail wantsTail: Bool = false, sampleRate sr: Float = 24000) -> [Float] {
        guard input.count > 240, let g0 = gain(input, to: -24, floor: 0.01) else { return input }
        var x = input.map { $0 * g0 }
        let eq = voice[sid] ?? [0, 0, 0, 0, 0, 0, -2]

        // Fix: rumble out, then this voice's own tone.
        Biquad.highPass(75, q: 0.7, sr).run(&x)
        for (f, d) in zip([200, 500, 1000, 2000, 3200, 5600] as [Float], eq) where abs(d) >= 0.3 { Biquad.peak(f, db: d, q: 1.0, sr).run(&x) }
        Biquad.highShelf(7500, db: eq[6] - 1.5, sr).run(&x)
        // Control: the ear's most tiring band, then "s" sounds, each only while it sticks out.
        tame(&x, from: 2400, to: 5000, over: 1, amount: 0.5, most: 4, sr)
        tame(&x, from: 5000, to: nil, over: -2, amount: 0.6, most: 8, sr)
        // Level: light and slow first, then the 11 ms / 110 ms setting NPR teaches for speech.
        compress(&x, threshold: -30, ratio: 1.6, knee: 10, attack: 0.030, release: 0.350, sr)
        compress(&x, threshold: -26, ratio: 1.8, knee: 8, attack: 0.011, release: 0.110, sr)
        // Character: warmth, enough presence to carry words over a road or a small speaker, and a
        // dense copy tucked underneath for body.
        Biquad.lowShelf(210, db: 3.5, sr).run(&x)
        Biquad.peak(2600, db: 2, q: 0.8, sr).run(&x)
        var dense = x
        compress(&dense, threshold: -38, ratio: 6, knee: 6, attack: 0.003, release: 0.080, sr)
        for i in x.indices { x[i] += 0.35 * dense[i] }
        bassHarmonics(&x, sr)
        if wantsTail { x += [Float](repeating: 0, count: Int(Float(tail) * sr)) }
        room(&x, sr)

        if let g = gain(x, to: targetDb, floor: 0.02) { for i in x.indices { x[i] *= g } }
        limit(&x, sr)
        let f = min(x.count / 2, Int(sr * 0.006)), out = min(x.count / 2, Int(sr * (wantsTail ? 0.08 : 0.006)))
        for k in 0..<f { x[k] *= Float(k) / Float(f) }
        for k in 0..<out { x[x.count - 1 - k] *= Float(k) / Float(out) }
        return x
    }

    /// Small speakers can't move air below about 200 Hz, but the ear hears a missing low note when
    /// its harmonics are there. Makes those from the voice's fundamental, and only those.
    private static func bassHarmonics(_ x: inout [Float], _ sr: Float) {
        var b = x
        Biquad.lowPass(230, q: 0.7, sr).run(&b); Biquad.lowPass(230, q: 0.7, sr).run(&b)
        for i in b.indices { let v = b[i] * 5; b[i] = (tanhf(v + 0.6) - 0.537) / 5 }
        Biquad.highPass(220, q: 0.7, sr).run(&b); Biquad.lowPass(750, q: 0.7, sr).run(&b)
        for i in x.indices { x[i] += 1.5 * b[i] }
    }

    /// A small treated room: 12 ms before it answers, no lows to muddy, no highs to hiss, about
    /// 25 dB under the voice and gone in a third of a second. Felt more than heard.
    private static func room(_ x: inout [Float], _ sr: Float) {
        let n = x.count, pre = Int(0.012 * sr)
        var send = [Float](repeating: 0, count: n)
        if n > pre { for i in pre..<n { send[i] = x[i - pre] } }
        Biquad.highPass(260, q: 0.7, sr).run(&send); Biquad.lowPass(4200, q: 0.7, sr).run(&send)
        var wet = [Float](repeating: 0, count: n)
        // First reflections off the desk and walls.
        for (ms, g) in [(3.1, 0.5), (7.3, -0.38), (11.9, 0.3), (17.7, -0.22)] as [(Float, Float)] {
            let d = Int(ms / 1000 * sr); if n > d { for i in d..<n { wet[i] += g * send[i - d] } }
        }
        // The rest of the room: damped combs in parallel, smeared by two all-passes.
        var late = [Float](repeating: 0, count: n)
        for ms in [23.3, 27.1, 31.7, 35.9, 40.3, 43.7] as [Float] {
            let d = Int(ms / 1000 * sr), fb = powf(10, -3 * ms / 1000 / 0.34)
            var buf = [Float](repeating: 0, count: d), p = 0, lp: Float = 0
            for i in 0..<n { let y = buf[p]; lp = 0.62 * y + 0.38 * lp; buf[p] = send[i] + fb * lp; late[i] += y / 6; p = p + 1 == d ? 0 : p + 1 }
        }
        for ms in [5.0, 1.7] as [Float] {
            let d = Int(ms / 1000 * sr); var buf = [Float](repeating: 0, count: d), p = 0
            for i in 0..<n { let y = buf[p], v = late[i] + 0.6 * y; buf[p] = v; late[i] = y - 0.6 * v; p = p + 1 == d ? 0 : p + 1 }
        }
        for i in 0..<n { x[i] += roomLevel * (0.6 * wet[i] + late[i]) }
    }
    static var roomLevel: Float = 0.13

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

    /// Turns down one band, and only while it is strong for the voice around it.
    private static func tame(_ x: inout [Float], from lo: Float, to hi: Float?, over limit: Float, amount: Float, most: Float, _ sr: Float) {
        var low = x
        Biquad.lowPass(lo, q: 0.7, sr).run(&low)
        var band = [Float](repeating: 0, count: x.count)
        for i in x.indices { band[i] = x[i] - low[i] }
        if let hi = hi { Biquad.lowPass(hi, q: 0.7, sr).run(&band) }
        let att = expf(-1 / (0.0015 * sr)), rel = expf(-1 / (0.050 * sr)), slow = expf(-1 / (0.150 * sr))
        var eh: Float = 0, ea: Float = 0.05
        for i in x.indices {
            let a = abs(band[i])
            eh = a > eh ? att * eh + (1 - att) * a : rel * eh + (1 - rel) * a
            ea = slow * ea + (1 - slow) * abs(x[i])
            let over = db(eh) - db(max(ea, 0.01)) - limit
            if over > 0 { x[i] -= band[i] * (1 - lin(-min(over * amount, most))) }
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
