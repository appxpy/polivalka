"""Two autonomous watchers. No database credentials or actuator API access."""

import concurrent.futures
import hmac
import http.client
import json
import os
import socket
import sqlite3
import ssl
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

from checks import Alarms, Delivery, opener, send, telegram
from measure import Batch, Device, Host

ZONE = os.environ["REGION"]
PEER = os.environ["PEER_KEY"]
VM = "http://127.0.0.1:18428"
IMPORT = VM + "/api/v1/import/prometheus"
SINK = os.environ["SINK_ADDRESS"]
PEER_URL = "http://" + SINK + ":18429/report"
WEB = "polivalka.appxpy.com"
DASH = "monitoring." + WEB
LOCAL = "http://127.0.0.1:18572/internal/telemetry"
STARTED = time.monotonic()
last_peer = 0.0
peer_tg = True
tg_ok = True
last_tick = 0.0


def fetch(url, data=None, key=None, timeout=3):
    headers = {"Content-Type": "text/plain"} if data else {}
    if key:
        headers["Authorization"] = "Bearer " + key
    with opener.open(
        urllib.request.Request(url, data, headers), timeout=timeout
    ) as resp:
        return resp.read(262144)


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        global last_peer, peer_tg
        if (
            self.client_address[0] != os.environ["SOURCE_ADDRESS"]
            or self.path not in ("/report", "/notify")
            or not hmac.compare_digest(
                self.headers.get("Authorization", "").encode(),
                ("Bearer " + PEER).encode(),
            )
        ):
            return self.send_error(403)
        length = self.headers.get("Content-Length", "")
        if not length.isdigit() or len(length) > 6 or not 1 <= int(length) <= 196608:
            return self.send_error(413)
        payload = self.rfile.read(int(length))
        if self.path == "/notify":
            try:
                data = json.loads(payload)
                text, quiet = data["text"], data["quiet"]
                if (
                    not isinstance(text, str)
                    or len(text) > 1500
                    or not isinstance(quiet, bool)
                    or not text.startswith("<b>")
                ):
                    raise ValueError()
            except (KeyError, ValueError, TypeError):
                return self.send_error(400)
            if not send(text, quiet):
                return self.send_error(503)
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"sent")
            return
        if len(payload) != int(length) or not all(
            s.startswith(b"pv_") for s in payload.splitlines()
        ):
            return self.send_error(400)
        # A blocked collector must not keep signalling health through its HTTP thread.
        if time.monotonic() - last_tick > 55:
            return self.send_error(503)
        last_peer = time.monotonic()
        peer_tg = b'pv_telegram_up{zone="ru"} 0 ' not in payload
        try:
            fetch(IMPORT, payload)
        except (
            OSError,
            http.client.HTTPException,
            ValueError,
            KeyError,
        ):
            return self.send_error(503)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"ready" if tg_ok else b"telegram-error")


class ReceiverServer(HTTPServer):
    # A restarting tunnel need not be up when systemd starts the service.
    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IP, 15, 1)  # Linux IP_FREEBIND
        super().server_bind()

    def get_request(self):
        c, addr = super().get_request()
        c.settimeout(4)
        return c, addr


TLS = ssl.create_default_context()


def probe(host, path, code, contains):
    """Verify HTTPS with a shared trust store. Keep a fresh TCP/TLS session for each probe."""
    start = time.monotonic()
    endpoint = ("127.0.0.1", 10446) if ZONE == "ru" else (host, 443)
    with (
        socket.create_connection(endpoint, 5) as conn,
        TLS.wrap_socket(conn, server_hostname=host) as tls,
    ):
        connected = time.monotonic()
        tls.sendall(
            f"GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nUser-Agent: polivalka-watch/1\r\n\r\n".encode(
                "ascii"
            )
        )
        with http.client.HTTPResponse(tls) as resp:
            resp.begin()
            first = time.monotonic()
            body = resp.read(524288)
            total = (time.monotonic() - start) * 1000
            return (
                resp.status == code and contains in body,
                resp.status,
                total,
                (connected - start) * 1000,
                (first - start) * 1000,
            )


def cert(host):
    with (
        socket.create_connection((host, 443), 4) as conn,
        TLS.wrap_socket(conn, server_hostname=host) as tls,
    ):
        return (
            ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"]) - time.time()
        ) / 86400


def push(db):
    global peer_tg
    rows = db.execute("SELECT id,payload FROM spool ORDER BY id LIMIT 5").fetchall()
    data = b"".join(r[1] for r in rows)
    if ZONE == "us":
        fetch(IMPORT, data)
    else:
        reply = fetch(PEER_URL, data, PEER, 5)
        if reply not in (b"ready", b"telegram-error"):
            raise ValueError("invalid peer reply")
        peer_tg = reply == b"ready"
    db.execute("DELETE FROM spool WHERE id<=?", (rows[-1][0],))
    db.commit()


def main():
    global tg_ok, last_tick
    assert ZONE in ("ru", "us")
    db = sqlite3.connect("watch.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS spool (id INTEGER PRIMARY KEY,payload BLOB)")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    delivery = Delivery(db)
    checks = Alarms(db, ZONE, delivery.enqueue)
    alarm = checks.check
    device, host = Device(), Host()
    if ZONE == "us":
        server = ReceiverServer((SINK, 18429), Receiver)
        threading.Thread(target=server.serve_forever, daemon=True).start()
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=8)
    targets = {
        "site": (WEB, "/", 200, b'id="root"'),
        "api": (WEB, "/api/state", 401, b""),
        "mcp": (WEB, "/mcp", 401, b""),
        "grafana": (DASH, "/api/health", 200, b'"ok"'),
    }
    labels = {
        "site": "Веб-панель",
        "api": "Проверка доступа к API",
        "mcp": "Проверка доступа к MCP",
        "grafana": "Grafana",
    }
    tick = 0
    while True:
        last_tick = time.monotonic()
        batch = Batch(ZONE, int(time.time() * 1000))
        put = batch.put
        put("collector_timestamp_seconds", int(time.time()))
        put("collector_uptime_seconds", time.monotonic() - STARTED)
        futures = {k: pool.submit(probe, *args) for k, args in targets.items()}
        if ZONE == "ru":
            api = pool.submit(fetch, LOCAL, None, os.environ["READ_TOKEN"])
        else:
            api = pool.submit(fetch, VM + "/api/v1/query?query=1")
        if tick % 12 == 0:
            tg = pool.submit(telegram, "getMe", {})
        if tick % 30 == 0 and ZONE == "us":
            certs = {
                k: pool.submit(cert, v)
                for k, v in [("site", WEB), ("grafana", DASH), ("wss", "tg.appxpy.com")]
            }
        host.collect(put, alarm)
        try:
            result = json.loads(api.result())
            if ZONE == "ru":
                device.collect(batch, result, alarm)
                good = True
            else:
                good = result["status"] == "success"
        except (
            OSError,
            http.client.HTTPException,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
        ) as e:
            print("collector", type(e).__name__, getattr(e, "code", None))
            good = False
        put("backend_up", good)
        alarm(
            "backend",
            not good,
            40,
            "Нет телеметрии приложения или БД"
            if ZONE == "ru"
            else "Хранилище метрик недоступно",
        )
        for k, future in futures.items():
            try:
                up, status, total, tls, first = future.result()
                for name, val in [
                    ("status", status),
                    ("ms", total),
                    ("tls_ms", tls),
                    ("ttfb_ms", first),
                ]:
                    put("probe_" + name, val, target=k)
            except (
                OSError,
                http.client.HTTPException,
                ValueError,
                KeyError,
            ):
                up = False
            put("probe_up", up, target=k)
            # US owns external notifications. RU checks the local frontend independently.
            if ZONE == "us" or k == "site":
                alarm(
                    k,
                    not up,
                    50,
                    labels[k] + " недоступна или вернула неожиданный ответ",
                )
        if tick % 30 == 0 and ZONE == "us":
            for k, f in certs.items():
                try:
                    days = f.result()
                except (
                    OSError,
                    http.client.HTTPException,
                    ValueError,
                    KeyError,
                ):
                    days = -1
                put("tls_days", days, target=k)
                alarm(
                    "cert-" + k,
                    days < 14,
                    300,
                    "Проверь TLS-сертификат " + k,
                    "Не удалось проверить TLS"
                    if days < 0
                    else f"До истечения {int(days)} дн.",
                )
        if tick % 12 == 0:
            tg_ok = tg.result()
        put("telegram_up", tg_ok)
        if ZONE == "us":
            age = time.monotonic() - (last_peer or STARTED)
            put("peer_age_seconds", age)
            alarm(
                "peer",
                age > 55,
                15,
                "Перестали поступать метрики из России",
                f"Нет пакетов {int(age)} с",
            )
        alarm("peer-tg", not peer_tg, 130, "Вторая точка не может связаться с Telegram")
        put(
            "notifications_pending",
            db.execute("SELECT count(*) FROM outbox").fetchone()[0],
        )
        put("incidents", checks.count())
        put("spool", db.execute("SELECT count(*) FROM spool").fetchone()[0])
        db.execute("INSERT INTO spool(payload) VALUES(?)", (batch.encode(),))
        db.execute("DELETE FROM spool WHERE id<=(SELECT max(id)-2160 FROM spool)")
        db.commit()
        try:
            push(db)
            ok = True
        except (
            OSError,
            http.client.HTTPException,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
        ) as e:
            print("spool", type(e).__name__, getattr(e, "code", None))
            ok = False
        if ZONE == "ru":
            alarm(
                "upload",
                not ok,
                60,
                "Нет подтверждения записи метрик в США",
                "Данные временно сохраняются в России.",
            )
        else:
            alarm(
                "ingestion",
                not ok,
                60,
                "Хранилище метрик не принимает данные",
            )
        delivery.flush()
        tick += 1
        time.sleep(max(0.1, 10 - (time.monotonic() - last_tick)))


if __name__ == "__main__":
    main()
