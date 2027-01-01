#!/usr/bin/env bash
set -euo pipefail

device=${OPENCODE_CAMERA_DEVICE:-rpicam}
case ${1:-} in
  '') capture=true ;;
  --no-capture) capture=false ;;
  *) echo 'Usage: surestinfo-camera-smoke-test [--no-capture]' >&2; exit 2 ;;
esac

if [[ $device == rpicam ]]; then
  command -v rpicam-vid
  rpicam-vid --list-cameras
elif [[ $device =~ ^/dev/video[0-9]+$ && -c $device ]]; then
  v4l2-ctl --device "$device" --info
else
  echo 'No supported camera device is available.' >&2
  exit 2
fi
if [[ $capture == true ]]; then
  if [[ $device == rpicam ]]; then
    timeout 15s bash -o pipefail -c '
      tmp=$(mktemp)
      trap '\''rm -f -- "$tmp"'\'' EXIT
      rpicam-vid -t 1000 -n --codec h264 --inline -o "$tmp"
      ffmpeg -nostdin -v error -xerror -abort_on empty_output -f h264 -i "$tmp" -frames:v 1 -f null -
    '
  else
    timeout 15s ffmpeg -nostdin -v error -xerror -abort_on empty_output -f v4l2 -i "$device" -frames:v 1 -f null -
  fi
fi
echo 'Camera diagnostic passed.'
