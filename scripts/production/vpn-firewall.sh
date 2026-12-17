#!/usr/bin/env bash
set -euo pipefail
umask 077

project=${LD_PROJECT_NAME:-life-dashboard-prod}
app_bridge=br-life-app
database_bridge=br-life-db
vpn_interface=amn0
vpn_source=172.29.172.2/32
vpn_destination=172.29.172.1
vpn_port=443
owner=life-dashboard-vpn
forward4=LDASH-VPN-FWD
input4=LDASH-VPN-IN
forward6=LDASH-VPN6-FWD

die() { printf '%s\n' "$*" >&2; exit 1; }

[[ $# == 1 && $1 =~ ^(apply|check|remove)$ ]] || die 'Usage: vpn-firewall apply|check|remove'
(( EUID == 0 )) || die 'Life Dashboard firewall requires root'
[[ $project =~ ^life-dashboard-prod(-[a-z0-9]+)*$ ]] || die 'Invalid production project name'

exec 8>/run/life-dashboard-vpn-firewall.lock
flock -w 5 8

original="-p tcp -m conntrack --ctorigdst $vpn_destination --ctorigdstport $vpn_port --ctdir ORIGINAL"
vpn_tcp="-i $vpn_interface -p tcp -m tcp --dport $vpn_port"

rules_forward4=$(cat <<EOF
-A $forward4 -s $vpn_source -i $vpn_interface -o $app_bridge -p tcp -m tcp --dport $vpn_port -m conntrack --ctstate DNAT --ctorigdst $vpn_destination --ctorigdstport $vpn_port --ctdir ORIGINAL -j RETURN
-A $forward4 $original -j DROP
-A $forward4 -i $app_bridge -o $app_bridge -j RETURN
-A $forward4 -i $database_bridge -o $database_bridge -j RETURN
-A $forward4 -o $app_bridge -m conntrack --ctstate RELATED,ESTABLISHED --ctdir REPLY -j RETURN
-A $forward4 -o $app_bridge -j DROP
-A $forward4 -o $database_bridge -j DROP
EOF
)
rules_input4=$(cat <<EOF
-A $input4 -s $vpn_source -d $vpn_destination/32 $vpn_tcp -j RETURN
-A $input4 -d $vpn_destination/32 -p tcp -m tcp --dport $vpn_port -j DROP
EOF
)
rules_forward6=$(cat <<EOF
-A $forward6 -i $app_bridge -o $app_bridge -j RETURN
-A $forward6 -i $database_bridge -o $database_bridge -j RETURN
-A $forward6 -o $app_bridge -j DROP
-A $forward6 -o $database_bridge -j DROP
EOF
)

jump() { printf '%s %s -m comment --comment %s -j %s\n' "$1" "$2" "$owner" "$3"; }

read_rules() {
    snapshot4=$(iptables -w 5 -t filter -S) || die 'Could not read IPv4 filter rules'
    snapshot6=$(ip6tables -w 5 -t filter -S) || die 'Could not read IPv6 filter rules'
}

chain_rules() {
    awk -v chain="$2" '$1 == "-A" && $2 == chain' <<<"$1"
}

references() {
    awk -v chain="$2" '$1 == "-A" {
        for (i = 3; i < NF; i++) {
            if (($i == "-j" || $i == "-g") && $(i+1) == chain) { print; break }
        }
    }' <<<"$1"
}

first_rule() {
    awk -v chain="$2" '$1 == "-A" && $2 == chain { print; exit }' <<<"$1"
}

chain_exists() { [[ $1 == *$'\n'"-N $2"$'\n'* || $1 == *$'\n'"-N $2" ]]; }

check_bridge() {
    local role=$1 bridge=$2 internal=$3 mode=$4 description
    if ip link show dev "$bridge" >/dev/null 2>&1; then
        description=$(docker network inspect --format '{{.Driver}} {{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.network"}} {{index .Options "com.docker.network.bridge.name"}} {{.EnableIPv6}} {{.Internal}} {{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}}' "${project}_$role") ||
            die "Existing bridge $bridge does not belong to $project"
        [[ $description == "bridge $project $role $bridge false $internal $mode" ]] ||
            die "Unexpected configuration for bridge $bridge"
    fi
}

check_topology() {
    command -v ip >/dev/null || die 'iproute2 is required'
    check_bridge app "$app_bridge" false nat
    check_bridge database "$database_bridge" true isolated
    [[ $(first_rule "$snapshot4" FORWARD) == '-A FORWARD -j DOCKER-USER' ]] &&
        chain_exists "$snapshot4" DOCKER-USER ||
        die 'Expected DOCKER-USER as the first IPv4 FORWARD rule'
}

check_chain() {
    local snapshot=$1 parent=$2 chain=$3 rules=$4 expected
    expected=$(jump -A "$parent" "$chain")
    chain_exists "$snapshot" "$chain" &&
        [[ $(first_rule "$snapshot" "$parent") == "$expected" &&
           $(references "$snapshot" "$chain") == "$expected" &&
           $(chain_rules "$snapshot" "$chain") == "$rules" ]]
}

check_rules() {
    check_chain "$snapshot4" DOCKER-USER "$forward4" "$rules_forward4" &&
        check_chain "$snapshot4" INPUT "$input4" "$rules_input4" &&
        check_chain "$snapshot6" FORWARD "$forward6" "$rules_forward6"
}

edit_chain() {
    local action=$1 snapshot=$2 parent=$3 chain=$4 rules=${5:-} references expected line
    expected=$(jump -A "$parent" "$chain")
    references=$(references "$snapshot" "$chain")
    while IFS= read -r line; do
        [[ -n $line ]] || continue
        [[ $line == "$expected" ]] || die "Unexpected reference to $chain, leaving rules intact"
        jump -D "$parent" "$chain"
    done <<<"$references"
    if chain_exists "$snapshot" "$chain"; then
        printf -- '-F %s\n' "$chain"
    elif [[ $action == apply ]]; then
        printf -- '-N %s\n' "$chain"
    else
        return 0
    fi
    if [[ $action == apply ]]; then
        printf '%s\n' "$rules"
        printf -- '-I %s 1 -m comment --comment %s -j %s\n' "$parent" "$owner" "$chain"
    else
        printf -- '-X %s\n' "$chain"
    fi
}

transaction4() {
    printf '%s\n' '*filter'
    edit_chain "$1" "$snapshot4" DOCKER-USER "$forward4" "$rules_forward4"
    edit_chain "$1" "$snapshot4" INPUT "$input4" "$rules_input4"
    printf '%s\n' COMMIT
}

transaction6() {
    printf '%s\n' '*filter'
    edit_chain "$1" "$snapshot6" FORWARD "$forward6" "$rules_forward6"
    printf '%s\n' COMMIT
}

install_rules() {
    local action=$1 batch4 batch6
    batch4=$(transaction4 "$action") || die 'Could not prepare IPv4 firewall transaction'
    batch6=$(transaction6 "$action") || die 'Could not prepare IPv6 firewall transaction'
    iptables-restore -w 5 --noflush --test <<<"$batch4"
    ip6tables-restore -w 5 --noflush --test <<<"$batch6"
    iptables-restore -w 5 --noflush <<<"$batch4"
    ip6tables-restore -w 5 --noflush <<<"$batch6"
}

read_rules
case "$1" in
    apply)
        check_topology
        if ! check_rules; then
            install_rules apply
            read_rules
            check_topology
            check_rules || die 'Life Dashboard rules did not pass verification after install'
        fi
        ;;
    check)
        check_topology
        check_rules || die 'Life Dashboard firewall rules are missing, changed or out of order'
        ;;
    remove)
        running=$(docker ps -q --filter 'label=com.life-dashboard.vpn-frontend=true') ||
            die 'Could not verify the HTTPS frontend is stopped'
        [[ -z $running ]] || die 'Stop Life Dashboard HTTPS with vpn-disable before removing its firewall'
        install_rules remove
        read_rules
        if chain_exists "$snapshot4" "$forward4" || chain_exists "$snapshot4" "$input4" ||
            chain_exists "$snapshot6" "$forward6"; then
            die 'Life Dashboard firewall chains remain after rollback'
        fi
        ;;
esac
