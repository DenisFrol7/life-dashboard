#!/usr/bin/env bash
set -u

show() {
    printf '\n%s\n' "$*"
    "$@" || printf 'Unavailable or failed with status %s\n' "$?" >&2
}

show ip -br addr
show ip -4 route show table all
show ip -6 route show table all
show sysctl net.ipv4.ip_forward net.ipv6.conf.all.forwarding
show ss -lntup
show docker network ls
show docker inspect --type container --format '{{.HostConfig.NetworkMode}} {{json .NetworkSettings.Networks}}' amnezia-awg2
show docker exec amnezia-awg2 ip -4 addr show dev awg0
show docker exec amnezia-awg2 ip -4 route get 172.29.172.1
show docker info --format 'Docker {{.ServerVersion}} · {{.OSType}}/{{.Architecture}} · {{.Driver}}'

if [[ -r /etc/docker/daemon.json ]]; then
    show python3 -c 'import json; data=json.load(open("/etc/docker/daemon.json")); print({key:data[key] for key in ("firewall-backend", "iptables", "ip6tables", "allow-direct-routing", "ipv6", "default-address-pools") if key in data})'
fi
if command -v systemctl >/dev/null; then
    systemctl show docker -p ExecStart --value | grep -oE -- '--firewall-backend[= ](iptables|nftables)' || true
fi
if command -v iptables-save >/dev/null; then show iptables-save; fi
if command -v ip6tables-save >/dev/null; then show ip6tables-save; fi
if command -v nft >/dev/null; then show nft list ruleset; fi
