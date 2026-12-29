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

import bot
import cards
import incidents
from bot import opener, telegram
from checks import (
    Alarms,
    Delivery,
    PublicChecks,
    check_certificate,
)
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
        data = resp.read(262144)
        if url == PEER_URL and "X-PV-Mutes" in resp.headers:
            data += b"\n" + resp.headers["X-PV-Mutes"].encode()
        return data


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        global last_peer, peer_tg
        if (
            self.client_address[0] != os.environ["SOURCE_ADDRESS"]
            or self.path not in ("/report", "/event")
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
        if self.path == "/event":
            try:
                e = json.loads(payload)
                incidents.validate(e)
                uid = incidents.accept(self.server.incidents, e)
            except (ValueError, TypeError, KeyError, OverflowError):
                return self.send_error(400)
            except sqlite3.Error:
                return self.send_error(503)
            self.send_response(200)
            self.end_headers()
            self.wfile.write(uid.encode())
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
        self.send_header(
            "X-PV-Mutes", ",".join(sorted(incidents.muted(self.server.incidents)))
        )
        self.end_headers()
        self.wfile.write(b"ready" if tg_ok else b"telegram-error")


class ReceiverServer(HTTPServer):
    # A restarting tunnel need not be up when systemd starts the service.
    def serve_forever(self):
        self.incidents = incidents.connect("watch.sqlite")
        super().serve_forever()

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IP, 15, 1)  # Linux IP_FREEBIND
        super().server_bind()

    def get_request(self):
        c, addr = super().get_request()
        c.settimeout(4)
        return c, addr


TLS = ssl.create_default_context()


def probe(host, path, code, contains, timeout=5):
    """Verify HTTPS with a shared trust store. Keep a fresh TCP/TLS session for each probe."""
    start = time.monotonic()
    endpoint = ("127.0.0.1", 10446) if ZONE == "ru" else (host, 443)
    with (
        socket.create_connection(endpoint, timeout) as conn,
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


def measure_endpoint(*args):
    # Preserve real first-attempt loss and latency. Retry only missing responses,
    # never reinterpret an HTTP rejection or invalid body as a network problem.
    for attempt in range(2 if ZONE == "us" else 1):
        try:
            return (attempt == 0, probe(*args, timeout=3 if attempt else 5))
        except (OSError, http.client.HTTPException, ValueError, KeyError):
            pass
    return False, None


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
        reply, sep, settings = reply.partition(b"\n")
        if reply not in (b"ready", b"telegram-error"):
            raise ValueError("invalid peer reply")
        if sep:
            silences = set(filter(None, settings.decode().split(",")))
            if silences != incidents.muted(db):
                incidents.set_mutes(db, silences)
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
    bot.run_worker("watch.sqlite", bot.dispatch_one)
    device, host = Device(), Host()
    if ZONE == "us":
        bot.run_worker("watch.sqlite", bot.poll)
        server = ReceiverServer((SINK, 18429), Receiver)
        threading.Thread(target=server.serve_forever, daemon=True).start()
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=8)
    targets = {
        "site": (WEB, "/", 200, b'id="root"'),
        "api": (WEB, "/api/state", 401, b""),
        "mcp": (WEB, "/mcp", 401, b""),
        "grafana": (DASH, "/api/health", 200, b'"ok"'),
    }
    public = PublicChecks(checks)
    certificates = (
        {"site": WEB, "grafana": DASH, "wss": "tg.appxpy.com"} if ZONE == "us" else {}
    )
    next_cert = {k: 0 for k in certificates}
    tick = 0
    while True:
        last_tick = time.monotonic()
        checks.conditions.clear()
        batch = Batch(ZONE, int(time.time() * 1000))
        put = batch.put
        put("collector_timestamp_seconds", int(time.time()))
        put("collector_uptime_seconds", time.monotonic() - STARTED)
        futures = {
            k: pool.submit(measure_endpoint, *args) for k, args in targets.items()
        }
        if ZONE == "ru":
            api = pool.submit(fetch, LOCAL, None, os.environ["READ_TOKEN"])
        else:
            api = pool.submit(fetch, VM + "/api/v1/query?query=1")
        if tick % 12 == 0:
            tg = pool.submit(telegram, "getMe", {})
        certs = {
            k: pool.submit(cert, v)
            for k, v in certificates.items()
            if tick >= next_cert[k]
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
        results = {}
        lost = 0
        for k, future in futures.items():
            first_ok, reply = future.result()
            lost += int(not first_ok)
            results[k] = reply[:2] if reply is not None else None
            up = reply is not None and reply[0]
            put("probe_up", first_ok and up, target=k)
            put("probe_confirmed_up", up, target=k)
            if first_ok:
                _, status, total, tls, first = reply
                for name, val in [
                    ("status", status),
                    ("ms", total),
                    ("tls_ms", tls),
                    ("ttfb_ms", first),
                ]:
                    put("probe_" + name, val, target=k)
            if ZONE == "ru" and k == "site":
                alarm(k, not up, 50, "Сайт · проверка ответа", clear=40)
        batch.latest["public_success"] = (
            100 * sum(bool(r and r[0]) for r in results.values()) / len(results)
        )
        batch.latest["peer_telegram"] = int(peer_tg)
        if ZONE == "us":
            public.observe(batch.now / 1000, results, lost, put)
        for k, f in certs.items():
            next_cert[k] = tick + check_certificate(k, f, put, alarm)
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
                "Прервалась передача метрик",
                f"Нет пакетов {int(age)} с",
            )
        alarm(
            "peer-tg",
            not peer_tg,
            600,
            "Нестабильная связь с Telegram",
            clear=130,
        )
        put(
            "notifications_pending",
            db.execute(
                "SELECT (select count(*) from outbox)+(select count(*) from notices)"
            ).fetchone()[0],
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
                "Прервалась передача метрик",
                "Измерения сохраняются в локальной очереди.",
            )
        else:
            alarm(
                "ingestion",
                not ok,
                60,
                "Хранилище метрик не принимает данные",
            )
        cards.keep(db, batch, checks.conditions)
        delivery.flush()
        tick += 1
        time.sleep(max(0.1, 10 - (time.monotonic() - last_tick)))


if __name__ == "__main__":
    main()
