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


# Only limits directly comparable with the plotted series. Disk, heartbeat,
# certificate and HTTP checks, for example, can fail for other reasons.
LIMITS = {
    "cpu": (">", 95),
    "ram": ("<", 75),
    "ping": (">", 1000),
    "pg": (">", 500),
    "peer": (">", 55),
    "sampling": ("≥", 90),
    "path-loss": ("≥", 30),
}
# Raw states 0 and 1, then the normal state. For example, a set bit
# indicates a healthy probe but an active lockout for the tank.
FLAGS = {
    None: ("Норма", "Отказ", 0),
    "tank": ("Снята", "Активна", 0),
    "fault": ("Нет", "Есть", 0),
    "run": ("Выкл.", "Вкл.", 0),
    "ota": ("Нет", "Идёт", 0),
    "clock": ("Нет", "Есть", 1),
    "peer-tg": ("Нет", "Есть", 1),
    "air": ("Нет", "Есть", 1),
    **{"probe" + ch: ("Нет", "Есть", 1) for ch in "ABCDE"},
}
FG, MUTED = "#f2f6fd", "#a2b1c7"
BLUE, GREEN, RED, AMBER = "#58caff", "#53dfb0", "#ff7287", "#d7aa66"


def threshold(name, kind):
    if name == "path-loss" and kind == "close":
        return "≤", 10
    return LIMITS.get(name)


def fmt(v):
    if abs(v) >= 1_000_000:
        return f"{v:.2g}".replace(".", ",")
    return f"{v:,.2f}".rstrip("0").rstrip(".").replace(",", " ").replace(".", ",")


def scale(peak, integers):
    """Choose 3–5 divisions where possible, keeping event counts integral."""
    raw = max(peak, 1) / 4
    base = 10 ** math.floor(math.log10(raw))
    step = next(base * n for n in (1, 2, 2.5, 5, 10) if base * n >= raw)
    if integers:
        step = math.ceil(step)
    return step, max(1, math.ceil(peak / step))


def segments(data):
    # Local observations normally arrive every 10 s. Leave holes for missed
    # readings and show infrequent samples (such as TLS) as isolated dots.
    segment = []
    for point in data:
        if segment and point[0] - segment[-1][0] > 15:
            yield segment
            segment = []
        segment.append(point)
    if segment:
        yield segment


def curve(im, data, x, y, top, bottom):
    from PIL import Image, ImageChops, ImageDraw, ImageFilter

    # Supersample just the opacity masks, within the agent's memory budget.
    shape = (im.width, bottom - top + 50)
    size = (2 * shape[0], 2 * shape[1])
    fill, stroke = (Image.new("L", size) for _ in range(2))
    area, line = ImageDraw.Draw(fill), ImageDraw.Draw(stroke)
    offset = top - 25
    for group in segments(data):
        pts = [(2 * x(t), 2 * (y(v) - offset)) for t, v in group]
        if len(pts) == 1:
            a, b = pts[0]
            line.ellipse((a - 11, b - 11, a + 11, b + 11), fill=255)
        else:
            floor = 2 * (bottom - offset)
            area.polygon([(pts[0][0], floor), *pts, (pts[-1][0], floor)], fill=255)
            line.line(pts, fill=255, width=13, joint="curve")
    stroke = stroke.resize(shape, Image.LANCZOS)
    glow = stroke.filter(ImageFilter.GaussianBlur(8))
    gradient = Image.linear_gradient("L").point(lambda v: 110 - v * 0.4)
    area = ImageChops.multiply(fill.resize(shape), gradient.resize(shape))
    mask = ImageChops.lighter(stroke, ImageChops.add(area, glow))
    im.paste(BLUE, (0, offset, im.width, offset + mask.height), mask)
    a, b = x(data[-1][0]), y(data[-1][1])
    draw = ImageDraw.Draw(im)
    draw.ellipse((a - 13, b - 13, a + 13, b + 13), BLUE, FG, width=4)


def card_font(size, weight, mono=False):
    """Use the same local typefaces as the panel, with the original fallback."""
    from PIL import ImageFont

    root = Path(__file__).parent
    name = "IBMPlexMono-Medium.ttf" if mono else "Manrope.ttf"
    try:
        face = ImageFont.truetype(str(root / "fonts" / name), size)
        if not mono:
            face.set_variation_by_axes([weight])
        return face
    except (OSError, ValueError, AttributeError):
        name = "DejaVuSans-Bold.ttf" if weight >= 650 else "DejaVuSans.ttf"
        path = root / name
        return ImageFont.truetype(str(path) if path.exists() else name, size)


def render(e):
    from PIL import Image, ImageDraw, ImageOps

    fallback = e.get("binary") or e["name"] not in SERIES
    name = None if fallback else e["name"]
    _, label, unit, *mode = SERIES.get(name, DEFAULT)
    data = e["points"]
    end = int(e["when"])
    start = end - WINDOW
    kind = e["kind"]
    flag, bars = mode == ["flag"], mode == ["delta"]
    limit = threshold(name, kind)
    status, accent, tint = {
        "open": ("Сбой", RED, "#3b222e"),
        "repeat": ("Повтор", RED, "#3b222e"),
        "close": ("Закрыт", GREEN, "#163832"),
        "demo": ("Тест", BLUE, "#1a334b"),
    }[kind]
    backdrop = ImageOps.colorize(Image.linear_gradient("L"), "#171f30", "#0c111b")
    im = backdrop.resize((1200, 750))
    d = ImageDraw.Draw(im)
    fonts = {}

    def font(size, weight=550, mono=False):
        key = (size, weight, mono)
        if key not in fonts:
            fonts[key] = card_font(*key)
        return fonts[key]

    def text(x, y, s, size, color=FG, weight=550, anchor="lm", mono=False):
        d.text((x, y), s, font=font(size, weight, mono), fill=color, anchor=anchor)

    # Header and current value.
    for i in range(3):
        a, b = 46 + 25 * i, 77 - 9 * i
        d.polygon(
            [(a, b), (a + 18, b - 18), (a + 36, b - 18), (a + 18, b)], fill="#ff672d"
        )
    if bars:
        label = label.removesuffix(" за 10 с")
    text(154, 57, label, 48, weight=680)
    pill = 1152 - round(font(34, 650).getlength(status)) - 84
    d.rounded_rectangle((pill, 27, 1152, 93), radius=33, fill=tint)
    d.ellipse((pill + 24, 51, pill + 42, 69), accent)
    text(pill + 57, 58, status, 34, accent, 650)

    last_t, last = data[-1]
    if flag:
        *states, healthy = FLAGS.get(name, ("Отказ", "Норма", 1))
        value = states[int(bool(last))]
    elif bars:
        value, unit = fmt(sum(v for _, v in data)), "за 15 мин"
    else:
        value = fmt(last)
    unit_size = 42 if bars else 54
    available = 630 - font(unit_size, 600).getlength(unit)
    size = min(116, int(116 * available / font(116, 650).getlength(value)))
    text(44, 216, value, size, FG, 650, "ls")
    unit_x = 62 + round(font(size, 650).getlength(value))
    text(unit_x, 216, unit, unit_size, MUTED, 600, "ls")

    legend = []
    if end - last_t > 15 and not bars:
        legend.append((MUTED, "Замер", f"{wall(last_t):%H:%M:%S}"))
    if limit:
        op, v = limit
        key = "Возврат" if name == "path-loss" and kind == "close" else "Порог"
        legend.append((AMBER, key, f"{op} {fmt(v)} {unit}"))
    if kind != "demo":
        stamp = "%H:%M:%S" if e["start"] >= start else "%d.%m %H:%M"
        legend.append((RED, "Начало", wall(e["start"]).strftime(stamp)))
    for i, (color, title, detail) in enumerate(legend):
        cy = 174 + 52 * i - 26 * (len(legend) - 1)
        text(777, cy - 1, title, 34, MUTED)
        text(1152, cy, detail, 32, "#ccd6e5", anchor="rm", mono=True)
        if color == AMBER:
            for j in range(3):
                d.line((709 + j * 18, cy, 720 + j * 18, cy), color, width=4)
        elif color == RED and e["start"] >= start:
            d.line((733, cy - 14, 733, cy + 14), color, width=4)
            d.ellipse((726, cy - 16, 740, cy - 2), color)

    # Grid and incident marker. The tint extends to notification time, which
    # can include the confirmation period after the metric recovered.
    top, bottom, right = 283, 573, 1100
    peak = max(v for _, v in data)
    step, count = scale(max(peak, limit[1] if limit else 0), bars or unit == "шт")
    ticks = states if flag else [fmt(step * i) for i in range(count + 1)]
    left = 70 + round(max(font(32, mono=not flag).getlength(s) for s in ticks))

    def x(t):
        return round(left + (t - start) / WINDOW * (right - left))

    def y(v):
        if flag:
            return top + 60 if v else bottom - 60
        return round(bottom - (bottom - top) * v / (step * count))

    if kind != "demo":
        x0 = max(left, min(right, x(e["start"])))
        d.rectangle((x0, top, right, bottom), fill="#281e2c")
    for i in range(6):
        t = start + WINDOW * i // 5
        d.line((x(t), top, x(t), bottom), "#252e3d", width=2)
        text(x(t), 625, f"{wall(t):%H:%M}", 32, MUTED, anchor="mm", mono=True)
    for i, tick in enumerate(ticks):
        ty = y(step * i)
        d.line((left, ty, right, ty), "#2d3747", width=2)
        text(left - 24, ty, tick, 32, MUTED, anchor="rm", mono=not flag)
    if limit:
        ty = y(limit[1])
        for a in range(left, right, 28):
            d.line((a, ty, min(right, a + 16), ty), AMBER, width=3)
    if kind != "demo" and e["start"] >= start:
        d.line((x0, top - 12, x0, bottom), RED, width=3)
        d.ellipse((x0 - 7, top - 14, x0 + 7, top), RED)

    if flag:
        for group in segments(data):
            for i, (t, v) in enumerate(group):
                state = int(bool(v))
                ty = y(state)
                color = GREEN if state == healthy else RED
                a = x(t)
                b = x(group[i + 1][0]) if i + 1 < len(group) else a + 7
                d.rounded_rectangle(
                    (a, ty - 26, max(a + 1, b - 2), ty + 26), radius=3, fill=color
                )
    elif bars:
        for t, v in data:
            a = x(t)
            d.rectangle((a - 4, y(v) - 2, a + 4, bottom + 2), BLUE if v else "#7588a0")
    else:
        curve(im, data, x, y, top, bottom)

    d.line((48, 670, 1152, 670), "#252e3d", width=2)
    text(48, 708, e["uid"], 29, MUTED, mono=True)
    period = "Шаг 10 с" if bars else "15 мин"
    text(1152, 708, f"{period}  ·  МСК", 29, MUTED, anchor="rm", mono=True)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=93, subsampling=0)
    return buf.getvalue()
