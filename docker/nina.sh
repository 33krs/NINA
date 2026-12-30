#!/bin/sh
# Entry point of the NINA image (compose.app.yml):
#   nina init      create the database password, once
#   nina start     create or renew the keys, migrate, serve https://localhost:3001
#   nina account   --username <name> --role <ADMIN|INSTRUCTOR|STUDENT>
#   nina seed      load the practice patients (after an account)
set -eu
umask 077

keys=/var/lib/nina/keys
password_file=/var/lib/nina/db/password

# Each file is written aside and renamed, so an interrupted run leaves no half.
database_password() {
  if [ ! -s "$password_file" ]; then
    openssl rand -hex 24 > "$password_file.tmp"
    mv "$password_file.tmp" "$password_file"
  fi
}

# Only the app writes its keys, right before serving them: a certificate renewed
# beside a running server would not be the one it serves.
application_keys() {
  # Renewed a month before it expires; the computer then has to trust it again.
  if ! openssl x509 -checkend 2592000 -noout -in "$keys/tls-cert.pem" > /dev/null 2>&1; then
    openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
      -subj /CN=localhost -addext subjectAltName=DNS:localhost \
      -addext basicConstraints=critical,CA:FALSE \
      -keyout "$keys/tls-key.tmp" -out "$keys/tls-cert.tmp"
    mv "$keys/tls-key.tmp" "$keys/tls-key.pem"
    mv "$keys/tls-cert.tmp" "$keys/tls-cert.pem"
  fi
  # Signs the sessions; it must not be the certificate's key.
  if [ ! -s "$keys/signing-key.pem" ]; then
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$keys/signing-key.tmp"
    mv "$keys/signing-key.tmp" "$keys/signing-key.pem"
  fi
}

# The settings the README keeps in env.sh when NINA runs without containers.
environment() {
  password=$(cat "$password_file")
  # start.js passes this address on to the postgres container.
  export DATABASE_URL="postgresql://nina_admin:$password@127.0.0.1:5432/nina_db?schema=public"
  export REDIS_URL=redis://redis:6379
  # Docker cannot reach a loopback listener; only this computer's port is published.
  export NINA_LISTEN_HOST=0.0.0.0
  export NINA_TLS_CERT_FILE="$keys/tls-cert.pem"
  export NINA_TLS_KEY_FILE="$keys/tls-key.pem"
  export NINA_SIGNING_KEY_FILE="$keys/signing-key.pem"
  export NINA_AUTH_ISSUER=nina-local
  export NINA_AUTH_AUDIENCE=nina-browser
  export NINA_AUTH_ACCESS_SECONDS=900
  export NINA_AUTH_REFRESH_SECONDS=2592000
  export NINA_AUTH_JSON_MAX_BYTES=4096
  export NINA_AUTH_JSON_TIMEOUT_MS=5000
  export NINA_AUTH_ATTEMPT_WINDOW_MS=60000
  export NINA_AUTH_ATTEMPTS_PER_USER=10
  export NINA_AUTH_ATTEMPTS_GLOBAL=100
  export NINA_AUTH_TRACKED_USERS=100
}

command=${1:-start}
[ $# -eq 0 ] || shift

case $command in
  init) database_password ;;
  start)
    application_keys
    environment
    exec node /app/docker/start.js
    ;;
  account)
    environment
    exec node /app/apps/api/dist/accounts/account "$@"
    ;;
  seed)
    environment
    exec node /app/apps/api/dist/seed/seed "$@"
    ;;
  *)
    echo 'Usage: nina init|start|account|seed' >&2
    exit 2
    ;;
esac
