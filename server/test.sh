#!/bin/sh
# Run next to api.cjs, schema.sql and test.mjs. No host ports or production volumes.
set -eu
name="polivalka-test-$$"
docker network create --internal "$name" >/dev/null
cleanup() {
  docker rm -f -v "$name" >/dev/null
  docker network rm "$name" >/dev/null
}
trap cleanup EXIT
export PGPASSWORD="$(openssl rand -hex 24)" PGUSER=postgres PGHOST="$name"
export PANEL_KEY="$(openssl rand -hex 24)" DEVICE_TOKEN="$(openssl rand -hex 24)"
docker run -d --name "$name" --network "$name" -e POSTGRES_PASSWORD="$PGPASSWORD" postgres:17-alpine >/dev/null
for i in $(seq 1 30); do
  docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break
  sleep 1
done
docker exec -i "$name" psql -U postgres -v ON_ERROR_STOP=1 <schema.sql
docker run --rm --network "$name" -e PGHOST -e PGPASSWORD -e PGUSER -e DEVICE_TOKEN -e PANEL_KEY -v "$PWD/api.cjs:/api.cjs:ro" -v "$PWD/test.mjs:/test.mjs:ro" node:24-bookworm-slim sh -c 'node /api.cjs & sleep 1; node /test.mjs'
