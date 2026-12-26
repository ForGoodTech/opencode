#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
version=$(<"$dir/../../app-server-protocol-export/.opencode-release")
exec docker build --build-arg "BASE_IMAGE=${BASE_IMAGE:-surestinfo-opencode:${version#v}}" \
  -t "${1:-surestinfo-opencode-$(basename "$dir"):${version#v}}" "$dir"
