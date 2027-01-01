#!/usr/bin/env bash
set -euo pipefail

# Create container-local nodes for the exact camera device numbers authorized
# by the host. The worker runs as the selected, unprivileged project UID.
read -ra devices <<< "${OPENCODE_CAMERA_NODES:?No camera device nodes were provided}"
for spec in "${devices[@]}"; do
  IFS=, read -r path major minor extra <<< "$spec"
  [[ $path =~ ^/dev/(video[0-9]+|media[0-9]+|v4l-subdev[0-9]+|dma_heap/[a-zA-Z0-9_,.-]+|dri/renderD[0-9]+|snd/[a-zA-Z0-9_]+|vchiq|vcio|vcsm-cma)$ ]] &&
    [[ $major =~ ^[0-9]+$ && $minor =~ ^[0-9]+$ && -z $extra ]] || exit 2
  mkdir -p -- "$(dirname -- "$path")"
  mknod -m 0666 -- "$path" c "$major" "$minor"
done
exec sleep infinity
