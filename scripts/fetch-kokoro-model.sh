#!/usr/bin/env bash
# Downloads the Kokoro voice model that the iPhone app bundles, into ios/App/App/kokoro/.
# Model: kokoro-int8-multi-lang-v1_0 from sherpa-onnx's tts-models release (Apache-2.0).
# Only the English parts are kept: the model, voices, tokens, the US lexicon and the
# English espeak-ng dictionary (used for words the lexicon doesn't know). About 149 MB.
set -euo pipefail

NAME=kokoro-int8-multi-lang-v1_0
URL=https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/$NAME.tar.bz2
SHA256=72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653
cd "$(dirname "$0")/.."
DEST=ios/App/App/kokoro

if [ -f "$DEST/model.int8.onnx" ] && [ -f "$DEST/voices.bin" ]; then
  echo "Kokoro model already in $DEST"
  exit 0
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
echo "Downloading $NAME (about 130 MB)…"
curl -fSL --retry 3 -o "$TMP/model.tar.bz2" "$URL"
echo "$SHA256  $TMP/model.tar.bz2" | shasum -a 256 -c - >/dev/null || { echo "Checksum mismatch for $URL" >&2; exit 1; }
tar -xjf "$TMP/model.tar.bz2" -C "$TMP"
SRC="$TMP/$NAME"

rm -rf "$DEST"
mkdir -p "$DEST"
cp "$SRC/model.int8.onnx" "$SRC/voices.bin" "$SRC/tokens.txt" "$SRC/lexicon-us-en.txt" "$SRC/LICENSE" "$DEST/"
cp -R "$SRC/espeak-ng-data" "$DEST/"
find "$DEST/espeak-ng-data" -maxdepth 1 -name '*_dict' ! -name en_dict -delete
echo "Kokoro model ready in $DEST ($(du -sh "$DEST" | cut -f1))"
