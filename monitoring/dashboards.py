"""Generate two provisioned, linked Grafana dashboards. Python 3.10+."""

import json
from pathlib import Path

DS = {"type": "prometheus", "uid": "pv-metrics"}
WEB = "https://polivalka.appxpy.com"
DASHES = {"pv-live": "Растения и полив", "pv-ops": "Инфраструктура"}
GREEN = "#63D9AB"
TEAL = "#63CCDF"
GOLD = "#FFB55C"
LILAC = "#B69AFF"
RED = "#F56D7D"
BLUE = "#78A6FF"
GRAY = "#96A7BB"
COLORS = [GREEN, GOLD, TEAL, LILAC, RED, BLUE]


def choices(text, colors):
    return [
        {
            "type": "value",
            "options": {
                str(i): {"index": i, "text": t, "color": colors[i]}
                for i, t in enumerate(text)
            },
        }
    ]


def now(name):
    return "last_over_time(pv_" + name + "[50s])"


def target(expression, legend, i, instant):
    return {
        "datasource": DS,
        "refId": chr(65 + i),
        "expr": expression,
        "legendFormat": legend,
        "range": not instant,
        "instant": instant,
        "editorMode": "code",
        "format": "time_series",
    }


class Board:
    def __init__(self, uid):
        self.uid = uid
        self.y = 0
        self.panels = []

    def add(self, title, kind, width, height, **params):
        x = self.x
        assert x + width <= 24
        self.panels.append(
            dict(
                id=len(self.panels) + 1,
                type=kind,
                title=title,
                gridPos={"x": x, "y": self.y, "w": width, "h": height},
                **params,
            )
        )
        self.x += width
        if self.x == 24:
            self.y += height
            self.x = 0

    x = 0

    def row(self, title):
        assert not self.x
        self.add(title, "row", 24, 1, collapsed=False, panels=[])

    def stat(
        self,
        title,
        q,
        color=GREEN,
        unit="none",
        dec=0,
        *,
        mapping=None,
        desc="",
        width=4,
        limits=None,
        name=False,
        empty="—",
    ):
        if not any(s in q for s in " ("):
            q = now(q)
        steps = [{"color": color, "value": None}]
        if limits:
            steps.extend({"value": n, "color": c} for n, c in limits)
        defaults = {
            "unit": unit,
            "decimals": dec,
            "noValue": empty,
            "color": {"mode": "thresholds"},
            "mappings": mapping or [],
            "thresholds": {"mode": "absolute", "steps": steps},
        }
        options = {
            "reduceOptions": {"calcs": ["lastNotNull"], "values": False, "fields": ""},
            "orientation": "horizontal",
            "textMode": "name" if name else "value",
            "colorMode": "value",
            "graphMode": "none",
            "justifyMode": "auto",
            "wideLayout": True,
            "showPercentChange": False,
            "text": {"valueSize": 23 if width >= 6 else 19},
        }
        self.add(
            title,
            "stat",
            width,
            3,
            description=desc,
            datasource=DS,
            options=options,
            fieldConfig={"defaults": defaults, "overrides": []},
            targets=[target(q, "v{{version}}" if name else title, 0, True)],
        )

    def graph(
        self,
        title,
        lines,
        unit="short",
        dec=0,
        *,
        width=12,
        height=8,
        desc="",
        floor=None,
        ceil=None,
        bars=False,
        step=False,
        fill=10,
        gap=False,
        legend=True,
        smooth=False,
    ):
        overrides = []
        targets = []
        for i, line in enumerate(lines):
            label, expr, *color = line
            targets.append(target(expr, label, i, False))
            if color or "{{" not in label:
                overrides.append(
                    {
                        "matcher": {"id": "byFrameRefID", "options": chr(65 + i)},
                        "properties": [
                            {
                                "id": "color",
                                "value": {
                                    "mode": "fixed",
                                    "fixedColor": color[0] if color else COLORS[i],
                                },
                            }
                        ],
                    }
                )
        custom = {
            "axisPlacement": "auto",
            "axisLabel": "",
            "axisColorMode": "text",
            "axisCenteredZero": False,
            "axisBorderShow": False,
            "drawStyle": "bars" if bars else "line",
            "barAlignment": 0,
            "lineInterpolation": "stepAfter"
            if step
            else ("smooth" if smooth else "linear"),
            "lineWidth": 1 if bars else 2,
            "fillOpacity": 70 if bars else fill,
            "gradientMode": "opacity" if fill else "none",
            "spanNulls": gap,
            "showPoints": "never",
            "pointSize": 3,
            "stacking": {"mode": "none", "group": "A"},
            "scaleDistribution": {"type": "linear"},
            "thresholdsStyle": {"mode": "off"},
            "hideFrom": {"viz": False, "legend": False, "tooltip": False},
        }
        defaults = {
            "unit": unit,
            "decimals": dec,
            "noValue": "—",
            "color": {"mode": "palette-classic"},
            "custom": custom,
            "thresholds": {
                "mode": "absolute",
                "steps": [{"color": "green", "value": None}],
            },
        }
        if floor is not None:
            defaults["min"] = floor
        if ceil is not None:
            defaults["max"] = ceil
        options = {
            "legend": {
                "displayMode": "table",
                "placement": "bottom",
                "showLegend": legend,
                "calcs": ["lastNotNull", "min", "max"],
            },
            "tooltip": {"mode": "multi", "sort": "desc", "hideZeros": False},
        }
        self.add(
            title,
            "timeseries",
            width,
            height,
            description=desc,
            datasource=DS,
            targets=targets,
            maxDataPoints=850,
            interval="10s",
            options=options,
            fieldConfig={"defaults": defaults, "overrides": overrides},
        )

    def save(self):
        assert self.x == 0
        links = [
            {
                "type": "link",
                "title": v,
                "url": "/d/" + k + "/",
                "icon": "dashboard",
                "keepTime": False,
                "targetBlank": False,
            }
            for k, v in DASHES.items()
            if k != self.uid
        ]
        links.extend(
            {
                "type": "link",
                "title": title,
                "url": url,
                "icon": "external link",
                "targetBlank": True,
            }
            for title, url in [("Датчики", WEB + "/sensors"), ("Управление", WEB + "/")]
        )
        body = {
            "id": None,
            "uid": self.uid,
            "title": "Поливалка · " + DASHES[self.uid],
            "editable": False,
            "description": "Показания ESP32 и контроль двух точек наблюдения • Москва",
            "timezone": "Europe/Moscow",
            "schemaVersion": 41,
            "tags": ["Polivalka"],
            "refresh": "15s",
            "time": {
                "from": "now-6h" if self.uid == "pv-live" else "now-1h",
                "to": "now",
            },
            "timepicker": {
                "refresh_intervals": ["10s", "15s", "30s", "1m", "5m", "15m"]
            },
            "graphTooltip": 1,
            "links": links,
            "panels": self.panels,
            "version": 1,
            "templating": {"list": []},
            "annotations": {"list": []},
        }
        p = Path(__file__).parent / "boards" / (self.uid + ".json")
        p.write_text(json.dumps(body, ensure_ascii=False, indent=2) + "\n")
        print(self.uid, len(self.panels), "panels")


FLAG = choices(["Нет связи", "На связи"], [RED, GREEN])
OK = choices(["Сбой", "В норме"], [RED, GREEN])
PHASE = choices(
    [
        "Ожидание",
        "Подготовка",
        "Открытие",
        "Полив",
        "Слив",
        "Сброс",
        "Ошибка",
        "Настройка",
    ],
    [GREEN, TEAL, GOLD, TEAL, TEAL, BLUE, RED, LILAC],
)
INC = choices(["В норме"], [GREEN])
ADC = "suffix:АЦП"
PLANTS = [("A", "Фикус", GREEN), ("B", "Бонсай", GOLD)]
REGIONS = [("ru", "Россия", GREEN), ("us", "США", BLUE)]


def zones(metric, fn=lambda m: m):
    return [
        (label, fn("pv_" + metric + '{zone="' + z + '"}'), c) for z, label, c in REGIONS
    ]


def live():
    b = Board("pv-live")
    b.row("01    /    Сейчас")
    b.stat("ESP32", "controller_up", mapping=FLAG, width=6)
    b.stat("Режим", "phase", mapping=PHASE, width=6)
    b.stat(
        "Пинг ESP32",
        "last_ping_ms",
        TEAL,
        "suffix:мс",
        width=6,
        limits=[(300, GOLD), (1000, RED)],
    )
    b.stat(
        "Алерты",
        "sum(" + now("incidents") + ") + (2-count(" + now("incidents") + "))",
        RED,
        mapping=INC,
        width=6,
        desc="Открытые инциденты. Также учитывается отсутствие отчёта одного из двух агентов.",
    )
    b.row("02    /    Грунт    ·    датчики A и B")
    for ch, name, c in PLANTS:
        m = 'pv_soil_observed_adc{channel="' + ch + '"}'
        b.stat(
            name + "  ·  " + ch,
            f"last_over_time({m}[90s])",
            c,
            ADC,
            width=6,
            desc="Сырые единицы АЦП. Сравнивай показания одного и того же щупа в одном положении.",
        )
        b.stat(
            "Δ за час  ·  " + ch,
            f"avg_over_time({m}[5m]) - avg_over_time({m}[5m] offset 1h)",
            c,
            ADC,
            1,
            width=6,
            desc="Разница двух пятиминутных средних с интервалом в час. Положительная динамика обычно соответствует подсыханию.",
        )
    for ch, name, c in PLANTS:
        m = 'pv_soil_observed_adc{channel="' + ch + '"}'
        b.graph(
            name + "   /   грунт",
            [
                ("Щуп " + ch, f"last_over_time({m}[75s])", c),
                (
                    "Среднее 5 мин",
                    f"avg_over_time({m}[5m])",
                    BLUE if ch == "A" else LILAC,
                ),
            ],
            ADC,
            height=9,
            desc="Меньшее значение обычно соответствует более влажному грунту. Участки без контакта скрыты здесь и видны на графике сырых замеров ниже. Перестановка щупа меняет базовую линию.",
            fill=7,
        )
    b.row("03    /    Микроклимат    ·    SHT41")
    b.stat("Воздух", "last_over_time(pv_air_celsius[90s])", GOLD, "celsius", 2, width=6)
    b.stat(
        "Влажность воздуха",
        "last_over_time(pv_air_humidity_pct[90s])",
        TEAL,
        "percent",
        1,
        width=6,
    )
    b.stat(
        "Минимум за 24 ч",
        "min_over_time(pv_air_celsius[24h])",
        BLUE,
        "celsius",
        1,
        width=6,
    )
    b.stat(
        "Максимум за 24 ч",
        "max_over_time(pv_air_celsius[24h])",
        GOLD,
        "celsius",
        1,
        width=6,
    )
    b.graph(
        "Температура воздуха",
        [("SHT41", "last_over_time(pv_air_celsius[75s])", GOLD)],
        "celsius",
        2,
    )
    b.graph(
        "Относительная влажность",
        [("SHT41", "last_over_time(pv_air_humidity_pct[75s])", TEAL)],
        "percent",
        1,
    )
    b.row("04    /    Вода и приводы")
    b.stat(
        "За 24 ч",
        "sum(sum_over_time(pv_water_ml[24h])) or vector(0)",
        TEAL,
        "suffix:мл",
        desc="Сумма завершённых доз с указанным объёмом. Расчёт по времени, без расходомера.",
    )
    b.stat("Доз за неделю", "sum(count_over_time(pv_water_ml[7d])) or vector(0)", TEAL)
    b.stat("Расход", "ms_per_ml", BLUE, "suffix:мс/мл")
    b.stat("Расписания", "schedules", LILAC)
    b.stat("Пауза", "paused", mapping=choices(["Снята", "Пауза"], [GREEN, GOLD]))
    b.stat(
        "Контроль бака",
        "tank_sensor",
        mapping=choices(["Ручной", "Датчик"], [GRAY, TEAL]),
        desc="Ручной режим не сообщает фактический уровень воды.",
    )
    b.graph(
        "Завершённые поливы   /   последние 7 суток",
        [("Канал {{channel}}", "sum_over_time(pv_water_ml[1h])")],
        "suffix:мл",
        bars=True,
        floor=0,
        desc="Суммарный расчётный объём завершённых доз за каждый час. Пустой час означает отсутствие записей.",
    )
    b.panels[-1].update(timeFrom="7d", interval="1h")
    b.panels[-1]["targets"][0]["interval"] = "1h"
    b.graph(
        "Состояние контроллера",
        [
            ("Насос", "pv_pump", TEAL),
            ("Пауза", "pv_paused", LILAC),
            ("Блокировка бака", "pv_tank_blocked", RED),
            ("ШИМ A", 'pv_pwm{channel="A"}', GOLD),
        ],
        "none",
        step=True,
        floor=0,
        ceil=1.2,
        desc="Снимок каждые 10 с. Короткие импульсы могут не попасть в выборку. Точный факт завершения смотри по журналу.",
    )
    for ch, name, c in PLANTS:
        b.stat(
            name + "  ·  клапан " + ch,
            'valve_enabled{channel="' + ch + '"}',
            mapping=choices(["Отключён", "Доступен"], [GRAY, c]),
        )
        b.stat(
            "Открытие  ·  " + ch,
            'open_us{channel="' + ch + '"}',
            c,
            "suffix:мкс",
            desc="Заданное значение, даже если привод отключён.",
        )
        b.stat(
            "Закрытие  ·  " + ch,
            'closed_us{channel="' + ch + '"}',
            c,
            "suffix:мкс",
            desc="Заданное значение, без физической обратной связи.",
        )
    b.row("05    /    ESP32    ·    транспорт и качество данных")
    for ch, name, c in PLANTS:
        b.stat(
            "Сигнал  ·  " + ch,
            'probe_ok{channel="' + ch + '"}',
            mapping=choices(["Проверить", "Есть"], [RED, GREEN]),
            desc="Есть значение между 100 и 4090. Это проверка контакта, не калибровка влажности.",
        )
    b.stat("Замер", "sample_age_seconds", TEAL, "s", limits=[(30, GOLD), (90, RED)])
    b.stat(
        "Насос",
        "pump",
        mapping=choices(["Выкл", "Вкл"], [GRAY, TEAL]),
        desc="Команда насосу без обратной связи.",
    )
    b.stat("Очередь", "queue", GOLD)
    b.stat(
        "Бак",
        "tank_blocked",
        mapping=choices(["Без блока", "Блок"], [GREEN, RED]),
        desc="Блокировка по воде. Не определяет реальный объём в баке.",
    )
    b.stat("Прошивка", "firmware", LILAC, name=True)
    b.stat("OTA", "ota", mapping=choices(["Простой", "Обновление"], [GRAY, TEAL]))
    b.stat("Часы", "clock_sync", mapping=OK)
    b.stat(
        "Heartbeat",
        "heartbeat_age_seconds",
        GREEN,
        "s",
        1,
        limits=[(6, GOLD), (60, RED)],
    )
    b.stat(
        "Обрывы 24ч",
        "gaps_24h",
        GOLD,
        desc="Завершившиеся простои с паузой heartbeat дольше 60 секунд.",
    )
    b.stat("Период", "last_over_time(pv_sample_period_seconds[90s])", TEAL, "s")
    b.graph(
        "Время обмена ESP32",
        [
            ("Последний", "last_over_time(pv_ping_ms[15s])", TEAL),
            ("p95 за минуту", "quantile_over_time(0.95,pv_ping_ms[1m])", GOLD),
            ("Пик за минуту", "max_over_time(pv_ping_ms[1m])", RED),
        ],
        "ms",
        floor=0,
    )
    b.graph(
        "Доставка показаний в PostgreSQL",
        [("От замера до записи", "last_over_time(pv_delivery_ms[75s])", BLUE)],
        "ms",
        desc="Разница часов контроллера и момента фиксации в БД. Включает дискретность часов ESP32.",
    )
    b.graph(
        "Сырые показания  ·  включая отключения",
        [("Канал {{channel}}", "last_over_time(pv_soil_adc[75s])")],
        ADC,
        floor=0,
        desc="Низкие значения при отключённом щупе не означают мокрую землю.",
    )
    b.graph(
        "Запись измерений",
        [("Выборок за 5 минут", "count_over_time(pv_sample[5m])", TEAL)],
        "short",
        step=True,
        floor=0,
        desc="При шаге 10 секунд ожидается 30 точек за 5 минут, при прежнем шаге 60 секунд — 5.",
    )
    b.row("06    /    История связи    ·    пропуск heartbeat от минуты")
    for duration, label in [("1h", "Час"), ("24h", "Сутки"), ("7d", "Неделя")]:
        b.stat(
            label,
            f"100*avg_over_time(pv_heartbeat_present[{duration}])",
            RED,
            "percent",
            2,
            width=6,
            limits=[(95, GOLD), (99.5, GREEN)],
            desc="Доля наблюдений с heartbeat за последнюю минуту. До запуска мониторинга восстановлена с шагом 10 с из журнала обрывов.",
        )
    b.stat(
        "Наблюдали за 7 дней",
        "count_over_time(pv_heartbeat_present[7d])/360",
        TEAL,
        "suffix:ч",
        1,
        width=6,
        desc="Сколько часов за последнюю неделю покрыто наблюдениями. Пропуски мониторинга исключены.",
    )
    b.graph(
        "Доступность ESP32   /   7 суток",
        [
            (
                "Доступность за 15 минут",
                "100*avg_over_time(pv_heartbeat_present[15m])",
                GREEN,
            )
        ],
        "percent",
        1,
        width=24,
        floor=0,
        ceil=100,
        step=True,
        fill=22,
        desc="За каждый интервал учитываются только известные точки. Проверки опираются на время последнего снимка на сервере.",
    )
    b.panels[-1].update(timeFrom="7d")
    b.save()


def infra():
    b = Board("pv-ops")
    b.row("01    /    Доступность    ·    проверка из США")
    for target_id, label in [
        ("site", "Поливалка"),
        ("api", "API"),
        ("mcp", "MCP"),
        ("grafana", "Grafana"),
    ]:
        b.stat(
            label,
            'probe_confirmed_up{zone="us",target="' + target_id + '"}',
            mapping=OK,
            desc="Один повтор при отсутствии ответа. Сайт и Grafana должны вернуть HTTP 200 и корректное содержимое. Для API и MCP без ключа ожидается 401.",
        )
    b.stat("Бэкенд", 'backend_up{zone="ru"}', mapping=OK)
    b.stat("Метрики", 'backend_up{zone="us"}', mapping=OK)
    b.graph(
        "Проверки HTTPS из США",
        [("{{target}}", 'last_over_time(pv_probe_ms{zone="us"}[40s])')],
        "ms",
        floor=0,
        height=9,
        desc="Полный запрос с DNS, новым TLS-соединением и получением тела.",
    )
    b.graph(
        "Точки наблюдения  /  веб-панель",
        [
            (
                label,
                'last_over_time(pv_probe_ms{target="site",zone="' + z + '"}[40s])',
                c,
            )
            for z, label, c in REGIONS
        ],
        "ms",
        height=9,
        desc="Россия проверяет локальный HTTPS-вход с тем же SNI. США проверяют публичный DNS и весь внешний маршрут.",
    )
    b.graph(
        "Доступность за 5 минут  /  США",
        [("{{target}}", '100 * avg_over_time(pv_probe_up{zone="us"}[5m])')],
        "percent",
        1,
        step=True,
        floor=0,
        ceil=100,
        desc="Доля успешных ответов из фактически выполненных запросов. Пробел означает отсутствие наблюдений.",
    )
    b.graph(
        "Фазы запроса сайта  /  США",
        [
            ("До завершения TLS", 'pv_probe_tls_ms{target="site",zone="us"}', BLUE),
            ("До первого байта", 'pv_probe_ttfb_ms{target="site",zone="us"}', GOLD),
            ("Полный ответ", 'pv_probe_ms{target="site",zone="us"}', GREEN),
        ],
        "ms",
        floor=0,
    )
    b.graph(
        "США   /   без HTTP-ответа с первой попытки",
        [("Доля за 5 мин", 'pv_path_loss_pct{zone="us"}', GOLD)],
        "percent",
        1,
        step=True,
        floor=0,
        ceil=100,
        desc="Общая доля запросов, для которых не удалось получить ответ. Включает ошибки DNS, соединения, TLS и чтения. Тревога от 30%, восстановление при 10% и ниже.",
    )
    b.graph(
        "США   /   доступность с одной повторной попыткой",
        [("{{target}}", '100 * avg_over_time(pv_probe_confirmed_up{zone="us"}[5m])')],
        "percent",
        1,
        step=True,
        floor=0,
        ceil=100,
        desc="Если ответа нет, проверяем ещё раз. Неверный HTTP-код или содержимое фиксируются сразу. Для сравнения выше приведён результат первой попытки.",
    )
    for t, label in [("site", "Сайт"), ("wss", "ESP32 / WSS"), ("grafana", "Grafana")]:
        tag = '{target="' + t + '"}'
        verified = f"last_over_time(pv_tls_verified{tag}[30m])"
        b.stat(
            "TLS  ·  " + label,
            f"(last_over_time(pv_tls_days{tag}[30m]) and ({verified} == 1)) or (({verified} == 0) - 1)",
            RED,
            "suffix:дн.",
            1,
            limits=[(7, GOLD), (14, GREEN)],
            desc="Последняя проверка за 30 минут. При сетевой ошибке повторяем через минуту. −1 означает ошибку проверки сертификата.",
            width=8,
        )
    b.row("02    /    Уведомления    ·    взаимный контроль")
    for z, label, c in REGIONS:
        b.stat(
            "Агент  ·  " + label,
            "time() - " + now('collector_timestamp_seconds{zone="' + z + '"}'),
            GREEN,
            "s",
            limits=[(30, GOLD), (45, RED)],
            empty="Нет данных",
            desc="Время с последнего пакета по часам узла.",
        )
        b.stat(
            "Telegram  ·  " + label,
            'telegram_up{zone="' + z + '"}',
            mapping=OK,
            desc="Проверка авторизации Bot API каждые две минуты.",
        )
        b.stat("Алерты  ·  " + label, 'incidents{zone="' + z + '"}', RED, mapping=INC)
    b.graph(
        "Между регионами",
        [("Возраст пакета из России", "pv_peer_age_seconds", BLUE)],
        "s",
        1,
        floor=0,
    )
    b.graph(
        "Локальный буфер  /  пакеты",
        zones("spool"),
        "short",
        step=True,
        floor=0,
        desc="Неотправленные пакеты хранятся в SQLite. Предельный размер очереди на узел — 2160 пакетов.",
    )
    b.graph(
        "Доставка уведомлений  /  очередь",
        zones("notifications_pending"),
        "short",
        step=True,
        floor=0,
        desc="События ожидают доставки в Telegram, включая сообщения о восстановлении.",
    )
    b.graph("Алерты по регионам", zones("incidents"), "short", step=True, floor=0)
    b.row("03    /    Веб-приложение и ESP32")
    b.stat("Процесс Go", "app_uptime_seconds", GREEN, "s", 1)
    b.stat("Горутины", "goroutines", BLUE)
    b.stat("Память Go", "heap_bytes", LILAC, "bytes", 1)
    b.stat(
        "Сеансы ESP32",
        "socket_connections_total",
        TEAL,
        desc="С начала текущего процесса.",
    )
    b.stat(
        "Ошибки ESP32",
        "command_errors_total",
        GOLD,
        desc="Отрицательные ответы платы с начала текущего процесса.",
    )
    b.stat("Ожидают выдачи", "pending_commands", GOLD)
    b.graph(
        "API панели  /  запросов в минуту",
        [
            ("Все", "60*rate(pv_api_requests_total[2m])", TEAL),
            ("4xx", "60*rate(pv_api_4xx_total[2m])", GOLD),
            ("5xx", "60*rate(pv_api_5xx_total[2m])", RED),
        ],
        "short",
        1,
        floor=0,
        desc="Включены проверки авторизации без ключа. Они создают штатные 401.",
    )
    b.graph(
        "Среднее время обработки API",
        [
            (
                "За 2 минуты",
                "1000*rate(pv_api_seconds_total[2m])/clamp_min(rate(pv_api_requests_total[2m]),0.001)",
                TEAL,
            )
        ],
        "ms",
        2,
        floor=0,
    )
    b.graph(
        "Поток WebSocket",
        [("Снимков в секунду", "rate(pv_socket_frames_total[1m])", GREEN)],
        "short",
        2,
        floor=0,
    )
    b.graph(
        "Переподключения и ошибки за 5 минут",
        [
            (label, "increase(pv_" + m + "_total[5m])", c)
            for m, label, c in [
                ("socket_connections", "Подключения", TEAL),
                ("socket_invalid", "Невалидные пакеты", GOLD),
                ("socket_errors", "Ошибка записи", RED),
                ("command_errors", "Отказ команды", LILAC),
            ]
        ],
        "short",
        step=True,
        floor=0,
    )
    b.row("04    /    PostgreSQL")
    b.stat("Объём базы", "pg_bytes", BLUE, "bytes", 2, width=6)
    b.stat("Замеры и индексы", "pg_samples_bytes", TEAL, "bytes", 2, width=6)
    b.stat("Соединения", "pg_connections", LILAC, width=6)
    b.stat("Взаимоблокировки", "pg_deadlocks_total", GOLD, width=6)
    b.graph(
        "Чтение телеметрии",
        [
            ("Запрос", "pv_pg_latency_ms", TEAL),
            ("p95 за 5 минут", "quantile_over_time(0.95,pv_pg_latency_ms[5m])", GOLD),
        ],
        "ms",
        2,
        floor=0,
    )
    b.graph(
        "Транзакции в секунду",
        [
            ("Commit", "rate(pv_pg_commits_total[2m])", GREEN),
            ("Rollback", "rate(pv_pg_rollbacks_total[2m])", RED),
        ],
        "short",
        2,
        floor=0,
    )
    b.graph(
        "Кеш чтения PostgreSQL",
        [
            (
                "Попадания",
                "100*rate(pv_pg_hits_total[5m])/clamp_min(rate(pv_pg_hits_total[5m])+rate(pv_pg_reads_total[5m]),0.001)",
                GREEN,
            )
        ],
        "percent",
        2,
        floor=0,
        ceil=100,
    )
    b.graph(
        "Данные на диске",
        [("Вся база", "pv_pg_bytes", BLUE), ("Измерения", "pv_pg_samples_bytes", TEAL)],
        "bytes",
        1,
        floor=0,
    )
    b.row("05    /    Серверы    ·    Россия и США")
    for z, label, c in REGIONS:
        b.stat(
            "CPU  ·  " + label,
            'cpu_used_pct{zone="' + z + '"}',
            c,
            "percent",
            1,
            limits=[(80, GOLD), (95, RED)],
        )
        b.stat(
            "RAM  ·  " + label,
            'memory_available_bytes{zone="' + z + '"}',
            RED,
            "bytes",
            1,
            limits=[(75 * 1024**2, GOLD), (150 * 1024**2, c)],
        )
        b.stat(
            "Диск  ·  " + label,
            'disk_free_bytes{zone="' + z + '"}',
            RED,
            "bytes",
            2,
            limits=[(1.5 * 1024**3, GOLD), (2 * 1024**3, c)],
        )
    for label, metric, unit in [
        ("Процессор", "cpu_used_pct", "percent"),
        ("Память", "memory_used_pct", "percent"),
        ("Свободное место", "disk_free_bytes", "bytes"),
        ("Нагрузка за минуту", "load_1m", "short"),
        ("Ожидание диска", "cpu_iowait_pct", "percent"),
        ("Ожидание гипервизора", "cpu_steal_pct", "percent"),
    ]:
        b.graph(label, zones(metric), unit, 2, floor=0)
    for interface, name in [("uplink", "Внешняя сеть"), ("tunnel", "Туннель")]:
        b.graph(
            name + "  /  весь узел",
            [
                (
                    "{{zone}} · {{direction}}",
                    '8 * sum by (zone,direction) (rate(pv_network_bytes_total{interface="'
                    + interface
                    + '"}[2m]))',
                )
            ],
            "bps",
            1,
            floor=0,
            desc="Суммарный трафик сервера, включая другие службы.",
        )
    b.save()


if __name__ == "__main__":
    live()
    infra()
