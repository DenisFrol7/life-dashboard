#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
project=${LD_PROJECT_NAME:-life-dashboard-prod}
runtime_env=${LD_RUNTIME_ENV:-$root/.env.prod}
vpn_env=${LD_VPN_ENV:-$root/.env.vpn}
state_root=${LD_STATE_DIR:-$root/.production}
state=$state_root/$project
archives=$state/backups
migration=$state/data-migration
recover_data=
vpn_gate_dir=/run/life-dashboard-vpn/$project
firewall_hook=/etc/life-dashboard/vpn-firewall
launch_permit=$vpn_gate_dir/launch-until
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
if ! flock -n 9; then
    case ${1:-} in
        vpn-reconcile) exit 0 ;;
        backup|publish-backups)
            lock_wait=${LD_BACKUP_LOCK_TIMEOUT:-120}
            [[ $lock_wait =~ ^[1-9][0-9]{0,2}$ ]] && (( lock_wait <= 900 )) ||
                die 'LD_BACKUP_LOCK_TIMEOUT must be between 1 and 900 seconds'
            printf 'Waiting up to %ss for the Life Dashboard production lock (%s)\n' "$lock_wait" "$1" >&2
            if flock -w "$lock_wait" -E 75 9; then
                printf 'Acquired the Life Dashboard production lock (%s)\n' "$1" >&2
            elif [[ $? == 75 ]]; then
                die "Timed out after ${lock_wait}s waiting for the Life Dashboard production lock ($1)"
            else
                die "Could not acquire the Life Dashboard production lock ($1)"
            fi
            ;;
        *) die 'Another Life Dashboard production operation is running' ;;
    esac
fi

valid_data_slot() { [[ $1 == base || $1 =~ ^restore-[a-zA-Z0-9]{8}$ ]]; }
data_slot=base
if [[ -f $state/data-slot ]]; then
    data_slot=$(cat -- "$state/data-slot")
    valid_data_slot "$data_slot" || die 'Invalid production data slot'
fi

data_pending() {
    [[ -e $migration ]] || return 1
    case $(cat -- "$migration/phase" 2>/dev/null) in ready|accepting) return 1 ;; esac
}

volume_name() {
    if [[ $1 == base ]]; then printf '%s_%s' "$project" "$2"
    else printf '%s_%s_%s' "$project" "$1" "$2"
    fi
}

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
    local -a config=(--env-file "$runtime_env" --env-file "$release_env" -f "$root/compose.prod.yaml")
    if [[ -f $vpn_env ]]; then
        config+=(--env-file "$vpn_env" -f "$root/compose.vpn.yaml")
    fi
    if [[ $data_slot != base ]]; then config+=(-f "$root/compose.data.yaml"); fi
    LD_POSTGRES_VOLUME=$(volume_name "$data_slot" postgres_data) LD_COVERS_VOLUME=$(volume_name "$data_slot" book_covers) \
        BACKEND_IMAGE=${images[0]} FRONTEND_IMAGE=${images[1]} POSTGRES_IMAGE=${images[2]} \
        LD_VPN_GATE_DIR=$vpn_gate_dir docker compose --project-name "$project" --project-directory "$root" "${config[@]}" "$@"
}

sql() {
    compose exec -T postgres sh -ec 'exec psql -X -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"
}

running() { [[ -n $(compose ps --status running -q "$1") ]]; }

firewall_hook_is_safe() {
    local permissions
    [[ -f $firewall_hook && -x $firewall_hook && ! -L $firewall_hook ]] || return 1
    permissions=$(stat -c '%u %a' -- "$firewall_hook") || return 1
    [[ $permissions =~ ^0\ ([0-7]{3,4})$ ]] && (( (8#${BASH_REMATCH[1]} & 022) == 0 ))
}

vpn_ready() {
    vpn_available && LD_PROJECT_NAME=$project "$firewall_hook" check
}

vpn_available() {
    if ! ip -o -4 addr show dev amn0 up | grep -F ' inet 172.29.172.1/24 ' >/dev/null; then
        printf '%s\n' 'VPN interface amn0 is missing, down or has no 172.29.172.1/24 address' >&2
        return 1
    fi
    if ! docker inspect --type container --format '{{if .State.Running}}{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}{{end}}' amnezia-awg2 |
        grep -Fx '172.29.172.2' >/dev/null; then
        printf '%s\n' 'AmneziaWG is unavailable at 172.29.172.2' >&2
        return 1
    fi
    if ! firewall_hook_is_safe; then
        printf '%s\n' 'An approved, root-owned Life Dashboard VPN firewall hook is required' >&2
        return 1
    fi
}

vpn_frontend_ids() {
    docker ps -q --filter "label=com.docker.compose.project=$project" \
        --filter 'label=com.docker.compose.service=frontend' --filter 'label=com.life-dashboard.vpn-frontend=true'
}

stop_vpn_frontend() {
    local ids id remaining
    rm -f -- "$launch_permit" || return 1
    ids=$(vpn_frontend_ids) || return 1
    while IFS= read -r id; do
        if [[ -n $id ]]; then
            docker update --restart no "$id" >/dev/null && docker stop "$id" || return 1
        fi
    done <<< "$ids"
    remaining=$(vpn_frontend_ids) || return 1
    [[ -z $remaining ]]
}

vpn_start_allowed() {
    if [[ -e $state/vpn-disabled ]] || ! vpn_ready; then
        stop_vpn_frontend || printf '%s\n' 'Could not stop the VPN frontend' >&2
        return 1
    fi
}

start_frontend() {
    local result=0 ready_file frontend_id frontend_config
    if [[ -f $vpn_env ]]; then
        vpn_start_allowed || return 1
        # Docker validates bind sources even when creating a stopped container.
        install -d -m 0700 -- "$vpn_gate_dir" || return 1
        rm -f -- "$launch_permit" || return 1
        compose up --no-start --no-deps --no-build --pull never "$@" frontend || return 1
        frontend_id=$(compose ps --all -q frontend) || return 1
        frontend_config=$(docker inspect --type container --format '{{.HostConfig.RestartPolicy.Name}} {{json .HostConfig.PortBindings}}' "$frontend_id") ||
            return 1
        if [[ $frontend_config != 'no {"443/tcp":[{"HostIp":"172.29.172.1","HostPort":"443"}]}' ]]; then
            stop_vpn_frontend || true
            printf '%s\n' 'HTTPS container must publish only 172.29.172.1:443/TCP and use restart: no' >&2
            return 1
        fi
        vpn_start_allowed || return 1
        ready_file=$(mktemp -- "$vpn_gate_dir/.launch.XXXXXXXX") || return 1
        if ! printf '%s\n' "$(( $(date +%s) + 90 ))" > "$ready_file" || ! mv -f -- "$ready_file" "$launch_permit"; then
            rm -f -- "$ready_file"
            return 1
        fi
        set -- --no-recreate
    fi
    compose up -d --wait --wait-timeout 60 --no-build --pull never --no-deps "$@" frontend || result=$?
    if [[ -f $vpn_env ]]; then
        rm -f -- "$launch_permit" || result=1
        if (( result != 0 )); then stop_vpn_frontend || return 1; fi
    fi
    return "$result"
}

reconcile_vpn() {
    local backend_id
    if [[ ! -f $vpn_env || -e $state/vpn-disabled || -e $state/starting || -e $state/restoring ]]; then
        stop_vpn_frontend
        return
    fi
    if data_pending; then
        stop_vpn_frontend
        return
    fi
    if [[ ! -s $state/current ]]; then
        stop_vpn_frontend
        return
    fi
    if ! vpn_available; then
        stop_vpn_frontend || printf '%s\n' 'Could not stop the VPN frontend' >&2
        return 1
    fi
    if ! LD_PROJECT_NAME=$project "$firewall_hook" check; then
        stop_vpn_frontend || return 1
        LD_PROJECT_NAME=$project "$firewall_hook" apply || return 1
    fi
    vpn_start_allowed || return 1
    use_release "$(cat -- "$state/current")"
    backend_id=$(compose ps --status running -q backend)
    if [[ -z $backend_id || $(docker inspect --format '{{.State.Health.Status}}' "$backend_id") != healthy ]]; then
        stop_vpn_frontend
    elif ! running frontend; then
        start_frontend --no-recreate
    fi
}

disable_vpn() {
    touch -- "$state/vpn-disabled"
    stop_vpn_frontend || die 'HTTPS must be stopped before rolling back its firewall rules'
    firewall_hook_is_safe || die 'HTTPS stopped. No approved firewall hook was found for rollback.'
    LD_PROJECT_NAME=$project "$firewall_hook" remove
    printf '%s\n' 'VPN HTTPS disabled and its firewall rollback hook completed'
}

reload_vpn() {
    [[ -f $vpn_env && -s $state/current && ! -e $state/starting ]] || die 'No active VPN release to reload'
    if data_pending; then die 'Resolve the interrupted data migration before reloading HTTPS'; fi
    vpn_start_allowed || die 'VPN prerequisites failed'
    use_release "$(cat -- "$state/current")"
    [[ -n $(vpn_frontend_ids) ]] || die 'VPN frontend is not running'
    compose exec -T frontend nginx -t
    compose exec -T frontend nginx -s reload
}

cleanup() {
    local result=$?
    if [[ -n $database_container ]]; then
        docker exec "$database_container" rm -f -- "$container_archive" "$container_restore_script" || result=1
    fi
    if [[ -n $resume_backend ]]; then
        compose up -d --wait --wait-timeout 180 --no-build --pull never --no-deps --no-recreate backend || result=1
    fi
    if [[ -n $resume_frontend ]]; then
        start_frontend --no-recreate || result=1
    fi
    if [[ -n $stage ]]; then rm -rf -- "$stage"; fi
    if (( result != 0 )) && [[ -n $recover_data ]]; then
        set +e
        (trap - EXIT INT TERM; set -e; data_rollback)
        if (( $? != 0 )); then
            printf '%s\n' 'Automatic recovery did not finish. Check the error and run data-rollback.' >&2
        fi
    fi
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
    shift
    "$@" -c "SELECT DISTINCT substring(cover_url FROM length('/api/books/covers/') + 1) FROM content_items WHERE item_type = 'BOOK' AND cover_url LIKE '/api/books/covers/%'" > "$directory/../cover-references"
    while IFS= read -r cover; do
        [[ $cover =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ && -f $directory/$cover ]] || die "Missing or invalid referenced cover: $cover"
    done < "$directory/../cover-references"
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
    [[ $kind == migration || ! -e $migration ]] || die 'Finish or roll back the data migration before backing up'
    use_release "$(cat -- "$state/current")"
    mkdir -p -- "$archives"
    if [[ $kind == migration ]]; then
        stage=$migration/snapshot-work
        mkdir -- "$stage"
    else
        stage=$(mktemp -d -- "$state/.stage.XXXXXXXX")
        if running backend; then resume_backend=1; fi
        if running frontend; then resume_frontend=1; fi
    fi
    mkdir -- "$stage/book-covers"
    compose stop frontend backend
    database_container=$(compose ps -q postgres)
    compose exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --file="$1"
        pg_restore --list "$1" >/dev/null' sh "$container_archive"
    docker cp "$database_container:$container_archive" "$stage/database.dump"
    compose run --rm --no-deps -T --entrypoint tar backend -C "$covers" -cf - . > "$stage/book-covers.tar"
    tar -xf "$stage/book-covers.tar" -C "$stage/book-covers"
    check_covers "$stage/book-covers" sql
    python3 "$root/scripts/production/backup_archive.py" write "$stage" "$stage/complete.zip"
    if [[ $kind == daily ]]; then
        destination=$archives/daily-$(date -u +%F).zip
        mv -f -- "$stage/complete.zip" "$destination"
        prune_daily_backups
    elif [[ $kind == migration ]]; then
        destination=$archives/pre-data-restore.zip
        python3 "$root/scripts/production/backup_archive.py" verify "$stage/complete.zip"
        mv -f -- "$stage/complete.zip" "$destination"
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

check_postgres_image() {
    local current_postgres current_image
    current_postgres=$(compose ps --all -q postgres)
    if [[ -n $current_postgres ]]; then
        current_image=$(docker inspect --format '{{.Image}}' "$current_postgres")
        current_image=$(docker image inspect --platform linux/amd64 --format '{{.Id}}' "$current_image")
        [[ $current_image == "${image_ids[2]}" ]] || die 'PostgreSQL image differs from the existing container. Schedule a separate database maintenance operation.'
    fi
}

start_release_services() {
    compose up -d --wait --wait-timeout 120 --no-build --pull never postgres &&
        compose up -d --wait --wait-timeout 180 --no-build --pull never --no-deps backend &&
        start_frontend --force-recreate
}

activate() {
    local action=$1 target=$2 previous=
    if [[ -s $state/current ]]; then previous=$(cat -- "$state/current"); fi
    [[ ! -e $state/restoring ]] || die 'Complete or repeat the interrupted restore in an empty project before starting'
    [[ ! -e $migration ]] || die 'Finish or roll back the data migration before starting a release'
    if [[ -f $vpn_env ]]; then vpn_start_allowed || die 'VPN prerequisites failed'; fi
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
    check_postgres_image
    printf '%s\n' "$version" > "$state/starting"
    compose stop frontend backend
    if ! start_release_services; then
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
    check_covers "$stage/book-covers" sql
    tar -C "$stage/book-covers" -cf - . | compose run --rm --no-deps -T --entrypoint tar backend -C "$covers" -xf -
    rm -- "$state/restoring"
    printf 'Database and book covers restored in %s\n' "$project"
}

case ${1:-} in
    load) [[ $# == 2 ]] || die 'Usage: production.sh load BUNDLE'; load_release "$2" ;;
    start) [[ $# == 2 ]] || die 'Usage: production.sh start VERSION'; activate start "$2" ;;
    rollback) [[ $# == 1 ]] || die 'Usage: production.sh rollback'; activate rollback '' ;;
    backup) [[ $# == 2 && ( $2 == daily || $2 == pre-release ) ]] || die 'Usage: production.sh backup daily|pre-release'; create_backup "$2" ;;
    publish-backups)
        [[ $# == 1 ]] || die 'Usage: production.sh publish-backups'
        [[ ! -e $migration ]] || die 'Finish or roll back the data migration before publishing backups'
        python3 -B "$root/scripts/production/publish_backups.py" "$archives" /var/lib/life-dashboard-backup/backups
        ;;
    restore) [[ $# == 3 ]] || die 'Usage: production.sh restore VERSION BACKUP.zip'; restore_empty "$2" "$3" ;;
    replace-data|data-rollback|data-accept)
        source "$root/scripts/production/data_migration.sh"
        migration_command "$@"
        ;;
    status) [[ $# == 2 ]] || die 'Usage: production.sh status VERSION'; use_release "$2"; compose ps --all; df -h -- "$state" ;;
    vpn-check) [[ $# == 1 ]] || die 'Usage: production.sh vpn-check'; vpn_ready ;;
    vpn-reconcile) [[ $# == 1 ]] || die 'Usage: production.sh vpn-reconcile'; reconcile_vpn ;;
    vpn-disable) [[ $# == 1 ]] || die 'Usage: production.sh vpn-disable'; disable_vpn ;;
    vpn-enable)
        [[ $# == 1 && -f $vpn_env ]] || die 'Usage: production.sh vpn-enable (requires .env.vpn)'
        vpn_ready || die 'VPN prerequisites failed'
        rm -f -- "$state/vpn-disabled"
        ;;
    vpn-reload) [[ $# == 1 ]] || die 'Usage: production.sh vpn-reload'; reload_vpn ;;
    *) die 'Usage: production.sh load|start|rollback|backup|publish-backups|restore|replace-data|data-rollback|data-accept|status|vpn-check|vpn-reconcile|vpn-enable|vpn-disable|vpn-reload' ;;
esac
