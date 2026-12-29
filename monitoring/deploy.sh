#!/usr/bin/env bash
# Run from a reviewed checkout on an operator machine with pinned SSH host keys.
set -euo pipefail
cd "$(dirname "$0")"
export COPYFILE_DISABLE=1
us=${WATCH_US:-appxpy-proxy}
ru=${WATCH_RU:-appxpy-ru}

remote() {
    ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 "$@"
}

python3 dashboards.py
python3 -m unittest discover -s agent
for host in "$us" "$ru"; do
    remote "$host" 'set -eu; cd /opt/pv-watch; test -s watch.env; test -x /usr/bin/python3'
done
remote "$us" 'cd /opt/pv-watch && test -s grafana.env && grep -Eq "^TG_OWNER=[0-9]+$" watch.env && grep -Eq "^TG_CONTROL=[0-9]+$" watch.env && docker compose version'

# Install only known, non-secret files. Never pass env values through the terminal.
tar --no-xattrs -czf - compose.yaml provisioning/{dashboards,datasources}/polivalka.yaml provisioning/{plugins,alerting}/.keep boards/pv-{live,ops}.json systemd/pv-grafana.{service,socket.in} |
remote "$us" 'set -eu
cd /opt/pv-watch
tar xzf -
chmod -R a+rX provisioning boards
docker compose config -q
docker compose up -d --no-build
'

remote "$us" 'cd /opt/pv-watch && python3 -I -' <<'PY'
import ipaddress
import pathlib

def address(name):
    for line in pathlib.Path("watch.env").read_text().splitlines():
        key, _, val = line.partition("=")
        if key == name:
            return str(ipaddress.IPv4Address(val.strip()))
    raise ValueError(name)

template = pathlib.Path("systemd/pv-grafana.socket.in").read_text()
pathlib.Path("systemd/pv-grafana.socket").write_text(
    template.replace("@SINK@",address("SINK_ADDRESS")).replace("@SOURCE@",address("SOURCE_ADDRESS"))
)
PY
remote "$us" 'set -eu
cd /opt/pv-watch
changed=0
for unit in pv-grafana.socket pv-grafana.service; do
    if ! cmp -s "systemd/$unit" "/etc/systemd/system/$unit"; then
        install -m644 "systemd/$unit" /etc/systemd/system/
        changed=1
    fi
done
systemctl daemon-reload
if [ "$changed" -eq 1 ]; then
    systemctl stop pv-grafana.service pv-grafana.socket
fi
systemctl enable --now pv-grafana.socket
curl -fsS --retry 12 --retry-delay 3 --retry-all-errors --max-time 5 http://127.0.0.1:13000/api/health | grep -q "\"ok\""
curl -fsS --max-time 5 http://127.0.0.1:18428/health
'

for host in "$us" "$ru"; do
    tar --no-xattrs -czf - agent/{checks,watch,measure,bot,cards,incidents}.py \
        agent/fonts/{Manrope.ttf,Manrope-OFL.txt,IBMPlexMono-Medium.ttf,IBMPlexMono-OFL.txt} \
        systemd/pv-watch.service |
    remote "$host" 'set -eu
    cd /opt/pv-watch
    tar xzf -
    install -d -m755 /usr/local/lib/pv-watch /usr/local/lib/pv-watch/fonts
    install -m644 agent/fonts/Manrope.ttf agent/fonts/Manrope-OFL.txt \
        agent/fonts/IBMPlexMono-Medium.ttf agent/fonts/IBMPlexMono-OFL.txt /usr/local/lib/pv-watch/fonts/
    install -m644 agent/checks.py agent/watch.py agent/measure.py agent/bot.py agent/cards.py agent/incidents.py /usr/local/lib/pv-watch/
    install -m644 systemd/pv-watch.service /etc/systemd/system/
    cd /usr/local/lib/pv-watch
    python3 -BE -c "from PIL import Image,ImageFont; ImageFont.truetype(\"DejaVuSans.ttf\",18); ImageFont.truetype(\"DejaVuSans-Bold.ttf\",18)"
    python3 -BE -c "import cards
assert cards.card_font(32, 680).getname()[0] == \"Manrope\"
assert cards.card_font(32, 550, mono=True).getname()[0] == \"IBM Plex Mono\""
    systemctl daemon-reload
    systemctl enable pv-watch
    systemctl restart pv-watch
    sleep 2
    systemctl is-active pv-watch'
done

base=https://monitoring.polivalka.appxpy.com
curl -fsS --retry 3 --max-time 10 "$base/api/health" | grep -q '"ok"'
test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$base/api/dashboards/uid/pv-live")" = 401
echo 'Grafana is healthy and requires authentication'
