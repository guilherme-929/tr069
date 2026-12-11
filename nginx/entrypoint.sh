#!/bin/sh
# Certificado do nginx:
#  - se o Let's Encrypt já emitiu (volume compartilhado com o certbot), usa ele;
#  - senão, gera um autoassinado provisório, para o nginx subir mesmo assim.
# A cada 6 h verifica se apareceu/renovou o certificado e recarrega o nginx.
set -e
LIVE="/etc/letsencrypt/live/${ACS_DOMAIN}"
SELF=/etc/nginx/certs/self
CUR=/etc/nginx/certs/current

link_cert() {
  if [ -f "$LIVE/fullchain.pem" ]; then
    target="$LIVE"
  else
    if [ ! -f "$SELF/fullchain.pem" ]; then
      mkdir -p "$SELF"
      openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=${ACS_DOMAIN:-localhost}" \
        -keyout "$SELF/privkey.pem" -out "$SELF/fullchain.pem" >/dev/null 2>&1
    fi
    target="$SELF"
  fi
  if [ "$(readlink "$CUR" 2>/dev/null)" != "$target" ]; then
    ln -sfn "$target" "$CUR"
    return 0
  fi
  return 1
}

mkdir -p /etc/nginx/certs
link_cert || true

(
  while :; do
    sleep 21600
    link_cert || true
    nginx -s reload 2>/dev/null || true
  done
) &

exec /docker-entrypoint.sh nginx -g 'daemon off;'
