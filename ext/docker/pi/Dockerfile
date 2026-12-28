FROM node:24-bookworm-slim
ARG OPENCODE_VERSION=1.2.27
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global "opencode-ai@${OPENCODE_VERSION}" \
    && npm cache clean --force
LABEL com.surestinfo.opencode.service="1"
COPY team.mjs team-store.mjs api.mjs files.mjs start.mjs config.mjs service.mjs client.mjs /opt/surestinfo/
RUN mkdir -p /home/node/project && chown node:node /home/node/project
USER node
WORKDIR /home/node/project
ENV OPENCODE_DISABLE_AUTOUPDATE=true OPENCODE_DISABLE_DEFAULT_PLUGINS=true
ENTRYPOINT ["node","/opt/surestinfo/start.mjs"]
