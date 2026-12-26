#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
version=$(<"$dir/../../app-server-protocol-export/.opencode-release")
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
exec docker build --build-arg "OPENCODE_VERSION=${version#v}" \
  -t "${1:-surestinfo-opencode:${version#v}}" "$dir"
