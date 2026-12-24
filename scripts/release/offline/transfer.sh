#!/usr/bin/env bash
# Only encrypted archives leave the runner. Authenticate before extraction.
set -Eeuo pipefail
operation=$1
name=$2
shift 2
key=${LUCY_DELIVERY_KEY:?missing protected delivery key}
unset LUCY_DELIVERY_KEY
[[ ${#key} -ge 32 && "$key" != *$'\n'* ]] || exit 1
export GNUPGHOME
GNUPGHOME=$(mktemp -d)
trap 'rm -rf "$GNUPGHOME"' EXIT
gpg_flags=(--batch --no-symkey-cache --pinentry-mode loopback --passphrase-fd 0)
mkdir -p inbox
case "$operation" in
  seal)
    tar -cf "$GNUPGHOME/content" "$@"
    gpg "${gpg_flags[@]}" --compress-algo none --cipher-algo AES256 --symmetric \
      -o "inbox/$name.gpg" "$GNUPGHOME/content" <<< "$key"
    ;;
  restore)
    gh run download "$1" --repo "$GITHUB_REPOSITORY" --name "$name" --dir "$GNUPGHOME"
    gpg "${gpg_flags[@]}" --decrypt -o "$GNUPGHOME/content" "$GNUPGHOME/$name.gpg" <<< "$key"
    tar -xkf "$GNUPGHOME/content"
    ;;
  *) exit 2 ;;
esac
