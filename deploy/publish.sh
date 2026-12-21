#!/usr/bin/env bash
set -euo pipefail
umask 077
keydir=$(mktemp -d)
trap 'rm -rf "$keydir"' EXIT
printf '%s\n' "$DEPLOY_KEY" > "$keydir/identity"
printf '%s\n' "$KNOWN_HOST" > "$keydir/known_hosts"
unset DEPLOY_KEY KNOWN_HOST
digest=$(sha256sum release.tar.gz | cut -d' ' -f1)
ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$keydir/known_hosts" -o ConnectTimeout=15 \
  -i "$keydir/identity" "root@$DEPLOY_HOST" "publish $GITHUB_SHA $digest" <release.tar.gz
