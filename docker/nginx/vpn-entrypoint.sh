#!/bin/sh
set -eu

permit=/run/life-dashboard-vpn/launch-until
expires=
if [ -r "$permit" ]; then
    IFS= read -r expires < "$permit" || true
fi
case "$expires" in
    ''|*[!0-9]*) expires=0 ;;
esac
if ! [ "$expires" -gt "$(date +%s)" ]; then
    echo 'Start HTTPS through the Life Dashboard VPN launcher after verifying the firewall' >&2
    exit 1
fi

cp /opt/life-dashboard/https.conf /etc/nginx/conf.d/default.conf
exec /docker-entrypoint.sh nginx -g 'daemon off;'
