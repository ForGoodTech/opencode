ARG BASE_IMAGE=surestinfo-opencode:1.2.27
FROM $BASE_IMAGE
LABEL com.surestinfo.opencode.runtime-profile="pi-web"
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential php-cli php-curl php-mbstring php-xml composer default-mysql-client \
    && rm -rf /var/lib/apt/lists/*
USER node
