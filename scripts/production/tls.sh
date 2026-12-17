#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
vpn_ip=172.29.172.1
stage=

die() { printf '%s\n' "$*" >&2; exit 1; }
valid_label() { [[ $1 =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$ ]]; }

cleanup() { if [[ -n $stage ]]; then rm -rf -- "$stage"; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

outside_checkout() {
    local resolved
    resolved=$(realpath -m -- "$1")
    [[ $resolved != "$root" && $resolved != "$root/"* ]] || die 'Keep TLS and authentication material outside the checkout'
    printf '%s\n' "$resolved"
}

create_ca() {
    local destination
    destination=$(outside_checkout "$1")
    [[ ! -e $destination && ! -L $destination ]] || die 'CA directory already exists'
    stage=$(mktemp -d -- "$(dirname -- "$destination")/.life-dashboard-ca.XXXXXXXX")
    openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -aes-256-cbc -out "$stage/ca.key"
    openssl req -new -x509 -sha256 -days 1825 -key "$stage/ca.key" -out "$stage/ca.crt" \
        -subj '/CN=Life Dashboard Local CA' \
        -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
        -addext 'keyUsage=critical,keyCertSign,cRLSign' \
        -addext 'subjectKeyIdentifier=hash'
    openssl x509 -in "$stage/ca.crt" -outform DER -out "$stage/ca.cer"
    mv -T -- "$stage" "$destination"
    openssl x509 -in "$destination/ca.crt" -noout -fingerprint -sha256
}

server_request() {
    local tls_directory=$1 version=$2 destination
    valid_label "$version" || die 'Invalid TLS release name'
    tls_directory=$(outside_checkout "$tls_directory")
    destination=$tls_directory/releases/$version
    [[ ! -e $destination && ! -L $destination ]] || die 'TLS release already exists'
    mkdir -p -- "$tls_directory/releases"
    stage=$(mktemp -d -- "$tls_directory/releases/.request.XXXXXXXX")
    openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$stage/server.key"
    openssl req -new -sha256 -key "$stage/server.key" -subj "/CN=$vpn_ip" -out "$stage/server.csr"
    mv -T -- "$stage" "$destination"
    printf 'Server CSR ready: %s/server.csr\n' "$destination"
}

issue_certificate() {
    local ca=$1 request=$2 destination serial
    ca=$(outside_checkout "$ca")
    destination=$(outside_checkout "$3")
    [[ ! -e $destination && ! -L $destination ]] || die 'Certificate destination already exists'
    stage=$(mktemp -d -- "$(dirname -- "$destination")/.life-dashboard-cert.XXXXXXXX")
    serial=$(openssl rand -hex 16)
    printf '%s\n' \
        'basicConstraints=critical,CA:FALSE' \
        'keyUsage=critical,digitalSignature,keyEncipherment' \
        'extendedKeyUsage=serverAuth' \
        "subjectAltName=IP:$vpn_ip" \
        'subjectKeyIdentifier=hash' \
        'authorityKeyIdentifier=keyid,issuer' > "$stage/extensions"
    openssl x509 -req -in "$request" -CA "$ca/ca.crt" -CAkey "$ca/ca.key" \
        -set_serial "0x$serial" -sha256 -days 180 -subj "/CN=$vpn_ip" \
        -extfile "$stage/extensions" -out "$stage/server.crt"
    openssl verify -purpose sslserver -verify_ip "$vpn_ip" -CAfile "$ca/ca.crt" "$stage/server.crt"
    mv -T -- "$stage/server.crt" "$destination"
    printf 'Server certificate ready: %s\n' "$destination"
}

activate_certificate() {
    local tls_directory=$1 version=$2 ca=$3 directory cert_key server_key
    valid_label "$version" || die 'Invalid TLS release name'
    tls_directory=$(outside_checkout "$tls_directory")
    directory=$tls_directory/releases/$version
    openssl verify -purpose sslserver -verify_ip "$vpn_ip" -CAfile "$ca" "$directory/server.crt"
    cert_key=$(openssl x509 -in "$directory/server.crt" -noout -pubkey)
    server_key=$(openssl pkey -in "$directory/server.key" -pubout)
    [[ -n $cert_key && $cert_key == "$server_key" ]] || die 'Server key does not match the certificate'
    [[ ! -e $tls_directory/current || -L $tls_directory/current ]] || die 'TLS current must be a symbolic link'
    chmod 0600 -- "$directory/server.key"
    stage=$(mktemp -d -- "$tls_directory/.activate.XXXXXXXX")
    ln -s -- "releases/$version" "$stage/current"
    mv -Tf -- "$stage/current" "$tls_directory/current"
    printf 'Selected TLS release: %s\n' "$version"
}

check_expiry() {
    local certificate=$1
    openssl x509 -in "$certificate" -noout -enddate
    if ! openssl x509 -in "$certificate" -noout -checkend 2592000; then
        printf '%s\n' 'WARNING: Life Dashboard TLS certificate expires within 30 days or has already expired' >&2
        return 1
    fi
}

set_password() {
    local directory=$1 username=$2 nginx_gid=$3 password_hash
    valid_label "$username" || die 'Invalid Basic Auth username'
    [[ $nginx_gid =~ ^[1-9][0-9]*$ ]] || die 'Use the numeric group ID of the Nginx worker'
    directory=$(outside_checkout "$directory")
    [[ -d $directory ]] || die 'Create the protected auth directory first'
    password_hash=$(openssl passwd -6)
    [[ $password_hash == '$6$'* ]] || die 'Could not hash the Basic Auth password'
    stage=$(mktemp -d -- "$directory/.password.XXXXXXXX")
    printf '%s:%s\n' "$username" "$password_hash" > "$stage/.htpasswd"
    chgrp -- "$nginx_gid" "$stage/.htpasswd"
    chmod 0640 -- "$stage/.htpasswd"
    mv -Tf -- "$stage/.htpasswd" "$directory/.htpasswd"
    printf 'Basic Auth password file updated: %s/.htpasswd\n' "$directory"
}

case ${1:-} in
    create-ca) [[ $# == 2 ]] || die 'Usage: tls.sh create-ca CA_DIRECTORY'; create_ca "$2" ;;
    server-request) [[ $# == 3 ]] || die 'Usage: tls.sh server-request TLS_DIRECTORY VERSION'; server_request "$2" "$3" ;;
    issue) [[ $# == 4 ]] || die 'Usage: tls.sh issue CA_DIRECTORY SERVER_CSR OUTPUT_CERT'; issue_certificate "$2" "$3" "$4" ;;
    activate) [[ $# == 4 ]] || die 'Usage: tls.sh activate TLS_DIRECTORY VERSION CA_CERT'; activate_certificate "$2" "$3" "$4" ;;
    check-expiry) [[ $# == 2 ]] || die 'Usage: tls.sh check-expiry SERVER_CERT'; check_expiry "$2" ;;
    password) [[ $# == 4 ]] || die 'Usage: tls.sh password AUTH_DIRECTORY USERNAME NGINX_GID'; set_password "$2" "$3" "$4" ;;
    *) die 'Usage: tls.sh create-ca|server-request|issue|activate|check-expiry|password' ;;
esac
