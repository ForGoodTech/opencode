FROM node:24-bookworm-slim
ARG OPENCODE_VERSION=2.7.0
ARG CHROME_MCP_VERSION=1.9.0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates chromium dnsutils ffmpeg fontconfig fonts-dejavu-core fonts-firacode fonts-inter fonts-lato \
    fonts-liberation fonts-noto-cjk fonts-noto-color-emoji fonts-noto-core fzf git jq postgresql-client \
    pulseaudio pulseaudio-utils python3 ripgrep xauth xvfb zsh \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global playwright@1.66.1 @playwright/mcp@0.0.88 "chrome-devtools-mcp@${CHROME_MCP_VERSION}" \
    && mkdir -p /opt/google/chrome && ln -s /usr/bin/chromium /opt/google/chrome/chrome \
    && npm cache clean --force
# Same pinned CPU voice model and Python wheels as the video studio.
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv curl libgomp1 libsndfile1 espeak-ng \
    && rm -rf /var/lib/apt/lists/*
COPY install-opencode.sh opencode.sha256 /opt/
RUN bash /opt/install-opencode.sh "$OPENCODE_VERSION" /usr/local/bin
COPY --chmod=0644 speech.lock models.sh /opt/
RUN python3 -m venv /opt/speech && /opt/speech/bin/pip install --no-cache-dir --only-binary=:all: --require-hashes -r /opt/speech.lock
RUN bash /opt/models.sh
ENV PATH="/opt/speech/bin:${PATH}" NODE_PATH=/usr/local/lib/node_modules
LABEL com.surestinfo.opencode.service="5" com.surestinfo.opencode.file-reader="1"
COPY --chmod=0755 kokoro.py /opt/kokoro/kokoro.py
RUN ln -s /opt/kokoro/kokoro.py /usr/local/bin/kokoro
COPY --chmod=0644 check-browser-fonts.cjs /opt/surestinfo/
COPY plugins/ /opt/surestinfo/plugins/
COPY examples/picture/ /opt/surestinfo/examples/picture/
COPY --chmod=0644 workspace.py navigation.mjs idle.mjs park.mjs project.md image.mjs platform.mjs media.mjs surface.mjs present.mjs presentation.mjs runtime.md team.mjs team-store.mjs team-tools.mjs team-media.mjs team-task.mjs team-publish.mjs turns.mjs native-request.mjs api.mjs files.mjs file-reader.mjs inspection.mjs saved-video.mjs start.mjs config.mjs service.mjs client.mjs settings.mjs /opt/surestinfo/
# Some builders also apply COPY --chmod to the destination directory.
RUN chmod -R a+rX /opt/surestinfo/examples /opt/surestinfo/plugins && chmod 0755 /opt/surestinfo /opt/surestinfo/present.mjs \
    && ln -s /opt/surestinfo/present.mjs /usr/local/bin/surestinfo-present \
    && mkdir -p /home/node/project && chown node:node /home/node/project
# Named, non-login identities keep native tools (including PulseAudio)
# working under a separate Unix identity per managed project.
RUN awk 'BEGIN {for (i=10001; i<=30000; i++) print "oc" i ":x:" i ":" i "::/nonexistent:/usr/sbin/nologin"}' >>/etc/passwd
USER node
WORKDIR /home/node/project
RUN node --check /opt/surestinfo/service.mjs && node --check /opt/surestinfo/client.mjs \
    && node /opt/surestinfo/check-browser-fonts.cjs
ENV OPENCODE_DISABLE_AUTOUPDATE=true OPENCODE_DISABLE_DEFAULT_PLUGINS=true
ENTRYPOINT ["node","/opt/surestinfo/start.mjs"]
