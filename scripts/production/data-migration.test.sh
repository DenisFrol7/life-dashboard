#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
release=${1:-$root/production-releases/1.9.0-prod.1/release.env}
version=$(sed -n 's/^RELEASE_VERSION=//p' "$release" | tr -d '\r')
[[ $version =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$ ]]
mkdir -p -- "$root/.production"
fixture=$(mktemp -d -- "$root/.production/.migration-test.XXXXXXXX")
export LD_PROJECT_NAME=life-dashboard-prod-migration-${fixture##*.}
export LD_PROJECT_NAME=${LD_PROJECT_NAME,,}
export LD_STATE_DIR="$fixture/state" LD_RUNTIME_ENV="$fixture/settings" LD_VPN_ENV="$fixture/no-vpn"
export MIGRATION_TEST_DOCKER MIGRATION_TEST_DF
MIGRATION_TEST_DOCKER=$(command -v docker)
MIGRATION_TEST_DF=$(command -v df)

cleanup() {
    local result=$? id name
    for id in $(docker ps -aq --filter "label=com.docker.compose.project=$LD_PROJECT_NAME"); do docker rm -f "$id" >/dev/null || true; done
    for name in $(docker network ls --format '{{.Name}}' | awk -v prefix="${LD_PROJECT_NAME}_" 'index($0, prefix)==1'); do
        docker network rm "$name" >/dev/null || true
    done
    for name in $(docker volume ls --format '{{.Name}}' | awk -v prefix="${LD_PROJECT_NAME}_" 'index($0, prefix)==1'); do
        docker volume rm "$name" >/dev/null || true
    done
    if (( result != 0 )); then
        for log in "$fixture"/*.log; do
            if [[ -f $log ]]; then printf '%s\n' "$log" >&2; tail -n 40 -- "$log" >&2; fi
        done
    fi
    rm -rf -- "$fixture"
}
trap cleanup EXIT

state=$LD_STATE_DIR/$LD_PROJECT_NAME
mkdir -p -- "$LD_STATE_DIR/releases" "$fixture/bin"
cp -- "$release" "$LD_STATE_DIR/releases/$version.env"
cat >"$LD_RUNTIME_ENV" <<'ENV'
POSTGRES_USER=life_dashboard
POSTGRES_PASSWORD=temporary-migration-test
HTTP_PORT=0
ENV

cat >"$fixture/bin/df" <<'MOCK'
#!/usr/bin/env bash
if [[ ${MIGRATION_LOW_DISK:-0} == 1 ]]; then
    printf '%s\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on' 'test 8000000 6000000 2000000 75% /fixture'
else
    exec "$MIGRATION_TEST_DF" "$@"
fi
MOCK
cat >"$fixture/bin/docker" <<'MOCK'
#!/usr/bin/env bash
if [[ $1 == compose && ${LD_POSTGRES_VOLUME:-} == *_restore-*_postgres_data && " $* " == *' up -d '* ]]; then
    if [[ ${MIGRATION_KILL_START:-0} == 1 && ${*: -1} == postgres ]]; then
        kill -KILL "$PPID"
        exit 1
    fi
    if [[ ${MIGRATION_FAIL_START:-0} == 1 && ${*: -1} == frontend ]]; then
        echo 'Simulated failure starting the restored frontend' >&2
        exit 1
    fi
fi
exec "$MIGRATION_TEST_DOCKER" "$@"
MOCK
chmod +x "$fixture/bin/"*
export PATH="$fixture/bin:$PATH"
run() { bash "$root/scripts/production/production.sh" "$@"; }
pg() { docker exec -i "$LD_PROJECT_NAME-postgres-1" "$@"; }
sql() { pg psql -X -U life_dashboard -d life_dashboard -v ON_ERROR_STOP=1 -At "$@"; }
expect_failure() {
    local label=$1 pattern=$2
    shift 2
    if "$@" >"$fixture/$label.log" 2>&1; then echo "Expected failure: $label" >&2; exit 1; fi
    grep -Fq -- "$pattern" "$fixture/$label.log"
}
assert_data() {
    local steps=$1 file=$2 binding
    [[ $(sql -c "SELECT steps FROM daily_activity WHERE activity_date = '2026-01-03'") == "$steps" ]]
    binding=$(docker port "$LD_PROJECT_NAME-frontend-1" 80/tcp)
    [[ $binding =~ ^127\.0\.0\.1:[0-9]+$ ]]
    curl -fsS "http://$binding/api/health" >/dev/null
    [[ $(curl -fsS "http://$binding/api/books/covers/$file") == "$file" ]]
}

run start "$version" >"$fixture/start.log" 2>&1
sql -c "INSERT INTO users (username, timezone) VALUES ('migration-test', 'UTC');
INSERT INTO daily_activity (user_id, activity_date, steps) SELECT id, '2026-01-03', 12345 FROM users WHERE username='migration-test';
INSERT INTO content_items (title, item_type, cover_url) VALUES ('Incoming book', 'BOOK', '/api/books/covers/new.png');" >/dev/null
mkdir -- "$fixture/source" "$fixture/source/book-covers"
printf 'new.png' > "$fixture/source/book-covers/new.png"
pg pg_dump -Fc -U life_dashboard -d life_dashboard > "$fixture/source/database.dump"
archive="$fixture/incoming.zip"
python3 "$root/scripts/production/backup_archive.py" write "$fixture/source" "$archive"
sql -c 'CREATE TABLE migration_test_incompatible (value integer)' >/dev/null
pg pg_dump -Fc -U life_dashboard -d life_dashboard > "$fixture/source/database.dump"
python3 "$root/scripts/production/backup_archive.py" write "$fixture/source" "$fixture/incompatible.zip"
sql -c "DROP TABLE migration_test_incompatible;
UPDATE daily_activity SET steps=222 WHERE activity_date='2026-01-03';
UPDATE content_items SET cover_url='/api/books/covers/old.png' WHERE title='Incoming book';" >/dev/null
docker exec "$LD_PROJECT_NAME-backend-1" sh -ec 'printf old.png > /var/lib/life-dashboard/book-covers/old.png'
mkdir -p -- "$state/backups"
printf 'existing daily archive' > "$state/backups/daily-2026-01-01.zip"
assert_data 222 old.png

printf 'invalid zip' > "$fixture/corrupt.zip"
expect_failure confirmation 'Usage:' run replace-data "$archive"
expect_failure corrupt 'Backup archive error' run replace-data "$fixture/corrupt.zip" --confirm "$LD_PROJECT_NAME"
MIGRATION_LOW_DISK=1 expect_failure low-space 'Insufficient free space' run replace-data "$archive" --confirm "$LD_PROJECT_NAME"
expect_failure schema 'Incompatible schema' run replace-data "$fixture/incompatible.zip" --confirm "$LD_PROJECT_NAME"
assert_data 222 old.png
[[ ! -e $state/data-migration ]]
echo 'Bad archive, confirmation, disk budget and incompatible schema rejected before cutover.'

MIGRATION_FAIL_START=1 expect_failure startup 'Restored application did not become healthy' run replace-data "$archive" --confirm "$LD_PROJECT_NAME"
assert_data 222 old.png
[[ ! -e $state/data-migration ]]
echo 'Automatic rollback recovered the original database and cover after startup failure.'

if MIGRATION_KILL_START=1 run replace-data "$archive" --confirm "$LD_PROJECT_NAME" >"$fixture/interrupted.log" 2>&1; then exit 1; fi
[[ $(cat -- "$state/data-migration/phase") == switching ]]
expect_failure pending-start 'Finish or roll back the data migration' run start "$version"
expect_failure pending-backup 'Finish or roll back the data migration' run backup daily
run data-rollback --confirm "$LD_PROJECT_NAME" >"$fixture/recover.log" 2>&1
assert_data 222 old.png
echo 'SIGKILL left durable state. Ordinary startup and backup were blocked, then explicit rollback recovered.'

run replace-data "$archive" --confirm "$LD_PROJECT_NAME" >"$fixture/restore.log" 2>&1
assert_data 12345 new.png
check_zip="$state/backups/pre-data-restore.zip"
python3 "$root/scripts/production/backup_archive.py" verify "$check_zip"
[[ $(cat -- "$state/backups/daily-2026-01-01.zip") == 'existing daily archive' ]]
run data-accept --confirm "$LD_PROJECT_NAME"
assert_data 12345 new.png
[[ ! -e $state/data-migration ]]
if docker volume inspect "${LD_PROJECT_NAME}_postgres_data" >/dev/null 2>&1; then exit 1; fi
run backup daily >"$fixture/backup.log" 2>&1
python3 "$root/scripts/production/backup_archive.py" verify "$state/backups/daily-$(date -u +%F).zip"
echo 'Replacement, book cover, acceptance, retention and backup passed.'
