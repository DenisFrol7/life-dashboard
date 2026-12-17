#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
fixture=$(mktemp -d)
reconcile_pid=
backup_pid=
cleanup() {
    touch "$fixture/release-lock"
    if [[ -n $reconcile_pid ]]; then wait "$reconcile_pid" || true; fi
    if [[ -n $backup_pid ]]; then wait "$backup_pid" || true; fi
    rm -rf -- "$fixture"
}
trap cleanup EXIT

export FIXTURE=$fixture LD_PROJECT_NAME=life-dashboard-prod-lock-test
export LD_RUNTIME_ENV="$fixture/settings" LD_VPN_ENV="$fixture/no-vpn" LD_STATE_DIR="$fixture/state"
state=$LD_STATE_DIR/$LD_PROJECT_NAME
mkdir -p "$fixture/bin" "$state" "$LD_STATE_DIR/releases"
touch "$LD_RUNTIME_ENV"
echo test >"$state/current"
printf -v image 'sha256:%064d' 0
cat >"$LD_STATE_DIR/releases/test.env" <<EOF
RELEASE_VERSION=test
BACKEND_IMAGE=life-dashboard-backend:test
FRONTEND_IMAGE=life-dashboard-frontend:test
POSTGRES_IMAGE=life-dashboard-postgres:17-0000000000000000
BACKEND_IMAGE_ID=$image
FRONTEND_IMAGE_ID=$image
POSTGRES_IMAGE_ID=$image
EOF
cat >"$fixture/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
    ps)
        echo holding >"$FIXTURE/holding-lock"
        until [[ -e $FIXTURE/release-lock ]]; do sleep .05; done
        ;;
    image) printf 'sha256:%064d linux/amd64\n' 0 ;;
    cp) echo 'test database dump' >"$3" ;;
    exec) ;;
    compose)
        while [[ $1 != ps && $1 != stop && $1 != exec && $1 != run ]]; do shift; done
        case "$1" in
            ps) if [[ $2 == -q ]]; then echo test-postgres; fi ;;
            stop) echo 'backup reached Docker' >>"$FIXTURE/writes" ;;
            exec) ;;
            run) tar -cf - --files-from /dev/null ;;
        esac
        ;;
    *) exit 1 ;;
esac
MOCK
chmod +x "$fixture/bin/docker"
export PATH="$fixture/bin:$PATH"
run() { bash "$root/scripts/production/production.sh" "$@"; }

wait_for() {
    local pattern=$1 file=$2
    for _ in {1..100}; do
        if [[ -f $file ]] && grep -Fq "$pattern" "$file"; then return; fi
        sleep .05
    done
    echo "Missing test signal: $pattern in $file" >&2
    return 1
}

hold_with_reconcile() {
    rm -f -- "$fixture/release-lock" "$fixture/holding-lock"
    run vpn-reconcile &
    reconcile_pid=$!
    wait_for holding "$fixture/holding-lock"
}

hold_with_reconcile
LD_BACKUP_LOCK_TIMEOUT=10 run backup daily >"$fixture/wait.log" 2>&1 &
backup_pid=$!
wait_for 'Waiting up to 10s' "$fixture/wait.log"
test ! -e "$fixture/writes"
touch "$fixture/release-lock"
wait "$reconcile_pid"
reconcile_pid=
wait "$backup_pid"
backup_pid=
wait_for 'Acquired the Life Dashboard production lock' "$fixture/wait.log"
test -s "$state/backups/daily-$(date -u +%F).zip"

hold_with_reconcile
if LD_BACKUP_LOCK_TIMEOUT=1 run backup daily >"$fixture/timeout.log" 2>&1; then
    echo 'Expected backup lock timeout' >&2
    exit 1
fi
wait_for 'Timed out after 1s' "$fixture/timeout.log"
test "$(wc -l <"$fixture/writes")" -eq 1
run vpn-reconcile
echo 'Backup waited for VPN reconcile, completed after release, and timed out without concurrent writes.'
