ARG BASE_IMAGE=surestinfo-opencode:1.2.27
FROM $BASE_IMAGE
LABEL com.surestinfo.opencode.runtime-profile="pi-camera"
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg gnupg python3-opencv v4l-utils \
    && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    arch=$(dpkg --print-architecture); \
    if [ "$arch" = arm64 ]; then \
      curl -fsSL https://archive.raspberrypi.com/debian/raspberrypi.gpg.key \
        | gpg --dearmor -o /usr/share/keyrings/raspberrypi-camera.gpg; \
      printf '%s\n' 'deb [arch=arm64 signed-by=/usr/share/keyrings/raspberrypi-camera.gpg] https://archive.raspberrypi.com/debian bookworm main' \
        > /etc/apt/sources.list.d/raspberrypi-camera.list; \
      apt-get update; \
      apt-get install -y --no-install-recommends rpicam-apps-core rpicam-apps-encoder; \
      rm -rf /var/lib/apt/lists/*; \
    fi
COPY --chmod=0755 camera-stream.sh /usr/local/bin/surestinfo-camera-stream
COPY --chmod=0755 camera-devices.sh /opt/surestinfo/camera-devices.sh
USER node
