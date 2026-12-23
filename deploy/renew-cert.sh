#!/bin/sh
# Certbot deploy hook. Certbot runs it for every certificate on the server, so ignore the others.
set -eu

[ "$RENEWED_LINEAGE" = /etc/letsencrypt/live/router.demo.xconn.io ] || exit 0

install -m 600 "$RENEWED_LINEAGE/fullchain.pem" /root/scm/xconnio/xconn-demo/cert.pem
install -m 600 "$RENEWED_LINEAGE/privkey.pem" /root/scm/xconnio/xconn-demo/key.pem
systemctl try-restart xconn-demo
