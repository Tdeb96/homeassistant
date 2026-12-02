#!/bin/sh
# Weekly: renew the Let's Encrypt cert via DuckDNS and restart Home Assistant if it changed.
cd "$(dirname "$0")" || exit 1
CERT=acme/thijsdb-home.duckdns.org_ecc/fullchain.cer
before=$(stat -c %Y "$CERT")
docker run --rm -v "$PWD/acme:/acme.sh" --env-file acme/duckdns.env neilpang/acme.sh --cron >> acme/renew.log 2>&1
[ "$(stat -c %Y "$CERT")" != "$before" ] && docker restart homeassistant >/dev/null
exit 0
