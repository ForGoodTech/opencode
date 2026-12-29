#!/usr/bin/env bash
set -euo pipefail
mkdir -p /opt/kokoro
cd /opt/kokoro
fetch() {
  local name=$1 digest=$2
  if echo "$digest  $name" | sha256sum -c --status 2>/dev/null; then return; fi
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 -o "$name.part" \
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$name"
  echo "$digest  $name.part" | sha256sum -c -
  mv "$name.part" "$name"
}
fetch kokoro-v1.0.int8.onnx 6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb
fetch voices-v1.0.bin bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d
