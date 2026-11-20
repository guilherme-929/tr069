# Motor TR-069 (CWMP) do produto: GenieACS 1.2 (licença AGPLv3).
# A mesma imagem roda os serviços cwmp, nbi, fs e (opcional) ui; o
# docker-compose escolhe qual processo iniciar em cada container.
FROM node:20-bookworm-slim

ARG GENIEACS_VERSION=1.2.16

RUN npm install -g --omit=dev --ignore-scripts "genieacs@${GENIEACS_VERSION}" \
 && npm cache clean --force \
 && useradd --system --home-dir /opt/genieacs --shell /usr/sbin/nologin genieacs \
 && mkdir -p /opt/genieacs/ext \
 && chown -R genieacs:genieacs /opt/genieacs

COPY --chown=genieacs:genieacs bootstrap.js /opt/genieacs/bootstrap.js

USER genieacs
WORKDIR /opt/genieacs

ENV GENIEACS_EXT_DIR=/opt/genieacs/ext \
    NODE_ENV=production
