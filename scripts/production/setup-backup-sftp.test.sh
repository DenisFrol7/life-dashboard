#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
unshare --net --mount --propagation private --pid --fork --mount-proc bash -s -- "$root" <<'ISOLATED'
set -euo pipefail
root=$1
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT

# Test account files and SSH configuration never go to the workstation's /etc.
mkdir -p "$fixture"/{etc/ssh/sshd_config.d,bin}
printf 'root:x:0:0:root:/root:/bin/bash\nsshd:x:90:90::/run/sshd:/usr/sbin/nologin\n_sshd:x:91:90::/run/sshd:/usr/sbin/nologin\n' >"$fixture/etc/passwd"
printf 'root:x:0:\nsshd:x:90:\n' >"$fixture/etc/group"
printf 'root:*:1:0:99999:7:::\n' >"$fixture/etc/shadow"
printf 'root:*::\n' >"$fixture/etc/gshadow"
cp /etc/login.defs "$fixture/etc/login.defs"
chmod 0600 "$fixture/etc/shadow" "$fixture/etc/gshadow"

# Optional unpacked OpenSSH server package for machines without sshd installed.
if [[ -n ${LD_TEST_SSHD_ROOT:-} ]]; then
    mkdir -p "$fixture/sbin"
    cp /usr/sbin/{ip,nologin,useradd,groupadd} "$fixture/sbin/"
    cp "$LD_TEST_SSHD_ROOT/usr/sbin/sshd" "$fixture/sbin/"
    mount --bind "$fixture/sbin" /usr/sbin
    if [[ -d $LD_TEST_SSHD_ROOT/usr/lib/openssh ]]; then
        mount --bind "$LD_TEST_SSHD_ROOT/usr/lib/openssh" /usr/lib/openssh
    fi
fi

mount --bind "$fixture/etc" /etc
mount -t tmpfs tmpfs /run
mount -t tmpfs -o mode=0755 tmpfs /var/lib
mkdir /run/sshd
ip link set lo up

for key in host old new; do ssh-keygen -q -t ed25519 -N '' -f "$fixture/$key"; done
install -m 0600 "$fixture/host" /etc/ssh/ssh_host_ed25519_key
cat >/etc/ssh/sshd_config <<'SSH'
Include /etc/ssh/sshd_config.d/*.conf
Port 22022
ListenAddress 127.0.0.1
HostKey /etc/ssh/ssh_host_ed25519_key
PermitRootLogin prohibit-password
PasswordAuthentication no
UsePAM no
Subsystem sftp internal-sftp
SSH

export FIXTURE=$fixture
cat >"$fixture/bin/systemctl" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ $* == 'reload ssh.service' ]]
echo reload >>"$FIXTURE/reload.log"
if [[ -f $FIXTURE/fail-reload ]]; then
    rm "$FIXTURE/fail-reload"
    exit 1
fi
MOCK
chmod +x "$fixture/bin/systemctl"
export PATH="$fixture/bin:$PATH"
setup() { bash "$root/scripts/production/setup-backup-sftp.sh" "$@"; }
root_config() { /usr/sbin/sshd -T -C user=root,host=localhost,addr=127.0.0.1; }
root_before=$(root_config)
managed=/etc/ssh/sshd_config.d/90-life-dashboard-backup.conf
manual=/etc/ssh/sshd_config.d/60-manual.conf
authorized=/etc/ssh/authorized_keys/ld-backup

touch "$fixture/fail-reload"
if setup --key "$fixture/old.pub"; then exit 1; fi
test ! -e "$managed"
test ! -e "$authorized"
[[ $(root_config) == "$root_before" ]]
[[ $(wc -l <"$fixture/reload.log") -eq 2 ]]

setup --key "$fixture/old.pub"
setup
[[ $(wc -l <"$fixture/reload.log") -eq 3 ]]
[[ $(stat -c '%U:%G:%a' "$authorized") == root:root:644 ]]
[[ $(stat -c '%U:%G:%a' /var/lib/life-dashboard-backup/backups) == root:ld-backup:750 ]]
mv "$managed" "$manual"
setup
test ! -e "$managed"
[[ $(wc -l <"$fixture/reload.log") -eq 3 ]]
[[ $(root_config) == "$root_before" ]]

# With PAM disabled in this fixture, keep the test account unlocked while
# AuthenticationMethods still requires the dedicated public key.
sed -i 's/^ld-backup:[!*]*:/ld-backup:NP:/' /etc/shadow
archive=daily-$(date -u +%F).zip
mkdir -p "$fixture"/{contents/book-covers,source,downloads}
printf 'test database dump\n' >"$fixture/contents/database.dump"
python3 -B "$root/scripts/production/backup_archive.py" write "$fixture/contents" "$fixture/source/$archive"
python3 -B "$root/scripts/production/publish_backups.py" "$fixture/source" /var/lib/life-dashboard-backup/backups
printf '[127.0.0.1]:22022 %s\n' "$(cut -d' ' -f1,2 "$fixture/host.pub")" >"$fixture/known_hosts"
/usr/sbin/sshd -D -e >"$fixture/sshd.log" 2>&1 &
daemon=$!
for _ in {1..100}; do
    if grep -Fq 'Server listening' "$fixture/sshd.log"; then break; fi
    if ! kill -0 "$daemon" 2>/dev/null; then cat "$fixture/sshd.log"; exit 1; fi
    sleep .05
done

ssh_options=(-F /dev/null -o "UserKnownHostsFile=$fixture/known_hosts" -o StrictHostKeyChecking=yes -o BatchMode=yes -o IdentitiesOnly=yes)
run_sftp() {
    local key=$1 instructions=$2
    printf '%s\n' "$instructions" >"$fixture/sftp-batch"
    sftp "${ssh_options[@]}" -P 22022 -b "$fixture/sftp-batch" -i "$fixture/$key" ld-backup@127.0.0.1
}
run_sftp old "get /backups/$archive $fixture/downloads/$archive"$'\n'"get /backups/SHA256SUMS $fixture/downloads/SHA256SUMS"
(cd "$fixture/downloads"; sha256sum -c SHA256SUMS)
python3 -B "$root/scripts/production/backup_archive.py" verify "$fixture/downloads/$archive"
if run_sftp old 'mkdir /backups/forbidden'; then exit 1; fi
if run_sftp old "put $fixture/downloads/$archive /backups/forbidden.zip"; then exit 1; fi
if run_sftp old 'ls /etc'; then exit 1; fi
if ssh -n "${ssh_options[@]}" -p 22022 -i "$fixture/old" ld-backup@127.0.0.1 id; then exit 1; fi
setup --key "$fixture/new.pub"
if run_sftp old 'ls'; then exit 1; fi
run_sftp new 'ls'
setup --revoke
if run_sftp new 'ls'; then exit 1; fi
echo 'OpenSSH SFTP setup, reload rollback, idempotency, read-only access, rotation and revocation passed.'
ISOLATED
