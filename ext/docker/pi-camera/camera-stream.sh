#!/usr/bin/env bash
set -euo pipefail
umask 077

device=${1:?Camera device required}
destination=${2:?RTP destination required}
frame=${3:?Latest frame path required}
mkdir -p -- "$(dirname -- "$frame")"
encoder=(ffmpeg -nostdin -hide_banner -loglevel error -y)
outputs=(
  -map 0:v:0 -an -vf 'fps=15,scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2'
  -c:v libx264 -threads 2 -pix_fmt yuv420p -profile:v baseline -preset ultrafast -tune zerolatency
  -g 15 -bf 0 -x264-params repeat-headers=1:scenecut=0 -flush_packets 1 -f rtp "$destination"
  -map 0:v:0 -vf fps=1 -c:v mjpeg -threads 1 -q:v 2 -update 1 -atomic_writing 1 -f image2 "$frame"
)
if [[ $device == rpicam ]]; then
  rpicam-vid --nopreview --timeout 0 --codec h264 --width 960 --height 540 --framerate 15 --inline -o - |
    "${encoder[@]}" -f h264 -i - "${outputs[@]}"
elif [[ $device =~ ^/dev/video[0-9]+$ ]]; then
  exec "${encoder[@]}" -f v4l2 -framerate 15 -i "$device" "${outputs[@]}"
else
  printf 'Unsupported camera input.\n' >&2
  exit 2
fi
