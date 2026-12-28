import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  LoaderCircle,
  CircleAlert,
} from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import type { PanelState } from "../link";
import { calendar, dayMs, type UptimeData } from "../uptime";
import "./uptime.css";

function example(): UptimeData {
  const now = Date.now();
  return {
    now,
    since: now - 31 * dayMs,
    gaps: [17, 9, 4, 1].map((n, i) => [
      now - n * dayMs - 3600000,
      now - n * dayMs - 3600000 + [225000, 4800000, 131000, 350000][i],
    ]),
  };
}
function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  if (!s) return ms ? " < 1 с" : "0 с";
  return [
    s >= 86400 ? Math.floor(s / 86400) + " д" : "",
    s >= 3600 && s % 86400 >= 3600 ? (Math.floor(s / 3600) % 24) + " ч" : "",
    s % 3600 >= 60 ? (Math.floor(s / 60) % 60) + " мин" : "",
    s % 60 && s < 3600 ? (s % 60) + " с" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
function ratio(ms: number, down: number) {
  if (!ms) return "—";
  if (down && down / ms < 0.0001) return ">99,99%";
  return (
    (((ms - down) * 100) / ms).toLocaleString("ru-RU", {
      maximumFractionDigits: 2,
    }) + "%"
  );
}
export function Firmware({ state }: { state: PanelState }) {
  const { firmwareVersion, otaTarget } = state.device;
  const deadline = (state.lastSeen ?? 0) - (state.clockOffset ?? 0) + 300000;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!otaTarget || deadline <= Date.now()) return;
    const timer = setTimeout(
      () => refresh((n) => n + 1),
      deadline - Date.now() + 50,
    );
    return () => clearTimeout(timer);
  }, [deadline, otaTarget]);
  const late = !!otaTarget && deadline <= Date.now();
  const Icon = late ? CircleAlert : otaTarget ? LoaderCircle : Cpu;
  return (
    <div
      className="pv-firmware"
      role="status"
      data-state={late ? "late" : otaTarget ? "updating" : "idle"}
    >
      <Icon size={16} aria-hidden="true" />
      <span>
        {late
          ? "OTA не подтверждено"
          : otaTarget
            ? "Обновление OTA"
            : "Прошивка"}
      </span>
      <b>
        {firmwareVersion ? "v" + firmwareVersion : "—"}
        {otaTarget && <> → v{otaTarget}</>}
      </b>
    </div>
  );
}

export function Uptime({ state, demo }: { state: PanelState; demo: boolean }) {
  const offset = state.device.utcOffset;
  const [data, set] = useState<UptimeData | null>(null);
  const [failed, error] = useState(false);
  const [selected, select] = useState<number | null>(null);
  useEffect(() => {
    if (demo) {
      set(example());
      return;
    }
    let disposed = false;
    let timer: number;
    async function refresh() {
      try {
        const res = await fetch("/api/uptime", {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw Error();
        const result: UptimeData = await res.json();
        if (!disposed) {
          set(result);
          error(false);
        }
      } catch {
        if (!disposed) error(true);
      }
      if (!disposed) timer = window.setTimeout(refresh, 15000);
    }
    refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [demo]);
  const model = useMemo(() => data && calendar(data, offset), [data, offset]);
  const date = (ms: number) => new Date(ms + offset * 60000).toISOString();
  const label = (ms: number) =>
    date(ms).slice(5, 10).split("-").reverse().join(".");
  const time = (ms: number) => date(ms).slice(11, 19);
  if (!model || !data)
    return (
      <section className="uptime">
        <Firmware state={state} />
        {failed
          ? "История связи временно недоступна"
          : "Загрузка истории связи…"}
      </section>
    );
  const { days, observed, down, count } = model;
  const day = days.find((d) => d.start === selected) ?? days[29];
  const position = (ms: number) => (100 * (ms - day.start)) / dayMs + "%";
  return (
    <section className="uptime" aria-label="История связи за 30 дней">
      <div className="up-head">
        <h2>Связь с контроллером</h2>
        <span>30 дней</span>
      </div>
      <div className="up-totals">
        <strong>{ratio(observed, down)}</strong>
        <div>
          Простой <b>{observed ? duration(down) : "—"}</b>
        </div>
        <div>
          Обрывы <b>{observed ? count : "—"}</b>
        </div>
        <Firmware state={state} />
      </div>
      <div className="up-chart">
        {days.map((d) => {
          const description =
            label(d.start) +
            " · " +
            (d.observed
              ? d.down
                ? "Простой " + duration(d.down)
                : "Без обрывов"
              : "Нет данных");
          return (
            <button
              type="button"
              key={d.start}
              aria-label={description}
              title={description}
              aria-pressed={day === d}
              data-quality={!d.observed ? "unknown" : d.down ? "gap" : "live"}
              onClick={() => select(d.start)}
            />
          );
        })}
      </div>
      <div className="up-axis">
        <span>{label(days[0].start)}</span>
        <span>{label(days[14].start)}</span>
        <span>Сегодня</span>
      </div>
      <div className="up-key">
        <span>На связи</span>
        <span>Были обрывы</span>
        <span>Нет данных</span>
      </div>
      <div className="up-head up-date">
        <button
          type="button"
          aria-label="Предыдущий день"
          disabled={day === days[0]}
          onClick={() => select(day.start - dayMs)}
        >
          <ChevronLeft size={19} />
        </button>
        <div>
          <b>
            {label(day.start)} ·{" "}
            {day.observed ? ratio(day.observed, day.down) : "Нет данных"}
          </b>
          <span>
            {day.observed ? "Наблюдение " + duration(day.observed) : ""}
          </span>
        </div>
        <button
          type="button"
          aria-label="Следующий день"
          disabled={day === days[29]}
          onClick={() => select(day.start + dayMs)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      {day.observed > 0 && (
        <>
          <div className="up-line">
            <i
              style={{
                left: position(day.from),
                width: (day.observed / dayMs) * 100 + "%",
              }}
            />
            {day.intervals.map((g) => (
              <i
                key={g.start}
                style={{
                  left: position(g.start),
                  width: ((g.end - g.start) / dayMs) * 100 + "%",
                }}
              />
            ))}
          </div>
          <div className="up-axis">
            {["00", "06", "12", "18", "24"].map((x) => (
              <span key={x}>{x}:00</span>
            ))}
          </div>
          {day.intervals.length ? (
            <ol>
              {day.intervals.toReversed().map((g) => (
                <li key={g.start}>
                  <span>
                    {time(g.start)} –{" "}
                    {g.ongoing
                      ? "сейчас"
                      : g.end === day.start + dayMs
                        ? "24:00:00"
                        : time(g.end)}
                  </span>
                  <b>{duration(g.end - g.start)}</b>
                </li>
              ))}
            </ol>
          ) : (
            <p>За время наблюдения обрывов не было.</p>
          )}
        </>
      )}
      <p>
        Простой считаем с 60-й секунды без хартбита.{" "}
        {data.since !== null && data.since > days[0].start
          ? "История с " + label(data.since) + " в " + time(data.since) + ". "
          : ""}
        Время контроллера.
      </p>
      {failed && (
        <p role="status">
          Не удалось обновить данные. Последнее обновление в {time(data.now)}.
        </p>
      )}
    </section>
  );
}
