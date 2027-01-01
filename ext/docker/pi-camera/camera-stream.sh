#!/usr/bin/env bash
set -euo pipefail
umask 077

device=${1:?Camera device required}
destination=${2:?RTP destination required}
frame=${3-}
width=${CAMERA_WIDTH:-960}
height=${CAMERA_HEIGHT:-540}
fps=${CAMERA_FPS:-15}
case ${frame,,} in off|none|disabled) frame= ;; esac

encoder=(ffmpeg -nostdin -hide_banner -loglevel error -y)
outputs=(
  -map 0:v:0 -an -vf "fps=$fps,scale=$width:$height:force_original_aspect_ratio=decrease,pad=$width:$height:(ow-iw)/2:(oh-ih)/2"
  -c:v "${FFMPEG_VCODEC:-libx264}" -threads 2 -pix_fmt yuv420p
)
if [[ ${FFMPEG_VCODEC:-libx264} == libx264 ]]; then
  outputs+=(-profile:v baseline -preset "${FFMPEG_PRESET:-ultrafast}" -tune "${FFMPEG_TUNE:-zerolatency}"
    -x264-params repeat-headers=1:scenecut=0)
fi
outputs+=(-g "${FFMPEG_GOP:-$fps}" -bf 0 -flush_packets 1 -f rtp "$destination")
if [[ -n $frame ]]; then
  mkdir -p -- "$(dirname -- "$frame")"
  outputs+=(-map 0:v:0 -vf "fps=${CAMERA_LATEST_FRAME_FPS:-1}" -c:v mjpeg -threads 1
    -q:v "${CAMERA_LATEST_FRAME_QUALITY:-2}" -update 1 -atomic_writing 1 -f image2 "$frame")
fi
if [[ $device == rpicam ]]; then
  read -r -a flags <<< "${CAMERA_ARGS:-}"
  rpicam-vid --nopreview --timeout 0 --width "$width" --height "$height" --framerate "$fps" \
    "${flags[@]}" --codec h264 --inline -o - | "${encoder[@]}" -f h264 -i - "${outputs[@]}"
elif [[ $device =~ ^/dev/video[0-9]+$ ]]; then
  exec "${encoder[@]}" -f v4l2 -framerate "$fps" -i "$device" "${outputs[@]}"
else
  printf 'Unsupported camera input.\n' >&2
  exit 2
fi
