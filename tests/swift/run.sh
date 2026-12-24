#!/bin/sh
# Compiles the pronunciation code and checks it. Works on a Mac or on Linux with Swift; needs the
# Kokoro word list (npm run fetch:kokoro, or LEXICON=/path/to/lexicon-us-en.txt).
set -e
cd "$(dirname "$0")/../.."
LEX=${LEXICON:-ios/App/App/kokoro/lexicon-us-en.txt}
OUT=$(mktemp -d)
swiftc -O -o "$OUT/g2p" ios/App/App/G2P/*.swift tests/swift/*.swift
cut -f1 tests/swift/cases.tsv | "$OUT/g2p" "$LEX" ios/App/App/g2p-model > "$OUT/got"
cut -f2 tests/swift/cases.tsv > "$OUT/want"
diff "$OUT/want" "$OUT/got" && echo "all pronunciation checks passed"
