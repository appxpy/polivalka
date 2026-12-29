"""The only recipient is the configured channel. Only its owner can change silences."""

import http.client
import json
import os
import secrets
import threading
import time
import urllib.request

import cards
import incidents


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def api(method, params, photo=None, timeout=7):
    url = "https://api.telegram.org/bot" + os.environ["TG_BOT"] + "/" + method
    if photo is None:
        data = json.dumps(params).encode()
        mime = "application/json"
    else:
        boundary = "pv" + secrets.token_hex(16)
        mime = "multipart/form-data; boundary=" + boundary
        sections = []
        for k, v in params.items():
            val = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)
            sections.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{val}\r\n'.encode()
            )
        sections.extend(
            [
                f'--{boundary}\r\nContent-Disposition: form-data; name="photo"; filename="incident.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'.encode(),
                photo,
                f"\r\n--{boundary}--\r\n".encode(),
            ]
        )
        data = b"".join(sections)
    try:
        with opener.open(
            urllib.request.Request(url, data, {"Content-Type": mime}), timeout=timeout
        ) as resp:
            result = json.load(resp)
            return result["result"] if result["ok"] else None
    except (OSError, http.client.HTTPException, ValueError, KeyError) as err:
        print("Telegram", method, type(err).__name__, getattr(err, "code", ""))
        return None


def telegram(method, params):
    return api(method, params) is not None


def rule_name(key):
    if key == "link":
        return "Передача метрик"
    return cards.SERIES.get(key, (None, key))[1]


def keyboard(k, silences, active=()):
    action = "on" if k in silences else "off"
    if k == "*":
        title = (
            "🔔 Снять общий мьют" if k in silences else "🔕 Заглушить все уведомления"
        )
    else:
        title = (
            "🔔 Включить уведомления" if k in silences else "🔕 Заглушить эту проверку"
        )
    buttons = [[{"text": title, "callback_data": "pv:" + action + ":" + k}]]
    if k == "*":
        for name, uid in active:
            if name not in silences:
                buttons.append(
                    [
                        {
                            "text": "🔕 " + uid + " · " + rule_name(name),
                            "callback_data": "pv:off:" + name,
                        }
                    ]
                )
        for name in sorted(silences - {"*"}):
            label = rule_name(name)
            buttons.append([{"text": "🔔 " + label, "callback_data": "pv:on:" + name}])
    return {"inline_keyboard": buttons}


def publish(e, silences):
    k = incidents.group(e["name"])
    caption = cards.caption(e)
    caption += f'\n<a href="{cards.link(e).replace("&", "&amp;")}">Открыть графики за этот период</a>'
    params = {
        "chat_id": os.environ["TG_CHAT"],
        "disable_notification": e["quiet"],
        "parse_mode": "HTML",
        "reply_markup": keyboard(k, silences),
    }
    try:
        jpeg = cards.render(e)
    except (ImportError, OSError, ValueError, KeyError, IndexError, TypeError) as exc:
        print("chart failed", type(exc).__name__)
        return api(
            "sendMessage",
            dict(params, text=caption, link_preview_options={"is_disabled": True}),
        )
    return api("sendPhoto", dict(params, caption=caption), jpeg, timeout=14)


def update_pin(db):
    active = db.execute(
        "SELECT k,uid FROM cases WHERE notified>0 ORDER BY started"
    ).fetchall()
    controls(int(os.environ["TG_CONTROL"]), "*", incidents.muted(db), active)


def covered(db, e, k):
    # When the private route is down, the pinned controls still identify
    # active incidents announced by the primary. Remember its recovery too.
    if os.environ.get("REGION") != "ru":
        return False
    token = "covered:" + e["uid"]
    if db.execute("SELECT 1 FROM state WHERE k=?", (token,)).fetchone():
        if e["kind"] == "close":
            with db:
                db.execute("DELETE FROM state WHERE k=?", (token,))
        return True
    if e["kind"] != "open":
        return False
    chat = api("getChat", {"chat_id": os.environ["TG_CHAT"]}) or {}
    rows = (
        chat.get("pinned_message", {})
        .get("reply_markup", {})
        .get("inline_keyboard", [])
    )
    controls = {b.get("callback_data") for row in rows for b in row}
    if controls & {"pv:on:*", "pv:off:" + k, "pv:on:" + k}:
        with db:
            db.execute("INSERT OR REPLACE INTO state VALUES(?,'1')", (token,))
        return True
    return False


def dispatch_one(db):
    row = db.execute("select id,k,body from notices order by id limit 1").fetchone()
    if row is None:
        return 1
    i, k, body = row
    silences = incidents.muted(db)
    event = json.loads(body)
    if not {k, "*"} & silences and not covered(db, event, k):
        sent = publish(event, silences)
        if not sent:
            return 25
        db.execute(
            "insert or replace into sent_cards values(?,?)", (sent["message_id"], k)
        )
        print("notification delivered", json.loads(body)["uid"])
    with db:
        db.execute("delete from notices where id=?", (i,))
    if os.environ.get("REGION") == "us" and event["kind"] in ("open", "close"):
        update_pin(db)
    return 2


def controls(mid, k, silences, active=()):
    return api(
        "editMessageReplyMarkup",
        {
            "chat_id": os.environ["TG_CHAT"],
            "message_id": mid,
            "reply_markup": keyboard(k, silences, active),
        },
    )


def callback(db, q):
    message = q.get("message") or {}
    mid = message.get("message_id")
    allowed = (
        str(message.get("chat", {}).get("id")) == os.environ["TG_CHAT"]
        and str(q.get("from", {}).get("id")) == os.environ["TG_OWNER"]
    )
    parts = q.get("data", "").split(":")
    if (
        not allowed
        or len(parts) != 3
        or parts[0] != "pv"
        or parts[1] not in ("on", "off")
    ):
        return False
    _, op, k = parts
    if k == "*":
        if str(mid) != os.environ["TG_CONTROL"]:
            return False
        targets = []
    else:
        if str(mid) == os.environ["TG_CONTROL"] and (
            (op == "on" and k in incidents.muted(db))
            or (
                op == "off"
                and db.execute(
                    "select 1 from cases where k=? and notified>0", (k,)
                ).fetchone()
            )
        ):
            targets = []
        elif db.execute(
            "SELECT 1 FROM sent_cards WHERE mid=? AND k=?", (mid, k)
        ).fetchone():
            targets = [mid]
        elif (
            message.get("caption", "").find("PV-") >= 0
            and k in {*cards.SERIES, "link"}
            and any(
                b.get("callback_data") == q["data"]
                for row in message.get("reply_markup", {}).get("inline_keyboard", [])
                for b in row
            )
        ):
            # A direct fallback card may not yet be known to the primary.
            with db:
                db.execute("insert or ignore into sent_cards values(?,?)", (mid, k))
            targets = [mid]
        else:
            return False
        latest = db.execute(
            "SELECT MAX(mid) FROM sent_cards WHERE k=?", (k,)
        ).fetchone()[0]
        if latest and latest != mid:
            targets.append(latest)
    with db:
        if op == "off":
            db.execute("INSERT OR IGNORE INTO muted VALUES(?)", (k,))
            db.execute("DELETE FROM notices WHERE ?='*' OR k=?", (k, k))
        else:
            db.execute("DELETE FROM muted WHERE k=?", (k,))
    silences = incidents.muted(db)
    text = (
        "Уведомления включены"
        if op == "on"
        else "Уведомления отключены. Сбор данных продолжается."
    )
    if op == "on" and "*" in silences:
        text = "Проверка включена. Общий мьют остаётся в закрепе."
    api("answerCallbackQuery", {"callback_query_id": q["id"], "text": text})
    for msg in targets:
        controls(msg, k, silences)
    update_pin(db)
    print("notification preference", k, op)
    return True


def poll(db):
    row = db.execute("select v from state where k='offset'").fetchone()
    updates = api(
        "getUpdates",
        {
            "allowed_updates": ["callback_query"],
            "timeout": 18,
            "offset": int(row[0]) if row else 0,
        },
        timeout=26,
    )
    if updates is None:
        return 5
    for update in updates:
        q = update.get("callback_query")
        if q and not callback(db, q) and q.get("data", "").startswith("pv:"):
            api(
                "answerCallbackQuery",
                {"callback_query_id": q["id"], "text": "Кнопка недоступна"},
            )
        with db:
            db.execute(
                "insert or replace into state values('offset',?)",
                (str(update["update_id"] + 1),),
            )
    return 0.1


def run_worker(path, fn):
    def loop():
        db = incidents.connect(path)
        while True:
            try:
                time.sleep(fn(db))
            except Exception as ex:  # noqa: BLE001 - keep heartbeats and alerting independent
                db.rollback()
                print("worker", fn.__name__, type(ex).__name__)
                time.sleep(5)

    threading.Thread(target=loop, name=fn.__name__, daemon=True).start()
