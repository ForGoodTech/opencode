#!/usr/bin/env bash
set -euo pipefail
version=$1
dest=$2
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64) arch=arm64 ;;
  *) exit 1 ;;
esac
asset=opencode-linux-$arch.tar.gz
sum=$(awk -v file="$asset" '$2==file {print $1}' "$(dirname "$0")/opencode.sha256")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl --fail --silent --show-error --location --retry 3 --proto '=https' \
  "https://github.com/anomalyco/opencode/releases/download/v$version/$asset" -o "$tmp/$asset"
echo "$sum  $tmp/$asset" | sha256sum --check
tar -xzf "$tmp/$asset" -C "$tmp" opencode
install -m 0755 "$tmp/opencode" "$dest/opencode"
[[ $("$dest/opencode" --version) == "opencode v$version" ]]
