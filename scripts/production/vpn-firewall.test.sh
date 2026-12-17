#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
unshare --net --mount --propagation private --pid --fork --mount-proc bash -s -- "$root" <<'ISOLATED'
set -euo pipefail
mount -t tmpfs tmpfs /run
root=$1
hook=$root/scripts/production/vpn-firewall.sh
initial=$(mktemp -d /run/life-dashboard-test.XXXXXXXX)

# The only Docker calls in this fixture inspect its virtual bridges and roll back a stopped app.
cat >"$initial/docker" <<'DOCKER'
#!/bin/bash
case "$1" in
    network)
        case "${*: -1}" in
            life-dashboard-prod_app) echo 'bridge life-dashboard-prod app br-life-app false false nat' ;;
            life-dashboard-prod_database) echo 'bridge life-dashboard-prod database br-life-db false true isolated' ;;
            *) exit 1 ;;
        esac
        ;;
    ps) printf '%s' "${RUNNING_HTTPS:-}" ;;
    *) exit 1 ;;
esac
DOCKER
chmod +x "$initial/docker"
export PATH="$initial:$PATH"

# Each peer is a separate network namespace. The outer test namespace is the VPS.
peer() {
    local name=$1 device=$2 local_ip=$3 remote_ip=$4 local_ip6=$5 remote_ip6=$6
    ip netns add "$name"
    ip link add "$device" type veth peer name eth0 netns "$name"
    sysctl -qw "net.ipv6.conf.$device.accept_dad=0"
    ip netns exec "$name" sysctl -qw net.ipv6.conf.eth0.accept_dad=0
    ip addr add "$local_ip" dev "$device"
    ip -6 addr add "$local_ip6" dev "$device" nodad
    ip link set "$device" up
    ip -n "$name" addr add "$remote_ip" dev eth0
    ip -n "$name" -6 addr add "$remote_ip6" dev eth0 nodad
    ip -n "$name" link set eth0 up
    ip -n "$name" route add default via "${local_ip%/*}"
    ip -n "$name" -6 route add default via "${local_ip6%/*}"
}

server() {
    local peer=$1 address=$2 port=$3
    local -a prefix=()
    if [[ $peer != host ]]; then prefix=(ip netns exec "$peer"); fi
    "${prefix[@]}" python3 -c '
import socket
import sys

address, port = sys.argv[1:]
family = socket.AF_INET6 if ":" in address else socket.AF_INET
with socket.socket(family) as listener:
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind((address, int(port)))
    listener.listen()
    print("ready", flush=True)
    while True:
        connection, _ = listener.accept()
        with connection:
            connection.sendall(b"ok")
' "$address" "$port" >"$initial/$address-$port" &
    local pid=$!
    for attempt in {1..100}; do
        if [[ -s $initial/$address-$port ]]; then return; fi
        kill -0 "$pid"
        sleep .02
    done
    echo "TCP fixture failed to bind $address:$port" >&2
    return 1
}

probe() {
    local expected=$1 peer=$2 address=$3 port=$4 source=${5:-}
    ip netns exec "$peer" python3 -c '
import socket
import sys

expected, address, port, source = sys.argv[1:]
try:
    with socket.create_connection((address, int(port)), timeout=0.4,
                                  source_address=(source, 0) if source else None) as conn:
        observed = "open" if conn.recv(2) == b"ok" else "unexpected response"
except OSError as error:
    observed = "closed"
    if expected == "open":
        print(error, file=sys.stderr)
if observed != expected:
    client = source or "default address"
    raise SystemExit(f"{address}:{port} from {client}: expected {expected}, got {observed}")
' "$expected" "$address" "$port" "$source"
}

reject() {
    if "$@"; then printf 'Expected failure from %s\n' "$*" >&2; exit 1; fi
}

peer vpn amn0 172.29.172.1/24 172.29.172.2/24 2001:db8:1::1/64 2001:db8:1::2/64
peer public enp0s3 198.51.100.1/24 198.51.100.2/24 2001:db8:2::1/64 2001:db8:2::2/64
peer app br-life-app 192.0.2.1/24 192.0.2.2/24 2001:db8:3::1/64 2001:db8:3::2/64
peer database br-life-db 203.0.113.1/24 203.0.113.2/24 2001:db8:4::1/64 2001:db8:4::2/64
ip -n vpn addr add 172.29.172.3/24 dev eth0
ip -n public addr add 172.29.172.2/32 dev eth0
ip -n public route add 172.29.172.1/32 via 198.51.100.1
sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.forwarding=1
sysctl -qw net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.enp0s3.rp_filter=0

# The deliberately permissive test Docker chain makes direct-routing regressions observable.
iptables -N DOCKER-USER
iptables -A FORWARD -j DOCKER-USER
iptables -A FORWARD -j ACCEPT
iptables -A INPUT -p udp --dport 32019 -j ACCEPT
ip6tables -A FORWARD -j ACCEPT
rules_before=$(iptables -S; ip6tables -S)
server app 192.0.2.2 443
server app 192.0.2.2 8080
server app 2001:db8:3::2 443
server database 203.0.113.2 5432
server database 2001:db8:4::2 5432
server public 198.51.100.2 8080
server host 198.51.100.1 443
server host 2001:db8:2::1 443

probe open vpn 192.0.2.2 8080
probe open public 203.0.113.2 5432
probe open public 2001:db8:3::2 443
probe open vpn 2001:db8:4::2 5432
reject bash "$hook" check
bash "$hook" apply
bash "$hook" check
rules_applied=$(iptables -S; ip6tables -S)
bash "$hook" apply
[[ $rules_applied == "$(iptables -S; ip6tables -S)" ]]

dnat=(PREROUTING -d 172.29.172.1 -p tcp --dport 443 -j DNAT --to-destination 192.0.2.2:443)
iptables -t nat -A "${dnat[@]}"
probe open vpn 172.29.172.1 443 172.29.172.2
probe closed vpn 172.29.172.1 443 172.29.172.3
probe closed public 172.29.172.1 443 198.51.100.2
probe closed public 172.29.172.1 443 172.29.172.2
probe closed vpn 192.0.2.2 443
probe closed vpn 192.0.2.2 8080
probe closed public 203.0.113.2 5432
probe closed public 2001:db8:3::2 443
probe closed vpn 2001:db8:4::2 5432
probe open app 198.51.100.2 8080
probe open public 198.51.100.1 443
probe open public 2001:db8:2::1 443

iptables -t nat -D "${dnat[@]}"
server host 172.29.172.1 443
probe open vpn 172.29.172.1 443 172.29.172.2
probe closed vpn 172.29.172.1 443 172.29.172.3
probe closed public 172.29.172.1 443 198.51.100.2
probe closed public 172.29.172.1 443 172.29.172.2

iptables -I FORWARD 1 -j ACCEPT
reject bash "$hook" apply
iptables -D FORWARD 1
iptables -I DOCKER-USER 1 -j RETURN
reject bash "$hook" check
bash "$hook" apply
iptables -D DOCKER-USER -j RETURN
[[ $rules_applied == "$(iptables -S; ip6tables -S)" ]]

export RUNNING_HTTPS=test-container
reject bash "$hook" remove
bash "$hook" check
unset RUNNING_HTTPS
bash "$hook" remove
bash "$hook" remove
[[ $rules_before == "$(iptables -S; ip6tables -S)" ]]
echo 'Life Dashboard firewall packet, rule order, idempotency and rollback tests passed'
ISOLATED
