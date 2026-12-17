# Loaded by production.sh under the project operation lock.

restore_reserve=$((2 * 1024 ** 3))
restore_headroom=$((128 * 1024 ** 2))
pg_data_path=/var/lib/postgresql/data
restore_label=com.life-dashboard.restore-slot

read_migration() {
    local -a info
    [[ -f $migration/info ]] || die 'No data migration is recorded'
    mapfile -t info < "$migration/info"
    [[ ${#info[@]} == 3 && -s $state/current && ${info[0]} == "$(cat -- "$state/current")" ]] ||
        die 'Invalid data migration release'
    old_slot=${info[1]}
    new_slot=${info[2]}
    valid_data_slot "$old_slot" && valid_data_slot "$new_slot" &&
        [[ $new_slot != base && $old_slot != "$new_slot" && ( $data_slot == "$old_slot" || $data_slot == "$new_slot" ) ]] ||
        die 'Invalid data migration volumes'
    phase=$(cat -- "$migration/phase")
    case $phase in
        preparing|switching|rolling-back|ready|accepting) ;;
        *) die 'Invalid data migration phase' ;;
    esac
    helper=$project-$new_slot-db
    use_release "${info[0]}"
}

write_phase() {
    printf '%s\n' "$1" > "$migration/phase.new"
    mv -Tf -- "$migration/phase.new" "$migration/phase"
    sync -f -- "$migration"
}

select_data_slot() {
    printf '%s\n' "$1" > "$migration/slot.new"
    mv -Tf -- "$migration/slot.new" "$state/data-slot"
    sync -f -- "$state"
    data_slot=$1
}

check_data_volumes() {
    docker volume inspect "$(volume_name "$1" postgres_data)" "$(volume_name "$1" book_covers)" >/dev/null
}

remove_data_volumes() {
    [[ $1 != "$data_slot" ]] || die 'Cannot remove the selected data volumes'
    local listed name
    listed=$(docker volume ls --format '{{.Name}}')
    for name in "$(volume_name "$1" postgres_data)" "$(volume_name "$1" book_covers)"; do
        if grep -Fxq -- "$name" <<<"$listed"; then docker volume rm "$name" >/dev/null; fi
    done
}

remove_migration_postgres() {
    local ids
    ids=$(docker ps -aq --filter "label=com.docker.compose.project=$project" \
        --filter "label=$restore_label=$new_slot" --filter "name=^/$helper$")
    if [[ -n $ids ]]; then docker rm -f "$ids" >/dev/null; fi
}

migration_space() {
    local extra=$1 quiet=${2:-} host_kib db_kib covers_kib required available
    host_kib=$(df -Pk -- "$state" | awk 'END {print $4}') || return 1
    db_kib=$(compose exec -T postgres df -Pk "$pg_data_path" | awk 'END {print $4}') || return 1
    covers_kib=$(compose exec -T backend df -Pk "$covers" | awk 'END {print $4}') || return 1
    required=$(((restore_reserve + extra + 1023) / 1024))
    for available in "$host_kib" "$db_kib" "$covers_kib"; do
        if [[ ! $available =~ ^[0-9]+$ ]] || (( available < required )); then
            printf 'Insufficient free space: need %s KiB on each checked filesystem (host=%s, PostgreSQL=%s, covers=%s)\n' \
                "$required" "$host_kib" "$db_kib" "$covers_kib" >&2
            return 1
        fi
    done
    if [[ -z $quiet ]]; then printf 'Disk budget checked: %s MiB required including the 2 GiB reserve\n' "$((required / 1024))"; fi
}

require_healthy_data_stack() {
    local service id
    for service in postgres backend frontend; do
        id=$(compose ps --status running -q "$service")
        [[ -n $id && $(docker inspect --format '{{.State.Health.Status}}' "$id") == healthy ]] ||
            die "Production $service must be healthy"
    done
}

candidate_exec() { docker exec -i "$helper" "$@"; }

candidate_sql() {
    candidate_exec sh -ec 'exec psql -X -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"
}

schema_history() {
    "$@" -c "SELECT sha256(convert_to(coalesce(string_agg(jsonb_build_array(version, type, script, checksum, success)::text, '|' ORDER BY installed_rank), ''), 'UTF8')) FROM flyway_schema_history"
}

schema_dump() {
    local database=$1
    shift
    "$@" sh -ec 'exec pg_dump --schema-only --no-owner --no-privileges -U "$POSTGRES_USER" -d "${1:-$POSTGRES_DB}"' sh "$database"
}

schema_definition() {
    schema_dump "$1" candidate_exec |
        sed -E '/^\\(un)?restrict[[:space:]]/d' | sha256sum | cut -d ' ' -f 1
}

restore_candidate() {
    local import_dir=$1 attempt worker
    docker volume create --label "$restore_label=$new_slot" "$(volume_name "$new_slot" postgres_data)" >/dev/null
    docker volume create --label "$restore_label=$new_slot" "$(volume_name "$new_slot" book_covers)" >/dev/null
    data_slot=$new_slot compose run --rm -d --no-deps --pull never --name "$helper" \
        --label "$restore_label=$new_slot" postgres >/dev/null
    for ((attempt=0; attempt<60; attempt++)); do
        if candidate_exec sh -ec 'pg_isready -q -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; then break; fi
        sleep 1
    done
    (( attempt < 60 )) || die 'Temporary PostgreSQL did not become ready'

    docker cp "$import_dir/database.dump" "$helper:$container_archive"
    docker cp "$root/scripts/postgres/restore.sh" "$helper:$container_restore_script"
    candidate_exec sh "$container_restore_script" "$container_archive" &
    worker=$!
    while kill -0 "$worker" 2>/dev/null; do
        if ! migration_space "$restore_headroom" quiet; then
            remove_migration_postgres
            wait "$worker" || true
            die 'Stopped temporary PostgreSQL to protect the disk reserve'
        fi
        sleep 1
    done
    wait "$worker"

    local active_history restored_history active_schema restored_schema reference_db=ld_migration_reference
    active_history=$(schema_history sql)
    restored_history=$(schema_history candidate_sql)
    [[ $active_history == "$restored_history" ]] || die 'Incompatible schema: Flyway history differs from the active release'

    # Parse the reference DDL in the same PostgreSQL instance. Replaying a dump
    # can change how equivalent casts in CHECK constraints are printed.
    candidate_exec sh -ec 'exec createdb -U "$POSTGRES_USER" "$1"' sh "$reference_db"
    schema_dump '' compose exec -T postgres |
        candidate_exec sh -ec 'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1"' sh "$reference_db" >/dev/null
    active_schema=$(schema_definition "$reference_db")
    restored_schema=$(schema_definition '')
    [[ $active_schema == "$restored_schema" ]] || die 'Incompatible schema: PostgreSQL structure differs from the active release'
    candidate_exec sh -ec 'exec dropdb -U "$POSTGRES_USER" "$1"' sh "$reference_db"
    check_covers "$import_dir/book-covers" candidate_sql
    tar -C "$import_dir/book-covers" -cf - . |
        data_slot=$new_slot compose run --rm --no-deps -T --pull never --entrypoint tar backend -C "$covers" -xf -
    migration_space "$restore_headroom"
    remove_migration_postgres
}

replace_data() {
    local archive=$1 dump_bytes cover_bytes sql_bytes db_bytes old_covers_kib snapshot_budget record
    [[ -s $state/current && ! -e $state/starting && ! -e $state/restoring && ! -e $migration ]] ||
        die 'A healthy active release with no pending update or restore is required'
    [[ -r $archive && -f $archive ]] || die 'Backup ZIP must be a readable regular file'
    use_release "$(cat -- "$state/current")"
    check_postgres_image
    check_data_volumes "$data_slot"
    require_healthy_data_stack
    if [[ -f $vpn_env ]]; then vpn_start_allowed || die 'VPN prerequisites failed'; fi

    read -r dump_bytes cover_bytes < <(python3 "$root/scripts/production/backup_archive.py" size "$archive") ||
        die 'Could not read the backup ZIP sizes'
    [[ $dump_bytes =~ ^[1-9][0-9]{0,11}$ && $cover_bytes =~ ^[0-9]{1,12}$ ]] || die 'Invalid backup sizes'
    migration_space "$((dump_bytes + cover_bytes + restore_headroom))"

    record=$(mktemp -d -- "$state/.data-migration.XXXXXXXX")
    printf '%s\n' "$version" "$data_slot" "restore-${record##*.}" > "$record/info"
    printf '%s\n' preparing > "$record/phase"
    mv -T -- "$record" "$migration"
    sync -f -- "$state"
    recover_data=1
    read_migration
    mkdir -- "$migration/incoming"
    python3 "$root/scripts/production/backup_archive.py" extract "$archive" "$migration/incoming"
    sql_bytes=$(compose exec -T postgres pg_restore --file=- < "$migration/incoming/database.dump" | wc -c)
    [[ $sql_bytes =~ ^[1-9][0-9]{0,11}$ ]] || die 'Invalid or empty PostgreSQL dump'
    db_bytes=$(sql -c 'SELECT pg_database_size(current_database())')
    old_covers_kib=$(compose exec -T backend du -sk "$covers" | awk 'NR == 1 {print $1}')
    [[ $db_bytes =~ ^[0-9]+$ && $old_covers_kib =~ ^[0-9]+$ ]] || die 'Could not measure the current data'
    snapshot_budget=$((3 * (db_bytes + old_covers_kib * 1024) + restore_headroom))
    migration_space "$((6 * sql_bytes + dump_bytes + 2 * cover_bytes + snapshot_budget + restore_headroom))"

    restore_candidate "$migration/incoming"
    rm -rf -- "$migration/incoming"
    migration_space "$snapshot_budget"

    # From here, interrupted operations must restart the original pair before it can serve traffic.
    write_phase switching
    create_backup migration
    docker exec "$database_container" rm -f -- "$container_archive"
    database_container=
    rm -rf -- "$stage"
    stage=
    compose stop frontend backend postgres
    select_data_slot "$new_slot"
    start_release_services || die 'Restored application did not become healthy'
    write_phase ready
    recover_data=
    printf 'Replacement is healthy. Validate it, then use data-accept --confirm %s or data-rollback --confirm %s.\n' "$project" "$project"
}

data_rollback() {
    read_migration
    [[ $phase != accepting ]] || die 'Old data retirement has started. Retry data-accept or use the verified ZIP in a fresh project.'
    check_data_volumes "$old_slot"
    remove_migration_postgres
    if [[ $phase != preparing ]] || ! running postgres || ! running backend || ! running frontend; then
        write_phase rolling-back
        compose stop frontend backend postgres
        select_data_slot "$old_slot"
        if ! start_release_services; then
            compose stop frontend backend
            die 'Original data is selected. Fix startup and retry data-rollback.'
        fi
    fi
    remove_data_volumes "$new_slot"
    rm -rf -- "$migration"
    printf 'Original production data is active in %s\n' "$project"
}

data_accept() {
    read_migration
    [[ $data_slot == "$new_slot" && ( $phase == ready || $phase == accepting ) ]] || die 'The replacement is not ready for acceptance'
    check_data_volumes "$new_slot"
    require_healthy_data_stack
    if [[ -f $vpn_env ]]; then vpn_start_allowed || die 'VPN prerequisites failed'; fi
    python3 "$root/scripts/production/backup_archive.py" verify "$archives/pre-data-restore.zip"
    write_phase accepting
    remove_data_volumes "$old_slot"
    rm -rf -- "$migration"
    printf 'Accepted replacement in %s. The verified pre-migration ZIP is retained.\n' "$project"
}

migration_command() {
    case "$1" in
        replace-data)
            [[ $# == 4 && $3 == --confirm && $4 == "$project" ]] ||
                die "Usage: production.sh replace-data BACKUP.zip --confirm $project"
            replace_data "$2"
            ;;
        data-rollback|data-accept)
            [[ $# == 3 && $2 == --confirm && $3 == "$project" ]] ||
                die "Usage: production.sh $1 --confirm $project"
            if [[ $1 == data-rollback ]]; then data_rollback; else data_accept; fi
            ;;
    esac
}
