#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
version=$(<"$dir/../../app-server-protocol-export/.opencode-release")
context=${CODEX_DOCKER_CONTEXT:-"$dir/../../../../codex"}
recipe="$context/ext/docker/pi-web/Dockerfile"
[[ -f $recipe ]] || { echo 'Set CODEX_DOCKER_CONTEXT to the Codex checkout containing ext/docker/pi-web/Dockerfile.' >&2; exit 1; }
exec docker build --build-arg "BASE_IMAGE=${BASE_IMAGE:-surestinfo-opencode:${version#v}}" \
  --label com.surestinfo.opencode.runtime-profile=pi-web \
  -f "$recipe" -t "${1:-surestinfo-opencode-pi-web:${version#v}}" "$context"
