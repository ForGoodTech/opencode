ARG BASE_IMAGE=surestinfo-opencode:1.2.27
ARG NCNN_VERSION="20260526"
ARG NCNN_SOURCE_SHA256="754659d6fe65545cf2ef4483ffb84526fea631f8764c44b150f1601d0fb4004b"
ARG NCNN_VULKAN="OFF"

FROM node:24-bookworm AS ncnn-builder

ARG NCNN_VERSION
ARG NCNN_SOURCE_SHA256
ARG NCNN_VULKAN

RUN set -eux; \
    case "${NCNN_VULKAN}" in \
      ON|OFF) ;; \
      *) echo "Unsupported NCNN_VULKAN=${NCNN_VULKAN}; expected ON or OFF" >&2; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      build-essential \
      ca-certificates \
      cmake \
      curl \
      libprotobuf-dev \
      ninja-build \
      protobuf-compiler \
      python3-dev \
      python3-numpy \
      python3-pip \
      python3-setuptools \
      python3-wheel \
      unzip; \
    if [ "${NCNN_VULKAN}" = "ON" ]; then \
      apt-get install -y --no-install-recommends glslang-tools libvulkan-dev; \
    fi; \
    rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    mkdir -p /tmp/ncnn-source /tmp/ncnn-wheel /opt/ncnn /opt/ncnn-python; \
    curl --fail --location --show-error --silent --retry 3 \
      "https://github.com/Tencent/ncnn/releases/download/${NCNN_VERSION}/ncnn-${NCNN_VERSION}-full-source.zip" \
      --output /tmp/ncnn.zip; \
    printf '%s  %s\n' "${NCNN_SOURCE_SHA256}" /tmp/ncnn.zip | sha256sum --check --strict -; \
    unzip -q /tmp/ncnn.zip -d /tmp/ncnn-source; \
    cmake -S /tmp/ncnn-source -B /tmp/ncnn-build -G Ninja \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_INSTALL_PREFIX=/opt/ncnn \
      -DNCNN_BUILD_BENCHMARK=OFF \
      -DNCNN_BUILD_EXAMPLES=OFF \
      -DNCNN_BUILD_TESTS=OFF \
      -DNCNN_BUILD_TOOLS=ON \
      -DNCNN_DISABLE_EXCEPTION=OFF \
      -DNCNN_DISABLE_RTTI=OFF \
      -DNCNN_PYTHON=ON \
      -DNCNN_SHARED_LIB=ON \
      -DNCNN_VERSION="${NCNN_VERSION}" \
      -DNCNN_VULKAN="${NCNN_VULKAN}" \
      -DPYTHON_EXECUTABLE=/usr/bin/python3 \
      -DPython_EXECUTABLE=/usr/bin/python3 \
      -DPython3_EXECUTABLE=/usr/bin/python3; \
    cmake --build /tmp/ncnn-build --parallel "$(nproc)"; \
    cmake --install /tmp/ncnn-build; \
    python3 -m pip wheel \
      --no-build-isolation \
      --no-deps \
      --wheel-dir /tmp/ncnn-wheel \
      /tmp/ncnn-source/python; \
    python3 -m pip install \
      --no-deps \
      --no-index \
      --target /opt/ncnn-python \
      /tmp/ncnn-wheel/ncnn-*.whl

FROM ${BASE_IMAGE}
ARG NCNN_VERSION
ARG NCNN_VULKAN
ENV NCNN_VERSION="${NCNN_VERSION}" NCNN_VULKAN="${NCNN_VULKAN}"
LABEL com.surestinfo.opencode.runtime-profile="pi-camera"
USER root
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends gnupg libgomp1 libprotobuf32 python3-numpy python3-opencv v4l-utils; \
    if [ "${NCNN_VULKAN}" = "ON" ]; then \
      apt-get install -y --no-install-recommends libvulkan1 mesa-vulkan-drivers; \
    fi; \
    rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    arch=$(dpkg --print-architecture); \
    if [ "$arch" = arm64 ]; then \
      curl -fsSL https://archive.raspberrypi.com/debian/raspberrypi.gpg.key \
        | gpg --dearmor -o /usr/share/keyrings/raspberrypi-camera.gpg; \
      printf '%s\n' 'deb [arch=arm64 signed-by=/usr/share/keyrings/raspberrypi-camera.gpg] https://archive.raspberrypi.com/debian bookworm main' \
        > /etc/apt/sources.list.d/raspberrypi-camera.list; \
      apt-get update; \
      apt-get install -y --no-install-recommends rpicam-apps-core rpicam-apps-encoder rpicam-apps-opencv-postprocess; \
      rm -rf /var/lib/apt/lists/*; \
    fi
COPY --from=ncnn-builder /opt/ncnn /opt/ncnn
COPY --from=ncnn-builder /opt/ncnn-python /opt/ncnn-python
ENV PATH="/opt/ncnn/bin:${PATH}" PYTHONPATH="/opt/ncnn-python"
RUN printf '%s\n' /opt/ncnn/lib > /etc/ld.so.conf.d/ncnn.conf && ldconfig \
    && ln -s /opt/ncnn/bin/ncnnoptimize /usr/local/bin/ncnnoptimize
COPY --chmod=0755 camera-smoke-test.sh /usr/local/bin/surestinfo-camera-smoke-test
COPY --chmod=0755 vision-smoke-test.sh /usr/local/bin/surestinfo-vision-smoke-test
COPY --chmod=0755 camera-stream.sh /usr/local/bin/surestinfo-camera-stream
COPY --chmod=0755 camera-devices.sh /opt/surestinfo/camera-devices.sh
USER node
RUN surestinfo-vision-smoke-test
