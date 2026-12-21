#!/bin/sh
# Run next to api.cjs, schema.sql and test.mjs. No host ports or production volumes.
set -eu
name="polivalka-test-$$"
docker network create --internal "$name" >/dev/null
cleanup() {
  docker rm -f -v "$name-fixture" >/dev/null 2>&1 || true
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
export TEST_OWNER="$(openssl rand -hex 32)" JWT_SECRET="$(openssl rand -hex 32)" WEB_ORIGIN_KEY="$(openssl rand -hex 32)"
export WEB_PASSWORD="$(openssl rand -hex 24)"
{
  echo "CREATE ROLE polivalka_web LOGIN PASSWORD '$WEB_PASSWORD';"
  cat web.sql
  echo "INSERT INTO panel.owner(key_hash) VALUES(sha256(convert_to('$TEST_OWNER','UTF8')));"
} | docker exec -i "$name" psql -U postgres -v ON_ERROR_STOP=1
docker run -d --name "$name-fixture" --network "$name" --network-alias api -e PGHOST -e PGPASSWORD -e PGUSER -e DEVICE_TOKEN -e PANEL_KEY -v "$PWD/api.cjs:/api.cjs:ro" node:24-bookworm-slim node /api.cjs >/dev/null
docker run --rm --network "$name" -e PGHOST -e PGDATABASE=postgres -e PGUSER=polivalka_web -e PGPASSWORD="$WEB_PASSWORD" -e JWT_SECRET -e PANEL_KEY -e WEB_ORIGIN_KEY -e TEST_OWNER -v "$PWD/web.cjs:/web.cjs:ro" -v "$PWD/web-test.mjs:/web-test.mjs:ro" node:24-bookworm-slim sh -c 'mkdir /dist; echo OK >/dist/index.html; node /web.cjs & sleep 1; node /web-test.mjs'
