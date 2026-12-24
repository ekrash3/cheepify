// Phonemes for each line of standard input: g2p <lexicon> <g2p-model dir>
import Foundation
BARTG2P.resourceDir = URL(fileURLWithPath: CommandLine.arguments[2])
let t0 = Date()
guard let g = EnglishG2P(lexicon: URL(fileURLWithPath: CommandLine.arguments[1]), names: BARTG2P.resource("names.txt"), bart: BARTG2P.fromBundle()) else { fatalError("no lexicon") }
FileHandle.standardError.write("loaded in \(Date().timeIntervalSince(t0))s\n".data(using: .utf8)!)
while let l = readLine() { print(g.phonemes(l)) }
