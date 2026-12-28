FROM node:24-bookworm-slim
ARG OPENCODE_VERSION=1.2.27
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep ffmpeg fonts-dejavu-core pulseaudio pulseaudio-utils xvfb python3 postgresql-client chromium \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global playwright@1.66.1 "opencode-ai@${OPENCODE_VERSION}" \
    && mkdir -p /opt/google/chrome && ln -s /usr/bin/chromium /opt/google/chrome/chrome \
    && npm cache clean --force
LABEL com.surestinfo.opencode.service="1"
COPY --chmod=0644 platform.mjs media.mjs surface.mjs present.mjs runtime.md team.mjs team-store.mjs api.mjs files.mjs start.mjs config.mjs service.mjs client.mjs /opt/surestinfo/
RUN chmod +x /opt/surestinfo/present.mjs && ln -s /opt/surestinfo/present.mjs /usr/local/bin/surestinfo-present \
    && mkdir -p /home/node/project && chown node:node /home/node/project
USER node
WORKDIR /home/node/project
ENV OPENCODE_DISABLE_AUTOUPDATE=true OPENCODE_DISABLE_DEFAULT_PLUGINS=true
ENTRYPOINT ["node","/opt/surestinfo/start.mjs"]
