#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
account=ld-backup
chroot=/var/lib/life-dashboard-backup
key_dir=/etc/ssh/authorized_keys
key_file=$key_dir/$account
config=/etc/ssh/sshd_config.d/90-life-dashboard-backup.conf
template=$root/docker/ssh/life-dashboard-backup.conf
sshd=/usr/sbin/sshd

die() { printf '%s\n' "$*" >&2; exit 1; }

(( EUID == 0 )) || die 'Run setup-backup-sftp.sh as root'
case $#:${1:-} in
    0:|1:--revoke|2:--key) ;;
    *) die 'Usage: setup-backup-sftp.sh [--key PUBLIC_KEY.pub | --revoke]' ;;
esac
action=${1:-keep}
exec 8>/run/life-dashboard-backup-setup.lock
flock -w 10 8 || die 'Another SFTP setup is in progress'

safe_directory() {
    local permissions
    [[ -d $1 && ! -L $1 ]] || die "Expected a real directory: $1"
    permissions=$(stat -c '%u %a' -- "$1")
    [[ $permissions =~ ^0\ ([0-7]{3,4})$ ]] && (( (8#${BASH_REMATCH[1]} & 022) == 0 )) ||
        die "Directory must be owned by root and protected from other writers: $1"
}

for directory in /etc/ssh /etc/ssh/sshd_config.d /var /var/lib; do safe_directory "$directory"; done
for file in "$key_file" "$config"; do
    [[ ! -L $file && ( ! -e $file || -f $file ) ]] || die "Expected a regular file: $file"
done
[[ -r $template ]] || die "Missing SSH template: $template"
"$sshd" -t

work=$(mktemp -d)
temporary=
added_config=
changed_key=
reload_attempted=
cleanup() {
    local result=$?
    if (( result != 0 )); then
        if [[ -n $changed_key ]]; then
            if [[ -f $work/previous-key ]]; then
                atomic_install "$work/previous-key" "$key_file" || echo 'Could not restore the previous authorized key' >&2
            else
                rm -f -- "$key_file"
            fi
        fi
        if [[ -n $added_config ]]; then rm -f -- "$config"; fi
        if [[ -n $reload_attempted ]]; then
            "$sshd" -t && systemctl reload ssh.service || echo 'Restoring the previous SSH configuration requires attention' >&2
        fi
    fi
    if [[ -n $temporary ]]; then rm -f -- "$temporary"; fi
    rm -rf -- "$work"
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

atomic_install() {
    temporary=$(mktemp -- "$(dirname -- "$2")/.ld-backup.XXXXXXXX") || return 1
    install -o root -g root -m 0644 -- "$1" "$temporary" &&
        mv -Tf -- "$temporary" "$2" || return 1
    temporary=
}

validate_public_key() {
    local prefix=$1 line
    local -a lines
    mapfile -t lines < "$2"
    [[ ${#lines[@]} == 1 ]] || die 'Expected exactly one Ed25519 public key'
    line=${lines[0]%$'\r'}
    [[ $line =~ ^${prefix}ssh-ed25519[[:blank:]]+([A-Za-z0-9+/]+={0,2})([[:blank:]].*)?$ ]] ||
        die 'Invalid Ed25519 public key or missing restrict option'
    printf 'ssh-ed25519 %s\n' "${BASH_REMATCH[1]}" > "$work/plain-key"
    ssh-keygen -l -f "$work/plain-key" >/dev/null || die 'Invalid Ed25519 key data'
    printf 'restrict %s\n' "$(cat -- "$work/plain-key")" > "$work/authorized-key"
}

if [[ $action == --revoke ]]; then
    getent passwd "$account" >/dev/null || die 'SFTP account does not exist'
    : > "$work/authorized-key"
elif [[ $action == --key ]]; then
    [[ -f $2 ]] || die 'Public key file is missing'
    validate_public_key '' "$2"
elif [[ -f $key_file ]]; then
    if [[ -s $key_file ]]; then
        validate_public_key 'restrict[[:blank:]]+' "$key_file"
    fi
    # Keep the existing key exactly as installed, including its comment.
    cp -- "$key_file" "$work/authorized-key"
else
    die 'Supply the backup public key with --key'
fi

if ! getent group "$account" >/dev/null; then groupadd --system "$account"; fi
if ! getent passwd "$account" >/dev/null; then
    useradd --system --no-create-home --gid "$account" --home-dir "$chroot" --shell /usr/sbin/nologin "$account"
fi
IFS=: read -r _ _ uid _ _ home shell < <(getent passwd "$account")
[[ $uid != 0 && $home == "$chroot" && $shell == /usr/sbin/nologin && $(id -Gn "$account") == "$account" ]] ||
    die 'Existing ld-backup account has an unexpected home, shell or group membership'

for directory in "$chroot" "$chroot/backups" "$key_dir"; do
    [[ ! -L $directory ]] || die "Expected a real directory: $directory"
done
install -d -o root -g root -m 0755 -- "$chroot"
install -d -o root -g "$account" -m 0750 -- "$chroot/backups"
if [[ ! -e $key_dir ]]; then install -d -o root -g root -m 0755 -- "$key_dir"; fi
safe_directory "$key_dir"
setpriv --reuid "$uid" --regid "$(id -g "$account")" --clear-groups test -x "$key_dir" ||
    die 'The ld-backup account cannot traverse its authorized keys directory'

effective() { "$sshd" -T -C "user=$1,host=localhost,addr=127.0.0.1"; }

has_restrictions() {
    local requirement
    while IFS= read -r requirement; do
        grep -Fxq -- "$requirement" <<<"$1" || return 1
    done <<'RESTRICTIONS'
authorizedkeysfile /etc/ssh/authorized_keys/%u
authorizedkeyscommand none
trustedusercakeys none
pubkeyauthentication yes
authenticationmethods publickey
passwordauthentication no
kbdinteractiveauthentication no
chrootdirectory /var/lib/life-dashboard-backup
forcecommand internal-sftp -R -d /backups
disableforwarding yes
permittty no
permituserrc no
RESTRICTIONS
}

root_before=$(effective root)
backup_before=$(effective "$account")
if ! has_restrictions "$backup_before"; then
    [[ $action != --revoke ]] || die 'Existing SFTP restrictions did not pass validation'
    [[ ! -e $config ]] || die "Existing SSH drop-in did not pass validation: $config"
    grep -Fxq 'forcecommand none' <<<"$backup_before" &&
        grep -Fxq 'chrootdirectory none' <<<"$backup_before" ||
        die 'An existing SFTP configuration differs from the expected restrictions. Review it before rerunning.'
    added_config=1
    atomic_install "$template" "$config"
fi

"$sshd" -t
[[ $(effective root) == "$root_before" ]] || die 'The effective root SSH configuration changed'
backup_after=$(effective "$account")
has_restrictions "$backup_after" || die 'The effective ld-backup SSH restrictions did not pass validation'

if [[ -n $added_config ]]; then
    reload_attempted=1
    systemctl reload ssh.service
fi
if [[ ! -f $key_file || $(stat -c '%u:%g:%a' -- "$key_file") != 0:0:644 ]] ||
    ! cmp -s -- "$work/authorized-key" "$key_file"; then
    if [[ -f $key_file ]]; then cp -- "$key_file" "$work/previous-key"; fi
    changed_key=1
    atomic_install "$work/authorized-key" "$key_file"
fi
printf 'Read-only SFTP verified for %s (%s)\n' "$account" "$action"
