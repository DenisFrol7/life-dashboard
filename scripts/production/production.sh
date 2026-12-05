#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
project=${LD_PROJECT_NAME:-life-dashboard-prod}
runtime_env=${LD_RUNTIME_ENV:-$root/.env.prod}
state_root=${LD_STATE_DIR:-$root/.production}
state=$state_root/$project
archives=$state/backups
covers=/var/lib/life-dashboard/book-covers
stage=
resume_backend=
resume_frontend=
database_container=
container_archive=/tmp/life-dashboard-production.dump
container_restore_script=/tmp/life-dashboard-production-restore.sh

die() { printf '%s\n' "$*" >&2; exit 1; }
valid_version() { [[ $1 =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$ ]]; }

[[ $project =~ ^life-dashboard-prod(-[a-z0-9]+)*$ ]] || die 'Invalid production project name'
mkdir -p -- "$state" "$state_root/releases"
exec 9>"$state/operation.lock"
flock -n 9 || die 'Another Life Dashboard production operation is running'

read_release() {
    local file=$1 line
    local -a entries=()
    while IFS= read -r line || [[ -n $line ]]; do
        entries+=("${line%$'\r'}")
    done < "$file"
    [[ ${#entries[@]} == 7 && ${entries[0]} == RELEASE_VERSION=* ]] || die 'Invalid release manifest'
    version=${entries[0]#*=}
    valid_version "$version" || die 'Invalid release version'
    [[ ${entries[1]} == "BACKEND_IMAGE=life-dashboard-backend:$version" &&
       ${entries[2]} == "FRONTEND_IMAGE=life-dashboard-frontend:$version" &&
       ${entries[3]} =~ ^POSTGRES_IMAGE=life-dashboard-postgres:17-[0-9a-f]{16}$ &&
       ${entries[4]} =~ ^BACKEND_IMAGE_ID=sha256:[0-9a-f]{64}$ &&
       ${entries[5]} =~ ^FRONTEND_IMAGE_ID=sha256:[0-9a-f]{64}$ &&
       ${entries[6]} =~ ^POSTGRES_IMAGE_ID=sha256:[0-9a-f]{64}$ ]] || die 'Invalid release image references'
    images=("${entries[1]#*=}" "${entries[2]#*=}" "${entries[3]#*=}")
    image_ids=("${entries[4]#*=}" "${entries[5]#*=}" "${entries[6]#*=}")
}

verify_images() {
    local index actual
    for index in "${!images[@]}"; do
        if actual=$(docker image inspect --platform linux/amd64 --format '{{.Id}} {{.Os}}/{{.Architecture}}' "${images[index]}" 2>/dev/null); then
            [[ $actual == "${image_ids[index]} linux/amd64" ]] || die "Unexpected image ID or platform for ${images[index]}"
        elif [[ $1 == required ]]; then
            die "Missing release image: ${images[index]}"
        fi
    done
}

use_release() {
    local requested=$1
    valid_version "$requested" || die 'Invalid release version'
    release_env=$state_root/releases/$requested.env
    [[ -f $runtime_env ]] || die "Missing runtime settings: $runtime_env"
    [[ -f $release_env ]] || die "Release is not loaded: $requested"
    read_release "$release_env"
    [[ $requested == "$version" ]] || die 'Release manifest does not match its saved version'
    verify_images required
}

compose() {
    BACKEND_IMAGE=${images[0]} FRONTEND_IMAGE=${images[1]} POSTGRES_IMAGE=${images[2]} \
        docker compose --project-name "$project" --project-directory "$root" \
        --env-file "$runtime_env" --env-file "$release_env" -f "$root/compose.prod.yaml" "$@"
}

sql() {
    compose exec -T postgres sh -ec 'exec psql -X -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"
}

running() { [[ -n $(compose ps --status running -q "$1") ]]; }

cleanup() {
    local result=$?
    if [[ -n $database_container ]]; then
        docker exec "$database_container" rm -f -- "$container_archive" "$container_restore_script" || result=1
    fi
    if [[ -n $resume_backend ]]; then
        compose up -d --wait --wait-timeout 180 --no-build --pull never --no-deps --no-recreate backend || result=1
    fi
    if [[ -n $resume_frontend ]]; then
        compose up -d --wait --wait-timeout 60 --no-build --pull never --no-deps --no-recreate frontend || result=1
    fi
    if [[ -n $stage ]]; then rm -rf -- "$stage"; fi
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

load_release() {
    local bundle=$1 saved
    local -a checks=()
    mapfile -t checks < "$bundle/SHA256SUMS"
    [[ ${#checks[@]} == 2 && ${checks[0]%$'\r'} =~ ^[0-9a-f]{64}\ \ release\.env$ &&
       ${checks[1]%$'\r'} =~ ^[0-9a-f]{64}\ \ images\.tar\.gz$ ]] || die 'Invalid release checksum file'
    (cd -- "$bundle"; printf '%s\n' "${checks[0]%$'\r'}" "${checks[1]%$'\r'}" | sha256sum --check --strict)
    read_release "$bundle/release.env"
    saved=$state_root/releases/$version.env
    if [[ -e $saved ]]; then cmp -s -- "$bundle/release.env" "$saved" || die 'Version is already loaded with different images'; fi
    verify_images optional
    docker image load --input "$bundle/images.tar.gz"
    verify_images required
    stage=$(mktemp -d -- "$state/.stage.XXXXXXXX")
    cp -- "$bundle/release.env" "$stage/release.env"
    mv -f -- "$stage/release.env" "$saved"
    printf 'Loaded Life Dashboard release %s\n' "$version"
}

schema_fingerprint() {
    sql -c "SELECT md5(coalesce(string_agg(row_to_json(history)::text, '|' ORDER BY installed_rank), '')) FROM flyway_schema_history history"
}

check_covers() {
    local directory=$1 cover
    sql -c "SELECT DISTINCT substring(cover_url FROM length('/api/books/covers/') + 1) FROM content_items WHERE item_type = 'BOOK' AND cover_url LIKE '/api/books/covers/%'" > "$stage/cover-references"
    while IFS= read -r cover; do
        [[ $cover =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ && -f $directory/$cover ]] || die "Missing or invalid referenced cover: $cover"
    done < "$stage/cover-references"
}

prune_daily_backups() {
    local file
    local -a daily=()
    for file in "$archives"/daily-????-??-??.zip; do
        if [[ -f $file && ${file##*/} =~ ^daily-[0-9]{4}-[0-9]{2}-[0-9]{2}\.zip$ ]]; then daily+=("$file"); fi
    done
    ((${#daily[@]} <= 7)) || rm -- "${daily[@]:0:${#daily[@]}-7}"
}

create_backup() {
    local kind=$1 destination fingerprint
    [[ -s $state/current ]] || die 'There is no active release to back up'
    [[ ! -e $state/starting ]] || die 'Resolve the interrupted release before taking another backup'
    use_release "$(cat -- "$state/current")"
    mkdir -p -- "$archives"
    stage=$(mktemp -d -- "$state/.stage.XXXXXXXX")
    mkdir -- "$stage/book-covers"
    if running backend; then resume_backend=1; fi
    if running frontend; then resume_frontend=1; fi
    compose stop frontend backend
    database_container=$(compose ps -q postgres)
    compose exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --file="$1"
        pg_restore --list "$1" >/dev/null' sh "$container_archive"
    docker cp "$database_container:$container_archive" "$stage/database.dump"
    compose run --rm --no-deps -T --entrypoint tar backend -C "$covers" -cf - . > "$stage/book-covers.tar"
    tar -xf "$stage/book-covers.tar" -C "$stage/book-covers"
    check_covers "$stage/book-covers"
    python3 "$root/scripts/production/backup_archive.py" write "$stage" "$stage/complete.zip"
    if [[ $kind == daily ]]; then
        destination=$archives/daily-$(date -u +%F).zip
        mv -f -- "$stage/complete.zip" "$destination"
        prune_daily_backups
    else
        destination=$archives/pre-release.zip
        fingerprint=$(schema_fingerprint)
        [[ $fingerprint =~ ^[0-9a-f]{32}$ ]] || die 'Could not determine the Flyway schema fingerprint'
        printf '%s\n' "$version" "$fingerprint" "$(sha256sum < "$stage/complete.zip" | cut -d ' ' -f 1)" > "$stage/pre-release.info"
        mv -f -- "$stage/complete.zip" "$destination"
        mv -f -- "$stage/pre-release.info" "$state/pre-release.info"
        resume_backend=
        resume_frontend=
    fi
    printf 'Backup ready: %s\n' "$destination"
}

read_pre_release() {
    [[ -f $state/pre-release.info && -f $archives/pre-release.zip ]] || die 'Create a pre-release backup first'
    mapfile -t snapshot < "$state/pre-release.info"
    [[ ${#snapshot[@]} == 3 && ${snapshot[2]} == "$(sha256sum < "$archives/pre-release.zip" | cut -d ' ' -f 1)" ]] || die 'Invalid pre-release backup checksum'
}

activate() {
    local action=$1 target=$2 previous= current_postgres current_image
    if [[ -s $state/current ]]; then previous=$(cat -- "$state/current"); fi
    [[ ! -e $state/restoring ]] || die 'Complete or repeat the interrupted restore in an empty project before starting'
    if [[ $action == rollback ]]; then
        read_pre_release
        target=${snapshot[0]}
        use_release "$target"
        [[ ${snapshot[1]} == "$(schema_fingerprint)" ]] || die 'Schema changed. Restore the pre-release archive in a fresh production project.'
    else
        use_release "$target"
        if [[ -n $previous && $previous != "$version" ]]; then
            read_pre_release
            [[ ${snapshot[0]} == "$previous" ]] || die 'Create a pre-release backup of the current release'
            if running backend || running frontend; then die 'The application must remain stopped after the pre-release backup'; fi
        elif [[ -e $state/starting && -n $previous && $(cat -- "$state/starting") != "$version" ]]; then
            die 'Use rollback to return to the last release after an interrupted update';
        fi
    fi
    current_postgres=$(compose ps --all -q postgres)
    if [[ -n $current_postgres ]]; then
        current_image=$(docker inspect --format '{{.Image}}' "$current_postgres")
        current_image=$(docker image inspect --platform linux/amd64 --format '{{.Id}}' "$current_image")
        [[ $current_image == "${image_ids[2]}" ]] || die 'PostgreSQL image differs from the existing container. Schedule a separate database maintenance operation.'
    fi
    printf '%s\n' "$version" > "$state/starting"
    compose stop frontend backend
    if ! (compose up -d --wait --wait-timeout 120 --no-build --pull never postgres &&
          compose up -d --wait --wait-timeout 180 --no-build --pull never --no-deps backend &&
          compose up -d --wait --wait-timeout 60 --no-build --pull never --no-deps --force-recreate frontend); then
        compose stop frontend backend
        die 'Release did not become healthy. Check logs and roll back if the schema is unchanged.'
    fi
    mv -f -- "$state/starting" "$state/current"
    printf 'Life Dashboard is running release %s\n' "$version"
}

restore_empty() {
    local archive=$2
    [[ ! -e $state/current && ! -e $state/starting ]] || die 'Restore requires a fresh production project'
    use_release "$1"
    stage=$(mktemp -d -- "$state/.stage.XXXXXXXX")
    python3 "$root/scripts/production/backup_archive.py" extract "$archive" "$stage"
    compose up -d --wait --wait-timeout 120 --no-build --pull never postgres
    [[ $(sql -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'") == 0 ]] || die 'Restore requires an empty database'
    compose run --rm --no-deps -T --entrypoint sh backend -ec 'test -z "$(ls -A "$1")"' sh "$covers" || die 'Restore requires an empty covers volume'
    touch -- "$state/restoring"
    database_container=$(compose ps -q postgres)
    docker cp "$stage/database.dump" "$database_container:$container_archive"
    docker cp "$root/scripts/postgres/restore.sh" "$database_container:$container_restore_script"
    compose exec -T postgres sh "$container_restore_script" "$container_archive"
    check_covers "$stage/book-covers"
    tar -C "$stage/book-covers" -cf - . | compose run --rm --no-deps -T --entrypoint tar backend -C "$covers" -xf -
    rm -- "$state/restoring"
    printf 'Database and book covers restored in %s\n' "$project"
}

case ${1:-} in
    load) [[ $# == 2 ]] || die 'Usage: production.sh load BUNDLE'; load_release "$2" ;;
    start) [[ $# == 2 ]] || die 'Usage: production.sh start VERSION'; activate start "$2" ;;
    rollback) [[ $# == 1 ]] || die 'Usage: production.sh rollback'; activate rollback '' ;;
    backup) [[ $# == 2 && ( $2 == daily || $2 == pre-release ) ]] || die 'Usage: production.sh backup daily|pre-release'; create_backup "$2" ;;
    restore) [[ $# == 3 ]] || die 'Usage: production.sh restore VERSION BACKUP.zip'; restore_empty "$2" "$3" ;;
    status) [[ $# == 2 ]] || die 'Usage: production.sh status VERSION'; use_release "$2"; compose ps --all; df -h -- "$state" ;;
    *) die 'Usage: production.sh load|start|rollback|backup|restore|status' ;;
esac
