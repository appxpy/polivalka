"""Render bounded local samples. The notification path has no Grafana dependency."""

import datetime as dt
import html
import io
import json
import math
from pathlib import Path

MSK = dt.timezone(dt.timedelta(hours=3))
ROOT = "https://monitoring.polivalka.appxpy.com/d/"
WINDOW = 900
# Key, caption and unit. A missing sensor reading is never plotted as zero.
SERIES = {
    "dbErrors": ("socket_errors_total", "Ошибки обмена за 10 с", "шт", "delta"),
    "ackErrors": ("command_errors_total", "Отказы команд за 10 с", "шт", "delta"),
    "api-errors": ("api_5xx_total", "Ответы 5xx за 10 с", "шт", "delta"),
    "deadlocks": ("pg_deadlocks_total", "Взаимоблокировки за 10 с", "шт", "delta"),
    "pg": ("pg_latency_ms", "Чтение PostgreSQL", "мс"),
    "pending": ("pending_commands", "Команды в очереди", "шт"),
    "backend": ("backend_up", "Доступность сервиса", "", "flag"),
    "controller": ("heartbeat_age_seconds", "Возраст heartbeat", "с"),
    "sampling": ("sample_age_seconds", "Возраст замера", "с"),
    "path-loss": ("path_loss_pct", "Запросы без ответа", "%"),
    "external": ("public_success", "Доступность HTTPS", "%"),
    "peer": ("peer_age_seconds", "Время без отчёта", "с"),
    "upload": ("spool", "Пакеты в очереди", "шт"),
    "ingestion": ("spool", "Пакеты в очереди", "шт"),
    "peer-tg": ("peer_telegram", "Связь с Telegram", "", "flag"),
    "ping": ("last_ping_ms", "Пинг ESP32", "мс"),
    "tank": ("tank_blocked", "Блокировка бака", "", "flag"),
    "run": ("pump", "Сигнал насоса", "", "flag"),
    "ota": ("ota", "Обновление прошивки", "", "flag"),
    "clock": ("clock_sync", "Синхронизация часов", "", "flag"),
    "cpu": ("cpu_used_pct", "Загрузка процессора", "%"),
    "disk": ("disk_free_bytes", "Свободно на диске", "ГиБ", "gib"),
    "ram": ("memory_available_bytes", "Доступная память", "МиБ", "mib"),
    "air": ("air_valid", "Сигнал SHT41", "", "flag"),
    "fault": ("device_fault", "Ошибка контроллера", "", "flag"),
}
for ch in "ABCDE":
    SERIES["probe" + ch] = ("probe_ok." + ch, "Сигнал щупа " + ch, "", "flag")
for target, label in {
    "site": "Сайт",
    "grafana": "Grafana",
    "api": "API",
    "mcp": "MCP",
}.items():
    SERIES[target] = SERIES["silent-" + target] = (
        "probe_confirmed_up." + target,
        label + " · доступность",
        "",
        "flag",
    )
for target in ("grafana", "site", "wss"):
    SERIES["tls-missing-" + target] = (
        "tls_reached." + target,
        "Проверка TLS · " + target,
        "",
        "flag",
    )
    SERIES["cert-" + target] = (
        "tls_days." + target,
        "Сертификат · " + target,
        "дн.",
    )
DEFAULT = ("condition", "Срабатывание проверки", "", "flag")


def keep(db, batch, checks):
    values = batch.latest.copy()
    values.update({"condition." + name: int(bad) for name, bad in checks.items()})
    t = batch.now // 1000
    with db:
        db.execute(
            "INSERT OR REPLACE INTO trend VALUES(?,?)",
            (t, json.dumps(values, separators=(",", ":"))),
        )
        db.execute("DELETE FROM trend WHERE t<?", (t - 3600,))


def history(db, event):
    end = int(event["when"])
    name = event["name"]
    metric = SERIES.get(name, DEFAULT)[0]
    mode = SERIES.get(name, DEFAULT)[3:]
    records = [
        (t, json.loads(data))
        for t, data in db.execute(
            "SELECT t,data FROM trend WHERE t BETWEEN ? AND ? ORDER BY t",
            (end - WINDOW - 20, end),
        )
    ]
    points = []
    prev = None
    for t, row in records:
        v = row.get(metric)
        if mode == ("delta",):
            x = v
            v = (
                max(0, v - prev[1])
                if prev and x is not None and t - prev[0] <= 20
                else None
            )
            prev = (t, x) if x is not None else None
        if v is None or t < end - WINDOW:
            continue
        if mode == ("mib",):
            v /= 1024**2
        if mode == ("gib",):
            v /= 1024**3
        points.append([t, round(v, 3)])
    if points:
        return points, False
    # Binary observations are useful even when the monitored service itself is down.
    k = "condition." + name
    points = [[t, r[k]] for t, r in records if k in r and t >= end - WINDOW]
    return points or [[end, int(event["kind"] != "close")]], True


def wall(t):
    return dt.datetime.fromtimestamp(t, MSK)


def link(event):
    board = (
        "pv-live"
        if event["name"]
        in {
            "controller",
            "sampling",
            "tank",
            "run",
            "ota",
            "clock",
            "air",
            "fault",
            "ping",
        }
        or event["name"].startswith("probe")
        else "pv-ops"
    )
    end = int(event["when"])
    return f"{ROOT}{board}/?from={(end - WINDOW) * 1000}&to={(end + 15) * 1000}"


def caption(e):
    label = {
        "open": "🔴 Сбой",
        "repeat": "🔴 Сбой продолжается",
        "close": "🟢 Восстановлено",
        "demo": "📊 Проверка уведомлений",
    }[e["kind"]]
    parts = [f"<b>{label}</b>  ·  <code>{e['uid']}</code>", html.escape(e["title"])]
    if e["detail"] and e["kind"] != "close":
        parts.append(html.escape(e["detail"]))
    started = wall(e["start"])
    ts = wall(e["when"])
    if e["kind"] == "demo":
        parts.append(f"{ts:%d.%m %H:%M:%S} МСК")
    elif e["kind"] == "close":
        parts.append(
            f"Начало {started:%d.%m %H:%M:%S}  ·  закрыт {ts:%d.%m %H:%M:%S} МСК"
        )
    else:
        parts.append(f"Начало {started:%d.%m %H:%M:%S} МСК")
    return "\n".join(parts)


def render(e):
    from PIL import Image, ImageDraw, ImageFont

    _, label, unit, *mode = (
        DEFAULT if e.get("binary") else SERIES.get(e["name"], DEFAULT)
    )
    data = e["points"]
    end = int(e["when"])
    start = end - WINDOW
    accent = {"close": "#67e3b2", "demo": "#ff824f"}.get(e["kind"], "#ff7457")
    bg = "#10151c"
    im = Image.new("RGB", (1120, 530), bg)
    d = ImageDraw.Draw(im)
    fonts = {}

    def text(x, y, s, size, color="#eff3f6", bold=False, anchor="lm"):
        key = (size, bold)
        if key not in fonts:
            fn = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
            f = Path(__file__).with_name(fn)
            fonts[key] = ImageFont.truetype(str(f) if f.exists() else fn, size)
        d.text((x, y), str(s), font=fonts[key], fill=color, anchor=anchor)

    def fmt(v):
        return f"{v:.2f}".rstrip("0").rstrip(".").replace(".", ",")

    for i in range(3):
        x, y = 44 + 20 * i, 51 - 8 * i
        d.polygon(
            [(x, y), (x + 10, y - 10), (x + 23, y - 10), (x + 13, y)], fill="#ff6929"
        )
    text(128, 39, "POLIVALKA    /    ALERTS", 20, "#afbdd0", True)
    text(1076, 39, e["uid"], 21, accent, True, "rm")
    text(42, 105, label, 36, bold=True)
    last = data[-1][1]
    value = fmt(last) + (" " + unit if unit else "")
    if mode == ["delta"]:
        value = "Σ " + fmt(sum(v for _, v in data)) + " за 15 мин"
    text(1076, 105, value, 32, accent, True, "rm")
    left, right, top, bottom = 108, 1066, 176, 446
    peak = max(v for _, v in data)
    high = 1 if mode == ["flag"] else max(peak, 1)
    if high > 4:
        base = 10 ** max(0, math.floor(math.log10(high)) - 1)
        high = math.ceil(high / base) * base

    def x(t):
        return round(left + (t - start) / WINDOW * (right - left))

    def y(v):
        return round(bottom - (bottom - top) * v / high)

    if e["kind"] != "demo":
        x0 = max(left, min(right - 3, x(e["start"])))
        d.rectangle((x0, top, right, bottom), fill="#261e24")
        d.line((x0, top, x0, bottom), fill="#b8594d", width=2)
    for i in range(3):
        val = high * i / 2
        d.line((left, y(val), right, y(val)), fill="#344051", width=2)
        if i != 1 or (mode != ["flag"] and (mode != ["delta"] or high % 2 == 0)):
            text(left - 20, y(val), fmt(val), 19, "#a9b8cd", anchor="rm")
    for i in range(6):
        t = start + 180 * i
        text(x(t), 490, wall(t).strftime("%H:%M"), 20, "#abbad0", anchor="mm")
    prev = None
    for t, v in data:
        px, py = x(t), y(v)
        if mode == ["delta"]:
            d.rectangle(
                (px - 4, py - 1, px + 4, bottom + 1), fill=accent if v else "#556373"
            )
            continue
        if prev is not None and t - prev[0] <= 23:
            a, b = x(prev[0]), y(prev[1])
            coords = [a, b, px, b, px, py] if mode == ["flag"] else [a, b, px, py]
            d.line(coords, fill=accent, width=5)
        else:
            d.ellipse((px - 3, py - 3, px + 3, py + 3), fill=accent)
        prev = (t, v)
    if mode != ["delta"]:
        d.ellipse(
            (px - 8, py - 8, px + 8, py + 8), fill=accent, outline="#FFFFFF", width=2
        )
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=92, subsampling=0)
    return buf.getvalue()
