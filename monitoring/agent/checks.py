"""Commit an observation transition and the pending event atomically."""

import http.client
import json
import os
import ssl
import time
import urllib.request
from collections import deque

import cards
import incidents
from bot import opener


def relay(event):
    req = urllib.request.Request(
        "http://" + os.environ["SINK_ADDRESS"] + ":18429/event",
        json.dumps(event).encode(),
        {
            "Authorization": "Bearer " + os.environ["PEER_KEY"],
            "Content-Type": "application/json",
        },
    )
    try:
        with opener.open(req, timeout=3) as response:
            return response.read(64).startswith(b"PV-")
    except (OSError, http.client.HTTPException):
        return False


class Delivery:
    """First stage outbox. A retry submits the same observation identifier."""

    def __init__(self, db):
        self.db = db
        db.execute(
            "CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT,text TEXT,quiet INTEGER)"
        )
        incidents.setup(db)
        self.failures = 0

    def enqueue(self, event):
        self.db.execute(
            "INSERT INTO outbox(text,quiet) VALUES(?,?)",
            (json.dumps(event), event["quiet"]),
        )
        return True

    def flush(self):
        row = self.db.execute(
            "SELECT id,text FROM outbox ORDER BY id LIMIT 1"
        ).fetchone()
        if not row:
            return
        event = json.loads(row[1])
        event["points"], event["binary"] = cards.history(self.db, event)
        key = incidents.group(event["name"])
        local = (
            event["src"] == "us"
            or self.db.execute("select 1 from cases where k=?", (key,)).fetchone()
        )
        if not local and not relay(event):
            self.failures += 1
            if self.failures < (5 if key == "link" else 3):
                return
            # Only create a local alternative when the primary cannot acknowledge the failure.
            # Keep an unmatched recovery queued until its original coordinator returns.
            if event["kind"] == "close":
                with self.db:
                    self.db.execute(
                        "insert into outbox(text,quiet) select text,quiet from outbox where id=?",
                        (row[0],),
                    )
            else:
                local = True
        if local:
            incidents.accept(self.db, event)
        with self.db:
            self.db.execute("DELETE FROM outbox WHERE id=?", (row[0],))
        self.failures = 0


class Alarms:
    def __init__(self, db, zone, notify):
        self.db, self.zone, self.notify = db, zone, notify
        self.conditions = {}
        db.execute(
            "CREATE TABLE IF NOT EXISTS alarms (name TEXT PRIMARY KEY, since REAL, sent REAL, healthy REAL)"
        )
        db.commit()

    def check(
        self, name, bad, delay, title, detail="", *, now=None, clear=20, quiet=False
    ):
        self.conditions[name] = bad
        now = time.time() if now is None else now
        row = self.db.execute(
            "SELECT since,sent,healthy FROM alarms WHERE name=?", (name,)
        ).fetchone()
        if not bad and not row:
            return
        since, sent, healthy = row or (now, 0, 0)
        if bad:
            healthy = 0
        elif sent:
            healthy = healthy or now
        if not bad and not sent:
            self.db.execute("DELETE FROM alarms WHERE name=?", (name,))
            self.db.commit()
            return
        fire = bad and now - since >= delay and (not sent or now - sent >= 21600)
        resolved = not bad and now - healthy >= clear
        if fire or resolved:
            event = {
                "src": self.zone,
                "name": name,
                "start": since,
                "when": now,
                "kind": "close" if resolved else ("repeat" if sent else "open"),
                "title": title,
                "detail": detail,
                "quiet": quiet,
            }
            if self.notify(event):
                print("alert transition", name, event["kind"])
                if resolved:
                    self.db.execute("DELETE FROM alarms WHERE name=?", (name,))
                    self.db.commit()
                    return
                sent = now
        self.db.execute(
            "INSERT OR REPLACE INTO alarms VALUES (?,?,?,?)",
            (name, since, sent, healthy),
        )
        self.db.commit()

    def firing(self, name):
        return (
            self.db.execute(
                "SELECT 1 FROM alarms WHERE name=? AND sent>0", (name,)
            ).fetchone()
            is not None
        )

    def count(self):
        return self.db.execute("SELECT count(*) FROM alarms WHERE sent>0").fetchone()[0]


class PublicChecks:
    """A lost connection is evidence about the path, not an HTTP status."""

    def __init__(self, alarms):
        self.alarms = alarms
        self.window = deque(maxlen=30)
        self.degraded = alarms.firing("path-loss")

    def observe(self, now, results, lost, put):
        # results: target -> (valid HTTP response, status) or None after two attempts.
        # lost counts the first attempts only, before any retries.
        check = self.alarms.check
        self.window.append((now, lost, len(results)))
        while self.window[0][0] <= now - 305:
            self.window.popleft()
        loss = (
            100 * sum(v for _, v, _ in self.window) / sum(n for _, _, n in self.window)
        )
        put("path_loss_pct", loss)
        reachable = any(r is not None for r in results.values())
        check(
            "external",
            not reachable,
            50,
            "Публичные сервисы недоступны",
            "Все четыре HTTPS-проверки остались без ответа даже после повтора.",
            now=now,
            clear=60,
        )
        # Keep total failure separate so an existing degradation cannot mask an outage.
        if self.alarms.firing("external") and not self.degraded:
            # A complete outage already has its own notification. Do not open a
            # second, delayed partial-loss incident on the first healthy reply.
            self.window.clear()
        elif len(self.window) >= 25 and (reachable or self.degraded):
            if loss >= 30:
                self.degraded = True
            elif loss <= 10:
                self.degraded = False
            check(
                "path-loss",
                self.degraded,
                60,
                "Нестабильный доступ к панели",
                f"Без HTTP-ответа с первой попытки {loss:.0f}% проверок за последние 5 мин.",
                now=now,
                clear=120,
            )
        for key, result in results.items():
            title = {"site": "Сайт", "api": "API", "mcp": "MCP", "grafana": "Grafana"}[
                key
            ]
            if result is not None:
                valid, status = result
                expected = 401 if key in ("api", "mcp") else 200
                detail = (
                    f"Получен HTTP {status}, ожидается {expected}."
                    if status != expected
                    else "Не совпало содержимое ответа."
                )
                check(
                    key,
                    not valid,
                    50,
                    title + " · проверка ответа",
                    detail,
                    now=now,
                    clear=40,
                )
            # A single endpoint can stall while the others respond normally.
            # Do not emit four per-target notifications for a full path outage.
            if reachable:
                check(
                    "silent-" + key,
                    result is None,
                    150,
                    title + " · нет ответа после повторов",
                    "Другие HTTPS-проверки получают ответ.",
                    now=now,
                    clear=60,
                )


def check_certificate(key, future, put, check):
    """Return the next check interval. Missing evidence must not replace a valid expiry."""
    try:
        days = future.result()
    except ssl.SSLCertVerificationError:
        days = None
        detail = "Не пройдена проверка имени, срока действия или цепочки доверия."
    except (OSError, http.client.HTTPException, ValueError, KeyError):
        put("tls_reached", False, target=key)
        check(
            "tls-missing-" + key,
            True,
            1800,
            "Нет данных проверки TLS · " + key,
            "30 мин без результата. Срок действия неизвестен.",
        )
        return 6
    else:
        detail = f"До истечения {days:.1f} дн."
    put("tls_reached", True, target=key)
    put("tls_verified", days is not None, target=key)
    if days is not None:
        put("tls_days", days, target=key)
    check(
        "tls-missing-" + key, False, 1800, "Нет данных проверки TLS · " + key, clear=0
    )
    check(
        "cert-" + key,
        days is None or days < 14,
        60 if days is None else 300,
        "TLS-сертификат · " + key,
        detail,
        clear=0,
    )
    return 6 if days is None else 30
