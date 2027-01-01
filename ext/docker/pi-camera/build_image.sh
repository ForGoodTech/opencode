#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
version=$(<"$dir/../../app-server-protocol-export/.opencode-release")
args=(--build-arg "BASE_IMAGE=${BASE_IMAGE:-surestinfo-opencode:${version#v}}")
if [[ -n ${NCNN_VERSION:-} || -n ${NCNN_SOURCE_SHA256:-} ]]; then
  [[ -n ${NCNN_VERSION:-} && -n ${NCNN_SOURCE_SHA256:-} ]] || {
    echo 'Set NCNN_VERSION and NCNN_SOURCE_SHA256 together.' >&2; exit 1;
  }
  args+=(--build-arg "NCNN_VERSION=$NCNN_VERSION" --build-arg "NCNN_SOURCE_SHA256=$NCNN_SOURCE_SHA256")
fi
if [[ -n ${NCNN_VULKAN:-} ]]; then args+=(--build-arg "NCNN_VULKAN=$NCNN_VULKAN"); fi
exec docker build "${args[@]}" \
  -t "${1:-surestinfo-opencode-$(basename "$dir"):${version#v}}" "$dir"
