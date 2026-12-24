import Foundation

/// Text to Kokoro phonemes for US English, with no GPL code: a word list first, then rules for word
/// endings, acronyms and compounds, then a small neural model for names and anything else.
/// No word is ever dropped: the last resort spells it out.
final class EnglishG2P {
    private var lexicon: [String: String] = [:]
    private var names: [String: String] = [:]
    private var made: [String: String] = [:]
    private let bart: BARTG2P?

    static let letters: [Character: String] = [
        "a": "ˈA", "b": "bˈi", "c": "sˈi", "d": "dˈi", "e": "ˈi", "f": "ˈɛf", "g": "ʤˈi", "h": "ˈAʧ", "i": "ˈI",
        "j": "ʤˈA", "k": "kˈA", "l": "ˈɛl", "m": "ˈɛm", "n": "ˈɛn", "o": "ˈO", "p": "pˈi", "q": "kjˈu", "r": "ˈɑɹ",
        "s": "ˈɛs", "t": "tˈi", "u": "jˈu", "v": "vˈi", "w": "dˈʌbᵊlju", "x": "ˈɛks", "y": "wˈI", "z": "zˈi",
    ]
    /// Capitals that are also everyday words: spelled out only in text that isn't all capitals.
    private static let spelled: Set<String> = ["US", "IT", "ID", "HR", "PR", "AI", "UK", "EU", "TV", "VP", "ER", "AM", "PM", "OR", "IP", "PE", "VC", "QA", "RA", "TA"]
    private static let greek: [Character: String] = [
        "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ε": "epsilon", "θ": "theta", "λ": "lambda", "μ": "mu", "µ": "micro",
        "π": "pi", "ρ": "rho", "σ": "sigma", "τ": "tau", "φ": "phi", "χ": "chi", "ψ": "psi", "ω": "omega", "Δ": "delta", "Σ": "sigma", "Ω": "omega",
    ]
    private static let symbols: [Character: String] = [
        "&": "and", "%": "percent", "+": "plus", "=": "equals", "@": "at", "#": "number", "$": "dollars", "€": "euros", "£": "pounds",
        "°": "degrees", "×": "times", "÷": "divided by", "§": "section", "½": "one half", "¼": "one quarter", "¾": "three quarters", "²": "squared", "³": "cubed", "©": "copyright", "~": "about", "<": "less than", ">": "greater than",
    ]
    private static let vowels = Set("AIOQWYaeiouæɑɐɒɔəɚɛɜɨɪʊʌᵊᵻ")
    /// Everyday small words, said the way they are in running speech.
    private static let weak: [String: String] = [
        "an": "ən", "nestlé": "nˈɛslA", "résumé": "ɹˈɛzəmˌA", "resumé": "ɹˈɛzəmˌA", "i": "ˌI", "of": "ʌv", "vs": "vˈɜɹsəs", "etc": "ˌɛtsˈɛɾəɹə",
    ]

    /// `names`: words the main list lacks (from the CMU dictionary, see scripts/build-names-lexicon.py).
    init?(lexicon url: URL, names: URL? = nil, bart: BARTG2P?) {
        guard let data = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        self.bart = bart
        lexicon.reserveCapacity(270_000)
        Self.read(data, into: &lexicon)
        if let u = names, let extra = try? String(contentsOf: u, encoding: .utf8) { Self.read(extra, into: &self.names) }
        guard lexicon.count > 1000 else { return nil }
    }

    private static func read(_ data: String, into d: inout [String: String]) {
        for line in data.split(separator: "\n", omittingEmptySubsequences: true) {
            guard let sp = line.firstIndex(of: " ") else { continue }
            var ph = String(line[line.index(after: sp)...])
            ph.removeAll { $0 == " " }
            d[String(line[..<sp])] = ph
        }
    }

    /// Phonemes with punctuation, ready for the voice.
    func phonemes(_ text: String) -> String {
        let shouting = !text.unicodeScalars.contains { CharacterSet.lowercaseLetters.contains($0) }
        var out = ""
        // Built from the end, since "the", "a" and "to" depend on the sound that follows.
        var parts: [String] = []
        var next: Character?
        for t in Self.tokens(text).reversed() {
            switch t {
            case .mark(let m):
                parts.append(m)
                if m != " " { next = nil }
            case .word(let w):
                let p = say(w, before: next, shouting: shouting)
                guard !p.isEmpty else { continue }
                parts.append(p)
                next = p.first { $0 != "ˈ" && $0 != "ˌ" }
            }
        }
        for p in parts.reversed() {
            if p == " " && (out.isEmpty || out.last == " ") { continue }
            out += p
        }
        return out.trimmingCharacters(in: .whitespaces)
    }

    enum Token: Equatable { case word(String), mark(String) }

    static func tokens(_ text: String) -> [Token] {
        var out: [Token] = []
        var cur = ""
        let c = Array(text.precomposedStringWithCanonicalMapping.map { $0 == "’" || $0 == "‘" || $0 == "ʼ" ? "'" : $0 })
        func flush() {
            var w = cur; cur = ""
            while w.first == "'" { w.removeFirst() }
            while w.last == "'" { w.removeLast() }
            if !w.isEmpty { out.append(.word(w)) }
        }
        func space() { flush(); if out.last != .mark(" ") && !out.isEmpty { out.append(.mark(" ")) } }
        for (i, ch) in c.enumerated() {
            let prev = i > 0 ? c[i - 1] : " ", nxt = i + 1 < c.count ? c[i + 1] : " "
            if ch.isLetter || ch == "'" {
                if let g = greek[ch] { space(); out.append(.word(g)); out.append(.mark(" ")); continue }
                if prev.isNumber && !cur.isEmpty && cur.first!.isNumber && !isOrdinalTail(c, i) { space() }
                cur.append(ch)
            } else if ch.isNumber && ch.isASCII {
                if !cur.isEmpty && !cur.first!.isNumber { space() }
                cur.append(ch)
            } else if (ch == "." || ch == ",") && prev.isNumber && nxt.isNumber && nxt.isASCII && !cur.isEmpty {
                cur.append(ch)
            } else if ch == "." && prev.isLetter && nxt.isLetter && cur.filter({ $0.isLetter }).count <= 1 {
                space()          // initials and "e.g": letter by letter
            } else if ch == "-" || ch == "/" || ch == "_" || ch == "‐" || ch == "‑" || ch.isWhitespace {
                space()
            } else if let s = symbols[ch] {
                space(); for w in s.split(separator: " ") { out.append(.word(String(w))); out.append(.mark(" ")) }
            } else {
                flush()
                switch ch {
                case ".", ",", "!", "?", ";", ":", "…", "—", "(", ")", "“", "”": 
                    if ch == "—" || ch == "(" { space() }
                    out.append(.mark(String(ch)))
                    if ch == "—" { out.append(.mark(" ")) }
                case "–": space(); out.append(.mark("— "))
                case "\"": out.append(.mark("\""))
                case "[", "{": space(); out.append(.mark("("))
                case "]", "}": out.append(.mark(")"))
                default: break
                }
            }
        }
        flush()
        return out
    }

    private static func isOrdinalTail(_ c: [Character], _ i: Int) -> Bool {
        guard i + 1 < c.count else { return false }
        let t = String([c[i], c[i + 1]]).lowercased()
        return ["st", "nd", "rd", "th"].contains(t) && (i + 2 >= c.count || !c[i + 2].isLetter)
    }

    private func say(_ word: String, before next: Character?, shouting: Bool) -> String {
        let lower = word.lowercased()
        let vowelNext = next.map { Self.vowels.contains($0) } ?? false
        switch lower {
        case "the": return vowelNext ? "ði" : "ðə"
        case "a": return word == "A" && next == nil ? "ˈA" : "ɐ"
        case "to": return next == nil ? "tu" : vowelNext ? "tʊ" : "tə"
        default: break
        }
        if let w = Self.weak[lower], word != "OF" || shouting { return w }
        if word.first!.isNumber { return Numbers.words(word).split(separator: " ").map { single(String($0)) }.joined(separator: " ") }
        if !shouting, word.count >= 2, word == word.uppercased(), word.allSatisfy({ $0.isLetter && $0.isASCII }) {
            // "MBA", "IBM", "US": letters. "NASA", "OPEC" are in the list as words.
            if Self.spelled.contains(word) || word.count <= 3 || (word.count <= 5 && lexicon[lower] == nil) {
                if !(word.count > 3 && lexicon[lower] != nil) && !(word.count == 3 && lexicon[lower] != nil && !Self.isInitialism(lower)) { return spell(lower) }
            }
        }
        // "MBAs", "CEO's": letters plus an ending.
        if !shouting, let r = word.range(of: "^[A-Z]{2,5}(?='?s$)", options: .regularExpression), lexicon[lower] == nil {
            let base = spell(word[r].lowercased())
            return base + Self.plural(base)
        }
        return single(lower)
    }

    /// Three capitals that are also a word ("CAN", "ALL", "NEW") are read as the word when they have a
    /// plain vowel pattern; "CEO", "USA", "ATM" and the like are letters.
    private static func isInitialism(_ w: String) -> Bool {
        let known: Set<String> = ["ceo", "cfo", "coo", "cto", "cmo", "cio", "usa", "atm", "roi", "irr", "npv", "ipo", "mba", "phd", "fda", "sec", "irs", "hbr", "hbs", "mit", "ibm", "bmw", "kpi", "gdp", "gnp", "epa", "eps", "cpa", "bcg", "abc", "nbc", "cbs", "cnn", "bbc", "wto", "imf", "uae", "dna", "rna", "hiv", "ups", "dhl", "atp", "url", "api", "sql", "pdf", "faq", "aka", "diy", "llc", "gmo", "ngo", "nyu", "sat", "act", "gre", "lsa"]
        return known.contains(w)
    }

    private func spell(_ w: String) -> String {
        var p = w.compactMap { Self.letters[$0] }
        // Main stress on the last letter, as people say it: "em-bee-AY".
        for i in 0..<max(0, p.count - 1) { p[i] = p[i].replacingOccurrences(of: "ˈ", with: "ˌ") }
        return p.joined()
    }

    /// One lowercase word.
    func single(_ word: String) -> String {
        if let p = lexicon[word] { return p }
        if let p = made[word] { return p }
        let p = build(word)
        if made.count > 5000 { made.removeAll() }
        made[word] = p
        return p
    }

    private func build(_ raw: String) -> String {
        let w = raw.folding(options: [.diacriticInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US"))
            .replacingOccurrences(of: "ß", with: "ss").replacingOccurrences(of: "æ", with: "ae").replacingOccurrences(of: "ø", with: "o")
            .replacingOccurrences(of: "œ", with: "oe").replacingOccurrences(of: "ł", with: "l").lowercased()
        if w != raw, let p = lexicon[w] { return p }
        if let p = inflected(w) ?? names[w] ?? ending(w) { return p }
        if let p = compound(w) { return p }
        let plain = w.filter { ("a"..."z").contains($0) }
        guard !plain.isEmpty else { return "" }
        // No vowel at all: "bcg", "xml".
        if !plain.contains(where: { "aeiouy".contains($0) }) { return spell(plain) }
        if plain.count == 1 { return spell(plain) }
        // The model takes words up to 62 letters; longer runs go in halves.
        if plain.count > 40 {
            let m = plain.index(plain.startIndex, offsetBy: plain.count / 2)
            return single(String(plain[..<m])) + single(String(plain[m...]))
        }
        if let p = bart?.predict(plain), p.contains(where: { Self.vowels.contains($0) }) { return p }
        return spell(plain)
    }

    private static func plural(_ base: String) -> String {
        guard let l = base.last else { return "z" }
        if "szʃʒʧʤ".contains(l) { return "ᵻz" }
        return "ptkfθ".contains(l) ? "s" : "z"
    }
    private static func past(_ base: String) -> String {
        guard let l = base.last else { return "d" }
        if l == "t" { return "" }
        if l == "d" { return "ᵻd" }
        return "pkfθsʃʧ".contains(l) ? "t" : "d"
    }

    /// A known word plus -s, -ed or -ing, or a possessive.
    private func inflected(_ w: String) -> String? {
        func known(_ s: String) -> String? { s.count >= 2 ? lexicon[s] : nil }
        func drop(_ n: Int) -> String { String(w.dropLast(n)) }
        if w.hasSuffix("'s") { let b = single(drop(2)); return b + Self.plural(b) }
        if w.hasSuffix("s'") { return single(drop(1)) }
        if let i = w.firstIndex(of: "'") {
            // o'reilly, l'oreal, 'em
            let a = String(w[..<i]), b = String(w[w.index(after: i)...])
            if !a.isEmpty && !b.isEmpty { return single(a + b) }
        }
        guard w.count >= 4 else { return nil }
        if w.hasSuffix("s") && !w.hasSuffix("ss") {
            if let b = known(drop(1)), w.count >= 5 || !w.hasSuffix("us") { return b + Self.plural(b) }
            if w.hasSuffix("es"), let b = known(drop(2)) { return b + Self.plural(b) }
            if w.hasSuffix("ies"), let b = known(drop(3) + "y") { return b + "z" }
        }
        if w.hasSuffix("ed") {
            let b = known(drop(2)) ?? known(drop(1)) ?? (w.hasSuffix("ied") ? known(drop(3) + "y") : nil) ?? doubled(w, 2)
            if let b = b { return b.last == "t" ? b.dropLast() + "ɾᵻd" : b + Self.past(b) }
        }
        if w.hasSuffix("ing"), let b = known(drop(3)) ?? known(drop(3) + "e") ?? doubled(w, 3) {
            return b.last == "t" && b.dropLast().last.map { Self.vowels.contains($0) || $0 == "ɹ" } == true ? b.dropLast() + "ɾɪŋ" : b + "ɪŋ"
        }
        return nil
    }

    /// A known word plus another common ending or beginning.
    private func ending(_ w: String) -> String? {
        func known(_ s: String) -> String? { s.count >= 2 ? lexicon[s] ?? names[s] : nil }
        func drop(_ n: Int) -> String { String(w.dropLast(n)) }
        for (suf, ph) in [("ly", "li"), ("ness", "nəs"), ("less", "ləs"), ("ment", "mənt"), ("ship", "ʃˌɪp"), ("like", "lˌIk"), ("wise", "wˌIz"), ("er", "əɹ"), ("ers", "əɹz"), ("ism", "ˌɪzəm"), ("ist", "ɪst"), ("ists", "ɪsts")] {
            guard w.hasSuffix(suf), w.count - suf.count >= 4 else { continue }
            if let b = known(drop(suf.count)) ?? (suf.hasPrefix("er") ? known(drop(suf.count) + "e") : nil) { return b + ph }
        }
        for (pre, ph) in [("non", "nˌɑn"), ("anti", "ˌænti"), ("inter", "ˌɪntəɹ"), ("over", "ˌOvəɹ"), ("under", "ˌʌndəɹ"), ("micro", "mˌIkɹO"), ("macro", "mˌækɹO"), ("multi", "mˌʌlti"), ("super", "sˌupəɹ"), ("hyper", "hˌIpəɹ"), ("neo", "nˌiO"), ("post", "pˌOst"), ("pre", "pɹˌi"), ("sub", "sˌʌb"), ("semi", "sˌɛmi"), ("cyber", "sˌIbəɹ"), ("bio", "bˌIO"), ("geo", "ʤˌiO"), ("socio", "sˌOsiO"), ("re", "ɹˌi"), ("un", "ˌʌn"), ("de", "dˌi"), ("co", "kˌO")] {
            guard w.hasPrefix(pre), w.count - pre.count >= 4 else { continue }
            let rest = String(w.dropFirst(pre.count))
            if let b = known(rest) ?? inflected(rest) ?? ending(rest) { return ph + b }
        }
        return nil
    }

    private func doubled(_ w: String, _ n: Int) -> String? {
        let b = w.dropLast(n)
        guard b.count >= 4, let l = b.last, b.dropLast().last == l else { return nil }
        return lexicon[String(b.dropLast())]
    }

    /// Two known words run together: "coursepack", "Facebook".
    private func compound(_ w: String) -> String? {
        guard w.count >= 7, w.allSatisfy({ ("a"..."z").contains($0) }) else { return nil }
        var best: (Int, String)?
        for i in 3...(w.count - 3) {
            let k = w.index(w.startIndex, offsetBy: i)
            let a = String(w[..<k]), b = String(w[k...])
            guard min(a.count, b.count) >= 3, max(a.count, b.count) >= 4, let pa = lexicon[a], let pb = lexicon[b] ?? (b.hasSuffix("s") ? inflected(b) : nil) else { continue }
            guard pa.contains("ˈ"), pb.contains("ˈ") else { continue }
            let score = min(a.count, b.count)
            if score >= 4 || w.count <= 8, best == nil || score > best!.0 { best = (score, pa + pb.replacingOccurrences(of: "ˈ", with: "ˌ")) }
        }
        return best?.1
    }
}

/// Digits that reach the voice (most are written out before) in words.
enum Numbers {
    private static let ones = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
    private static let tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
    private static let ordinals = ["one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"]

    static func words(_ s: String) -> String {
        var t = s.lowercased().replacingOccurrences(of: ",", with: "")
        while t.hasSuffix(".") { t.removeLast() }
        if let r = t.range(of: "(st|nd|rd|th)$", options: .regularExpression) {
            var w = int(String(t[..<r.lowerBound])).split(separator: " ").map(String.init)
            guard let l = w.popLast() else { return t }
            w.append(ordinals[l] ?? (l.hasSuffix("y") ? l.dropLast() + "ieth" : l + "th"))
            return w.joined(separator: " ")
        }
        let p = t.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        if p.count == 2 { return int(p[0].isEmpty ? "0" : p[0]) + " point " + digits(p[1]) }
        if p.count > 2 { return p.map(int).joined(separator: " point ") }
        let year = !s.contains(",") && t.count == 4
        if year, let n = Int(t), n >= 1100, n < 2100, !(2000...2009).contains(n) {
            let a = n / 100, b = n % 100
            return int(String(a)) + " " + (b == 0 ? "hundred" : b < 10 ? "oh " + ones[b] : int(String(b)))
        }
        return int(t)
    }
    private static func digits(_ s: String) -> String { s.compactMap { $0.wholeNumberValue }.map { ones[$0] }.joined(separator: " ") }
    static func int(_ s: String) -> String {
        guard !s.isEmpty else { return "" }
        guard s.count <= 15, !(s.count > 1 && s.hasPrefix("0")), let n = Int(s) else { return digits(s) }
        return spell(n)
    }
    private static func spell(_ n: Int) -> String {
        if n < 20 { return ones[n] }
        if n < 100 { return tens[n / 10] + (n % 10 > 0 ? " " + ones[n % 10] : "") }
        for (v, name) in [(1_000_000_000_000, "trillion"), (1_000_000_000, "billion"), (1_000_000, "million"), (1000, "thousand"), (100, "hundred")] where n >= v {
            return spell(n / v) + " " + name + (n % v > 0 ? " " + spell(n % v) : "")
        }
        return ones[0]
    }
}
