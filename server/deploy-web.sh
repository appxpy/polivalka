#!/bin/sh
# Deploy the web service only; the live device socket belongs to api.
set -eu
npm run build
npm run bundle:web
staging=$(ssh appxpy-ru 'mktemp -d /opt/polivalka/web-release.XXXXXXXX')
case "$staging" in /opt/polivalka/web-release.????????) ;; *) exit 1;; esac
COPYFILE_DISABLE=1 tar -czf - dist -C build web.cjs -C ../server web-compose.yml web.sql | ssh appxpy-ru "cd '$staging' && tar -xzf -"
ssh appxpy-ru "cd /opt/polivalka && sh -s '$staging'" <<'REMOTE'
set -eu
docker exec -i polivalka_db_1 psql -U polivalka -v ON_ERROR_STOP=1 < "$1/web.sql"
chmod -R a+rX "$1/dist"
chmod 644 "$1/web.cjs"
mkdir "$1/previous"
for file in dist web.cjs web-compose.yml web.sql; do
  if test -e "$file"; then mv "$file" "$1/previous/"; fi
  mv "$1/$file" .
done
compose() { docker-compose -f docker-compose.yml -f web-compose.yml "$@"; }
compose stop web
compose rm -f web
compose up -d --no-deps web
for i in 1 2 3 4 5 6 7 8; do
  sleep 1
  if sed -n 's/^WEB_ORIGIN_KEY=/X-Polivalka-Origin: /p' .web.env | curl -fsS -H @- http://127.0.0.1:18572/polivalka/web/ -o /dev/null; then exit 0; fi
done
exit 1
REMOTE
