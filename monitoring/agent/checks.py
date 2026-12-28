"""Independent alert state on each node. Commit incidents and pending messages together."""

import datetime as dt
import html
import http.client
import json
import os
import sqlite3
import time
import urllib.request

HOME = "https://monitoring.polivalka.appxpy.com/d/pv-live/"
OPS = "https://monitoring.polivalka.appxpy.com/d/pv-ops/"
LOCATIONS = {"ru": "Россия", "us": "США"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def telegram(method, payload):
    url = "https://api.telegram.org/bot" + os.environ["TG_BOT"] + "/" + method
    req = urllib.request.Request(
        url, json.dumps(payload).encode(), {"Content-Type": "application/json"}
    )
    try:
        with opener.open(req, timeout=5) as response:
            return json.load(response)["ok"]
    except (OSError, http.client.HTTPException, ValueError, KeyError) as err:
        # URL contains the bot key. Never log an exception body.
        print("Telegram", method, type(err).__name__, getattr(err, "code", ""))
        return False


def relay(body, quiet):
    # The encrypted peer link carries only the formatted notification.
    # The US instance independently selects its fixed channel and bot.
    request = urllib.request.Request(
        "http://" + os.environ["SINK_ADDRESS"] + ":18429/notify",
        json.dumps({"text": body, "quiet": quiet}).encode(),
        {
            "Authorization": "Bearer " + os.environ["PEER_KEY"],
            "Content-Type": "application/json",
        },
    )
    try:
        with opener.open(request, timeout=8) as resp:
            return resp.read(32) == b"sent"
    except (OSError, http.client.HTTPException):
        return False


def send(body, quiet=False):
    ok = telegram(
        "sendMessage",
        {
            "chat_id": os.environ["TG_CHAT"],
            "text": body,
            "parse_mode": "HTML",
            "disable_notification": quiet,
            "link_preview_options": {"is_disabled": True},
        },
    )

    if not ok and os.environ["REGION"] == "ru":
        ok = relay(body, quiet)
        print("backup delivery", ok)
    return ok


class Delivery:
    """Durable FIFO. Recovery messages cannot overtake a failed notification."""

    def __init__(self, db):
        self.db = db
        db.execute(
            "CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY,text TEXT,quiet INTEGER)"
        )
        db.commit()
        self.retry = 0

    def enqueue(self, text, quiet):
        self.db.execute("INSERT INTO outbox(text,quiet) VALUES(?,?)", (text, quiet))
        # Commit together with the transition in Alarms.check.
        return True

    def flush(self):
        if time.monotonic() < self.retry:
            return
        row = self.db.execute(
            "SELECT id,text,quiet FROM outbox ORDER BY id LIMIT 1"
        ).fetchone()
        if row:
            if send(row[1], bool(row[2])):
                self.db.execute("DELETE FROM outbox WHERE id=?", (row[0],))
                self.db.commit()
                print("notification delivered", row[0])
            else:
                self.retry = time.monotonic() + 25


def duration(seconds):
    value = round(seconds)
    if value >= 3600:
        return f"{value // 3600} ч {value % 3600 // 60} мин"
    if value >= 60:
        return f"{value // 60} мин {value % 60} с"
    return f"{value} с"


class Alarms:
    def __init__(self, db, zone, notify=send):
        self.db, self.zone, self.notify = db, zone, notify
        db.execute(
            "CREATE TABLE IF NOT EXISTS alarms (name TEXT PRIMARY KEY, since REAL, sent REAL, healthy REAL)"
        )
        db.commit()

    def check(
        self, name, bad, delay, title, detail="", *, now=None, clear=20, quiet=False
    ):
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
            label = (
                "🟢 Восстановлено"
                if resolved
                else ("🔴 Всё ещё сбой" if sent else "🔴 Сбой")
            )
            stamp = dt.datetime.fromtimestamp(now, dt.timezone(dt.timedelta(hours=3)))
            age = duration((healthy or now) - since)
            text = (
                f"<b>{label} · {LOCATIONS[self.zone]}</b>\n{html.escape(title)}\n"
                + (html.escape(detail) + "\n" if detail and bad else "")
                + f"{stamp:%d.%m %H:%M:%S} МСК  ·  {age}\n"
                + f'<a href="{HOME}">Полив</a>  ·  <a href="{OPS}">Сервисы</a>'
            )
            if self.notify(text, quiet):
                print("alert transition", name, label)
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

    def count(self):
        return self.db.execute("SELECT count(*) FROM alarms WHERE sent>0").fetchone()[0]


if __name__ == "__main__":
    # Explicit smoke test only. This path neither touches production incident state nor sends commands.
    a = Alarms(sqlite3.connect(":memory:"), os.environ["REGION"])
    name = "Тест оповещений · оборудование работает штатно"
    a.check(
        "test", True, 0, name, "Проверка срабатывания и восстановления.", quiet=True
    )
    assert a.count() == 1
    time.sleep(3)
    a.check("test", False, 0, name, quiet=True, clear=0)
    assert a.count() == 0
