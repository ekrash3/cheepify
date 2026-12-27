#!/usr/bin/env bash
# Downloads the Kokoro voice model that the iPhone app bundles, into ios/App/App/kokoro/.
# Model: kokoro-multi-lang-v1_0 from sherpa-onnx's tts-models release (Apache-2.0), with its weights
# stored at half precision (half-model.mjs): half the size, the same sound. The int8 version is
# smaller still, but muffled and hissy.
# Only the English parts are kept: the model, voices, tokens and the US word list. The archive's
# espeak-ng data is GPL and is left out; words not in the list are handled by ios/App/App/G2P.
set -euo pipefail

NAME=kokoro-multi-lang-v1_0
URL=https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/$NAME.tar.bz2
SHA256=554078e536e7f426be00f3bda601307dbc26b3baa3607af962abe61fe167c25c
cd "$(dirname "$0")/.."
DEST=ios/App/App/kokoro

if [ -f "$DEST/model.half.onnx" ] && [ -f "$DEST/voices.bin" ]; then
  echo "Kokoro model already in $DEST"
  exit 0
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
echo "Downloading $NAME (about 350 MB)…"
curl -fSL --retry 3 -o "$TMP/model.tar.bz2" "$URL"
echo "$SHA256  $TMP/model.tar.bz2" | shasum -a 256 -c - >/dev/null || { echo "Checksum mismatch for $URL" >&2; exit 1; }
tar -xjf "$TMP/model.tar.bz2" -C "$TMP"
SRC="$TMP/$NAME"

rm -rf "$DEST"
mkdir -p "$DEST"
node scripts/half-model.mjs "$SRC/model.onnx" "$DEST/model.half.onnx"
cp "$SRC/voices.bin" "$SRC/tokens.txt" "$SRC/lexicon-us-en.txt" "$SRC/LICENSE" "$DEST/"
node scripts/blend-voices.mjs "$DEST/voices.bin"
echo "Kokoro model ready in $DEST ($(du -sh "$DEST" | cut -f1))"
