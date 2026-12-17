#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
unshare --mount --propagation private bash -s -- "$root" <<'ISOLATED'
set -euo pipefail
root=$1
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT

export FIXTURE=$fixture LD_PROJECT_NAME=life-dashboard-prod
export LD_RUNTIME_ENV="$fixture/.env.prod" LD_VPN_ENV="$fixture/.env.vpn" LD_STATE_DIR="$fixture/state"
export GATE_DIR=/run/life-dashboard-vpn/$LD_PROJECT_NAME
permit=$GATE_DIR/launch-until
mkdir -p "$fixture"/{bin,etc/life-dashboard,state/releases}
mount --bind "$fixture/etc" /etc
mount -t tmpfs tmpfs /run
touch "$LD_RUNTIME_ENV" "$LD_VPN_ENV" "$fixture/firewall-ready"
printf -v image_id 'sha256:%064d' 0
cat >"$LD_STATE_DIR/releases/test.env" <<EOF
RELEASE_VERSION=test
BACKEND_IMAGE=life-dashboard-backend:test
FRONTEND_IMAGE=life-dashboard-frontend:test
POSTGRES_IMAGE=life-dashboard-postgres:17-0000000000000000
BACKEND_IMAGE_ID=$image_id
FRONTEND_IMAGE_ID=$image_id
POSTGRES_IMAGE_ID=$image_id
EOF

cat >"$fixture/bin/ip" <<'MOCK'
#!/usr/bin/env bash
echo '5: amn0    inet 172.29.172.1/24 scope global amn0'
MOCK

cat >"$fixture/etc/life-dashboard/vpn-firewall" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
test ! -e "$GATE_DIR/launch-until"
case "$1" in
    check)
        test -f "$FIXTURE/firewall-ready"
        if [[ $(cat "$FIXTURE/phase" 2>/dev/null || true) == inspected ]]; then
            test "${FAIL_FINAL_FIREWALL_CHECK:-0}" == 0
            echo verified >"$FIXTURE/phase"
        fi
        ;;
    apply) touch "$FIXTURE/firewall-ready" ;;
    *) exit 1 ;;
esac
MOCK

cat >"$fixture/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
    image) printf 'sha256:%064d linux/amd64\n' 0 ;;
    inspect)
        case "${*: -1}" in
            amnezia-awg2) echo 172.29.172.2 ;;
            backend-id) echo healthy ;;
            frontend-id)
                test "$(cat "$FIXTURE/phase")" == created
                test ! -e "$GATE_DIR/launch-until"
                echo inspected >"$FIXTURE/phase"
                printf '%s {"443/tcp":[{"HostIp":"172.29.172.1","HostPort":"443"}]}\n' "${TEST_RESTART_POLICY:-no}"
                ;;
            *) exit 1 ;;
        esac
        ;;
    ps) ;;
    compose)
        while [[ $1 != up && $1 != ps && $1 != stop ]]; do shift; done
        case "$1 ${*: -1}" in
            'ps backend') echo backend-id ;;
            'ps frontend')
                if [[ $2 == --all ]]; then echo frontend-id; fi
                ;;
            'ps postgres'|'up postgres'|'up backend'|'stop backend') ;;
            'up frontend')
                test "$LD_VPN_GATE_DIR" == "$GATE_DIR"
                permit=$GATE_DIR/launch-until
                if [[ $2 == --no-start ]]; then
                    if [[ ! -d $GATE_DIR ]]; then
                        echo "Bind source does not exist: $GATE_DIR" >&2
                        exit 1
                    fi
                    test "$(stat -c '%u:%a' "$GATE_DIR")" == 0:700
                    test ! -e "$permit"
                    echo created >"$FIXTURE/phase"
                else
                    test "$(cat "$FIXTURE/phase")" == verified
                    test "$(stat -c '%u:%a' "$permit")" == 0:600
                    test "$(cat "$permit")" -gt "$(date +%s)"
                    echo launched >"$FIXTURE/phase"
                fi
                ;;
            *) exit 1 ;;
        esac
        ;;
    *) exit 1 ;;
esac
MOCK

chmod 0755 "$fixture/bin/"* "$fixture/etc/life-dashboard/vpn-firewall"
export PATH="$fixture/bin:$PATH"
run() { bash "$root/scripts/production/production.sh" "$@"; }

test ! -e /run/life-dashboard-vpn
run start test
test "$(cat "$fixture/phase")" == launched
test ! -e "$permit"

# A reboot clears /run and the firewall, but keeps the active release on disk.
mount -t tmpfs tmpfs /run
rm -- "$fixture/phase" "$fixture/firewall-ready"
test ! -e /run/life-dashboard-vpn
run vpn-reconcile
test "$(cat "$fixture/phase")" == launched
test ! -e "$permit"

if TEST_RESTART_POLICY=unless-stopped run vpn-reconcile; then exit 1; fi
test "$(cat "$fixture/phase")" == inspected
test ! -e "$permit"

rm -- "$fixture/phase"
if FAIL_FINAL_FIREWALL_CHECK=1 run vpn-reconcile; then exit 1; fi
test "$(cat "$fixture/phase")" == inspected
test ! -e "$permit"

echo 'Fresh VPN startup and reboot passed. Invalid restart policy and firewall failure left no launch permit.'
ISOLATED
