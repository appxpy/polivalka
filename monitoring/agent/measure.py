"""Export bounded numeric time series. Acquisition and scrape times are separate."""

import math
import os
import re
import shutil
from collections import deque
from pathlib import Path


class Batch:
    def __init__(self, zone, now):
        self.zone, self.now, self.lines = zone, now, []
        self.latest = {}

    def put(self, metric, value, at=None, **tags):
        if value is None or not math.isfinite(value):
            return
        if isinstance(value, bool):
            value = int(value)
        labels = dict(zone=self.zone, **tags)
        if not all(
            re.fullmatch(r"[a-zA-Z0-9_.+-]{1,48}", str(v)) for v in labels.values()
        ):
            return
        label = ",".join(f'{k}="{v}"' for k, v in labels.items())
        stamp = self.now if at is None else at
        if not tags or "target" in tags or "channel" in tags:
            self.latest[
                metric
                + ("." + tags.get("target", tags.get("channel", "")) if tags else "")
            ] = value
        self.lines.append(f"pv_{metric}{{{label}}} {value} {int(stamp)}\n")

    def encode(self):
        return "".join(self.lines).encode()


class Host:
    def __init__(self):
        self.prev = None

    def collect(self, put, alarm):
        mem = {
            k.rstrip(":"): int(n) * 1024
            for k, n, *_ in (
                x.split() for x in Path("/proc/meminfo").read_text().splitlines()
            )
        }
        ram = mem["MemAvailable"]
        disk = shutil.disk_usage("/")
        put("memory_available_bytes", ram)
        put("memory_used_pct", 100 * (1 - ram / mem["MemTotal"]))
        put("swap_used_bytes", mem["SwapTotal"] - mem["SwapFree"])
        put("disk_free_bytes", disk.free)
        put("disk_used_pct", 100 * (1 - disk.free / disk.total))
        put("uptime_seconds", float(Path("/proc/uptime").read_text().split()[0]))
        put("load_1m", os.getloadavg()[0])
        cpu = [
            int(n) for n in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]
        ]
        if self.prev:
            delta = [n - p for n, p in zip(cpu, self.prev)]
            total = max(sum(delta), 1)
            used = 100 * (1 - (delta[3] + delta[4]) / total)
            put("cpu_used_pct", used)
            put("cpu_steal_pct", 100 * delta[7] / total)
            put("cpu_iowait_pct", 100 * delta[4] / total)
            alarm("cpu", used > 95, 300, "Загрузка CPU выше 95%")
        self.prev = cpu
        for line in Path("/proc/net/dev").read_text().splitlines()[2:]:
            device, values = line.split(":")
            if not device.strip().startswith(("en", "eth", "awg")):
                continue
            for direction, idx in [("rx", 0), ("tx", 8)]:
                put(
                    "network_bytes_total",
                    int(values.split()[idx]),
                    direction=direction,
                    interface="tunnel" if "awg" in device else "uplink",
                )
        alarm("ram", ram < 75 * 1024**2, 180, "Меньше 75 МБ доступной памяти")
        alarm(
            "disk",
            disk.free < 1536 * 1024**2 or disk.free / disk.total < 0.1,
            120,
            "Мало места на диске",
            f"Осталось {disk.free / 1024**3:.2f} ГБ",
        )


def sample(put, row, disconnected=()):
    at = row["at"]
    put("air_celsius", row["temperature"], at)
    put("air_humidity_pct", row["humidity"], at)
    put("delivery_ms", row.get("delay_ms"), at)
    put("sample_period_seconds", row["step_s"], at)
    put("sample", 1, at)
    for channel, value in zip("ABCDE", row["soil"]):
        if value is not None:
            put("soil_adc", value, at, channel=channel)
            if channel not in disconnected and 100 < value < 4090:
                put("soil_observed_adc", value, at, channel=channel)


def dose(put, row):
    if 0 <= row["channel"] < 5:
        put("water_ml", row["ml"], row["at"], channel="ABCDE"[row["channel"]])


PHASES = (
    "idle",
    "preparing",
    "opening",
    "pumping",
    "draining",
    "releasing",
    "fault",
    "tuning",
)


class Device:
    def __init__(self):
        self.seen = set()
        self.errors = {}
        self.http_errors = deque(maxlen=3)
        self.previous_5xx = None

    def collect(self, batch, data, alarm):
        now, put, db = batch.now, batch.put, data["db"]
        for key, metric in {
            "dbMs": "pg_latency_ms",
            "uptime": "app_uptime_seconds",
            "heap": "heap_bytes",
            "gc": "gc_total",
            "goroutines": "goroutines",
            "requests": "api_requests_total",
            "http4xx": "api_4xx_total",
            "http5xx": "api_5xx_total",
            "httpSeconds": "api_seconds_total",
            "connections": "socket_connections_total",
            "frames": "socket_frames_total",
            "invalid": "socket_invalid_total",
            "dbErrors": "socket_errors_total",
            "ackErrors": "command_errors_total",
        }.items():
            put(metric, data[key])
        for key, metric in {
            "dbBytes": "pg_bytes",
            "soilBytes": "pg_samples_bytes",
            "connections": "pg_connections",
            "commits": "pg_commits_total",
            "rollbacks": "pg_rollbacks_total",
            "deadlocks": "pg_deadlocks_total",
            "cacheHits": "pg_hits_total",
            "diskReads": "pg_reads_total",
            "waiting": "pending_commands",
            "expired": "expired_commands",
            "schedules": "schedules",
            "outages24h": "gaps_24h",
        }.items():
            put(metric, db[key])
        failures = data["http5xx"]
        if self.previous_5xx is not None:
            self.http_errors.extend(
                [now] * min(3, max(0, failures - self.previous_5xx))
            )
        self.previous_5xx = failures
        alarm(
            "api-errors",
            len(self.http_errors) == 3 and now - self.http_errors[0] < 120000,
            0,
            "API вернул три или больше ошибок 5xx за две минуты",
        )
        for key, title in [
            ("ackErrors", "ESP32 отклонила команду"),
            ("dbErrors", "Ошибка обмена с БД"),
            ("deadlocks", "Взаимоблокировка в PostgreSQL"),
        ]:
            # Keep each counter increase visible long enough to survive transient failures.
            current = db[key] if key == "deadlocks" else data[key]
            prev, last = self.errors.get(key, (current, 0))
            if current > prev:
                last = now
            self.errors[key] = (current, last)
            alarm(key, now - last < 60000, 0, title)
        age = max(0, (now - db["seen"]) / 1000)
        online = data["socket"] and age < 10
        put("heartbeat_age_seconds", age)
        put("controller_up", online)
        put("heartbeat_present", age < 60, now // 10000 * 10000)
        alarm(
            "controller",
            not online,
            60,
            "Потеряна связь с ESP32",
            f"Последний снимок {int(age)} с назад",
        )
        alarm("pending", db["waiting"] > 0, 25, "Зависла очередь команд")
        alarm("pg", data["dbMs"] > 500, 60, "Чтение PostgreSQL дольше 500 мс")
        keep = set()
        for row in db["readings"] or []:
            uid = ("sample", row["at"])
            keep.add(uid)
            if uid not in self.seen:
                sample(put, row)
        for row in db["doses"] or []:
            uid = ("dose", row["at"], row["channel"])
            keep.add(uid)
            if uid not in self.seen and now - row["at"] < 89 * 86400000:
                dose(put, row)
        for point in data["pings"] or []:
            uid = ("ping", point["at"])
            keep.add(uid)
            if uid not in self.seen:
                put("ping_ms", point["ms"], point["at"])
        self.seen = keep
        last = (db["readings"] or [None])[-1]
        stale = not last or now - last["at"] >= 90000
        if last:
            put("sample_age_seconds", max(0, (now - last["at"]) / 1000))
        if not online:
            return
        alarm("sampling", stale, 20, "Нет свежих измерений более 90 секунд")
        dev = db["device"]
        for key, metric in {
            "pump": "pump",
            "empty": "tank_blocked",
            "sensor": "tank_sensor",
            "manualEmpty": "manual_empty",
            "paused": "paused",
            "clock": "clock_sync",
            "queued": "queue",
            "msPerMl": "ms_per_ml",
            "remainingMs": "remaining_ms",
            "activeChannel": "active_channel",
            "pingMs": "last_ping_ms",
        }.items():
            put(metric, dev.get(key))
        put("phase", PHASES.index(dev["phase"]) if dev["phase"] in PHASES else -1)
        put("firmware", 1, version=dev.get("firmwareVersion", "unknown"))
        put("ota", bool(dev.get("otaTarget")))
        put("plants", len(db["channels"] or []))
        for channel in db["channels"] or []:
            n = channel["id"]
            if not 0 <= n < 5:
                continue
            label = "ABCDE"[n]
            put("valve_enabled", channel["available"], channel=label)
            put("open_us", channel["openUs"], channel=label)
            put("closed_us", channel["closedUs"], channel=label)
            if n < len(dev.get("servos", [])):
                servo = dev["servos"][n]
                put("pwm", servo["pwm"], channel=label)
                put("last_us", servo["lastUs"], channel=label)
        alarm("tank", dev["empty"], 20, "Сработала блокировка по воде")
        batch.latest["device_fault"] = int(dev["phase"] == "fault")
        alarm("fault", dev["phase"] == "fault", 0, "Контроллер в состоянии ошибки")
        alarm("run", dev["pump"], 310, "Сигнал насоса активен более 310 секунд")
        alarm("clock", not dev["clock"], 300, "Часы контроллера не синхронизированы")
        alarm("ping", dev.get("pingMs", 0) > 1000, 90, "Пинг ESP32 выше секунды")
        alarm(
            "ota",
            bool(dev.get("otaTarget")),
            600,
            "Обновление ESP32 длится больше 10 минут",
        )
        if stale:
            return
        for ch in os.environ.get("SOIL_CHANNELS", "AB"):
            val = last["soil"]["ABCDE".index(ch)]
            valid = val is not None and 100 < val < 4090
            put("probe_ok", valid, channel=ch)
            alarm(
                "probe" + ch,
                not valid,
                120,
                f"Проверь щуп грунта {ch}",
                "Нет сигнала или АЦП у границы диапазона",
            )
        batch.latest["air_valid"] = int(
            last["humidity"] is not None and last["temperature"] is not None
        )
        alarm(
            "air",
            last["humidity"] is None or last["temperature"] is None,
            120,
            "Нет показаний SHT41",
        )
