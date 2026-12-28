import { memo, useId, useMemo, useState, type PointerEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Droplets,
  Layers3,
  Thermometer,
  type LucideIcon,
} from "lucide-react";
import type { Channel } from "../../shared/api";
import { zone } from "../format";
import {
  floorMinute,
  minute,
  periods,
  readingsCsv,
  reduceSeries,
  series,
  type Reading,
} from "../readings";
import { useReadings } from "../useReadings";
import { Dropdown } from "./Dropdown";
import "./sensors.css";

const format = (n: number, digits = 1) => n.toFixed(digits).replace(".", ",");
const count = (n: number) => n.toLocaleString("ru-RU");
function stamp(
  at: number,
  offset: number,
  part: "time" | "day" | "both" = "both",
) {
  const iso = new Date(at + offset * minute).toISOString();
  const date = iso.slice(8, 10) + "." + iso.slice(5, 7);
  const time = iso.slice(11, 16);
  return part === "time" ? time : part === "day" ? date : date + " · " + time;
}

function download(rows: Reading[], demo: boolean) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([readingsCsv(rows)], { type: "text/csv;charset=utf-8" }),
  );
  a.href = url;
  a.download =
    (demo ? "demo-" : "") +
    "polivalka-" +
    new Date(rows[0].at).toISOString().slice(0, 16).replace(":", "-") +
    ".csv";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

type Track = {
  key: string;
  title: string;
  unit: string;
  icon: LucideIcon;
  decimals: number;
  read: (r: Reading) => number | null;
};

function tracks(channel: number, name: string): Track[] {
  return [
    {
      key: "soil",
      title: name ? "Грунт · " + name : "Грунт",
      unit: "АЦП",
      icon: Layers3,
      decimals: 0,
      read: (r) => r.soil[channel],
    },
    {
      key: "temp",
      title: "Температура",
      unit: "°C",
      icon: Thermometer,
      decimals: 1,
      read: (r) => r.temperature,
    },
    {
      key: "air",
      title: "Влажность воздуха",
      unit: "%",
      icon: Droplets,
      decimals: 1,
      read: (r) => r.humidity,
    },
  ];
}

type ChartModel = ReturnType<typeof chartModel>;
function chartModel(
  track: Track,
  rows: Reading[],
  start: number,
  span: number,
) {
  const { points, min, max, avg } = series(rows, track.read);
  const step = track.decimals ? 0.1 : 1;
  const padding = Math.max((max - min) * 0.14, step * 2);
  const lower = Math.floor((min - padding) / step) * step;
  const upper = Math.ceil((max + padding) / step) * step;
  const y = (v: number) => ((upper - v) / (upper - lower)) * 100;
  const x = (at: number) => ((at - start) / span) * 1000;
  const paths = reduceSeries(points, start, span).map((run) => {
    const d = run
      .map((p) => x(p.at).toFixed(2) + "," + y(p.value).toFixed(2))
      .join(" ");
    return {
      d: "M" + d,
      area: "M" + d + " V100 H" + x(run[0].at).toFixed(2) + "Z",
      single: run.length === 1,
    };
  });
  return {
    track,
    min,
    max,
    avg,
    upper,
    lower,
    y,
    total: points.length,
    line: paths.map((p) => p.d + (p.single ? "h0.1" : "")).join(" "),
    area: paths.map((p) => p.area).join(" "),
  };
}

// Keep the heavy path nodes stable while the selection moves over them.
const Curve = memo(function Curve({ model }: { model: ChartModel }) {
  const id = useId().replaceAll(":", "");
  return (
    <svg
      className="sn-curve"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".26" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={model.area} fill={"url(#" + id + ")"} />
      <path
        d={model.line}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
});

function Plot({
  model,
  start,
  span,
  offset,
  cursor,
  focus,
  selected,
}: {
  model: ChartModel;
  start: number;
  span: number;
  offset: number;
  cursor: number | null;
  focus: (at: number | null) => void;
  selected: Reading | undefined;
}) {
  const { track: t, total, upper, lower, min, max, avg, y } = model;
  const Icon = t.icon;
  const v = selected ? t.read(selected) : null;
  const at = cursor ?? selected?.at ?? start + span;
  const left = ((at - start) / span) * 100 + "%";
  const fmt = (n: number) =>
    format(n, t.decimals && max - min < 1 ? 2 : t.decimals);
  const when = stamp(at, offset);
  const value = v == null ? "—" : fmt(v);
  function inspect(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(1, (e.clientX - box.left) / box.width),
    );
    focus(start + minute * Math.round((fraction * span) / minute));
  }
  return (
    <section className={"sn-track sn-" + t.key} aria-label={t.title}>
      <div className="sn-info">
        <div className="sn-label">
          <Icon size={18} strokeWidth={2.1} />
          {t.title}
        </div>
        <div className="sn-value">
          {value}
          <span>{t.unit}</span>
        </div>
        {total > 0 ? (
          <dl className="sn-stats">
            {(
              [
                ["Мин", min],
                ["Сред", avg],
                ["Макс", max],
              ] as const
            ).map(([label, n]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{fmt(n)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <small>Нет показаний за период</small>
        )}
      </div>
      {total > 0 ? (
        <div className="sn-frame">
          <div className="sn-y">
            <span>{format(upper, t.decimals)}</span>
            <span>{format((lower + upper) / 2, t.decimals)}</span>
            <span>{format(lower, t.decimals)}</span>
          </div>
          <div
            className="sn-plot"
            role="slider"
            aria-label={"Время · " + t.title}
            aria-valuemin={0}
            aria-valuemax={span / minute}
            aria-valuenow={(at - start) / minute}
            aria-valuetext={
              when + " · " + (v == null ? "Нет данных" : value + " " + t.unit)
            }
            tabIndex={0}
            onPointerMove={(e) => {
              if (e.pointerType !== "touch" || e.buttons) inspect(e);
            }}
            onPointerDown={inspect}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") focus(null);
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 60 : 1;
              if (e.key === "Escape") focus(null);
              else if (e.key === "Home") focus(start);
              else if (e.key === "End") focus(start + span);
              else if (
                ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                  e.key,
                )
              ) {
                const dir =
                  e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1;
                focus(
                  Math.max(
                    start,
                    Math.min(start + span, at + dir * minute * step),
                  ),
                );
              } else return;
              e.preventDefault();
            }}
          >
            <Curve model={model} />
            {cursor !== null && <i className="sn-cross" style={{ left }} />}
            {v != null && (
              <i className="sn-dot" style={{ left, top: y(v) + "%" }} />
            )}
            {cursor !== null && (
              <span
                className="sn-tag"
                style={{ left: "clamp(55px," + left + ",100% - 55px)" }}
              >
                {when}
              </span>
            )}
            <div
              className="sn-ticks"
              data-short={span < 8 * minute}
              aria-hidden="true"
            >
              {Array.from({ length: 9 }, (_, i) => (
                <span key={i} style={{ left: i * 12.5 + "%" }}>
                  {stamp(
                    start + Math.round((i * span) / 8 / minute) * minute,
                    offset,
                    span >= 8 * 1440 * minute ? "day" : "time",
                  )}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="sn-missing">
          {t.key === "soil"
            ? "Нет показаний датчика грунта"
            : "Нет данных SHT41"}
        </div>
      )}
    </section>
  );
}

function Journal({
  rows,
  channel,
  offset,
}: {
  rows: Reading[];
  channel: number;
  offset: number;
}) {
  const [page, setPage] = useState(0);
  const size = 10,
    pages = Math.ceil(rows.length / size),
    current = Math.min(page, pages - 1);
  const end = rows.length - current * size;
  const fmt = (n: number | null) => (n === null ? "—" : format(n, 2));
  return (
    <details className="sn-log">
      <summary>
        Журнал измерений <span>{count(rows.length)}</span>
      </summary>
      <table>
        <thead>
          <tr>
            <th>Время</th>
            <th>Грунт, АЦП</th>
            <th>°C</th>
            <th>% RH</th>
          </tr>
        </thead>
        <tbody>
          {rows
            .slice(Math.max(0, end - size), end)
            .reverse()
            .map((r) => (
              <tr key={r.at}>
                <td>{stamp(r.at, offset)}</td>
                <td>{r.soil[channel] ?? "—"}</td>
                <td>{fmt(r.temperature)}</td>
                <td>{fmt(r.humidity)}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <div className="sn-pages">
        <button
          aria-label="Предыдущая страница"
          disabled={!current}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        {current + 1} / {pages}
        <button
          aria-label="Следующая страница"
          disabled={current + 1 >= pages}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </details>
  );
}

export function Sensors({
  demo,
  offset,
  plants,
  plant,
  choose,
}: {
  demo: boolean;
  offset: number;
  plants: Channel[];
  plant: Channel | undefined;
  choose: (id: number) => void;
}) {
  // Probe and valve share the physical channel ID, never the position in the list.
  const channel = plant?.id ?? 0;
  const name = plant?.name ?? "";
  const channelOptions = plants.map(({ id, name }) => ({
    value: id,
    label: name,
  }));
  const [minutes, range] = useState(1440);
  const [end, until] = useState<number | null>(null);
  const [cursor, focus] = useState<number | null>(null);
  const { data, failed, retry } = useReadings(demo, minutes, end);
  const last = data?.readings.at(-1);
  const right = end ?? floorMinute(data?.now ?? Date.now());
  const left = right - (minutes - 1) * minute;
  // Zoom to the part of the interval that was actually monitored on commissioning day.
  const start = Math.max(
    left,
    Math.min(data?.since ?? left, right - 4 * minute),
  );
  const span = right - start;
  const model = useMemo(
    () =>
      data &&
      tracks(channel, name).map((t) =>
        chartModel(t, data.readings, start, span),
      ),
    [channel, name, data, start, span],
  );
  const selectedTime =
    cursor !== null && cursor >= start && cursor <= right ? cursor : null;
  const selected =
    selectedTime === null
      ? last
      : data?.readings.find((r) => r.at === selectedTime);
  const historical = end !== null;
  const fresh = !!(last && data && data.now - last.at < minute * 2);
  const live = !failed && !historical && fresh;
  const showTime = (at: number) => stamp(at, offset);
  const latest = last ? showTime(last.at) : "";
  const move = (target: number | null) => {
    focus(null);
    until(target);
  };
  const missed =
    data?.since == null
      ? 0
      : Math.max(
          0,
          (right - Math.max(left, data.since)) / minute +
            1 -
            data.readings.length -
            (end === null && last?.at !== right ? 1 : 0),
        );
  const status = failed
    ? "Ошибка обновления"
    : !data
      ? "Загрузка…"
      : historical
        ? "Архив"
        : !last
          ? "Нет замеров за период"
          : fresh
            ? "Обновлено"
            : "Последний замер";
  return (
    <div className="sn">
      <header className="sn-head">
        <div>
          <div className="sn-status">
            <i data-live={live} />
            {demo ? "Демо · " : ""}
            {status}
            {last && " " + latest}
          </div>
          <h1>Датчики</h1>
        </div>
        <div className="sn-actions">
          {channelOptions.length > 1 && (
            <Dropdown
              label="Растение"
              value={channel}
              options={channelOptions}
              onChange={choose}
            />
          )}
          <button
            className="sn-csv"
            aria-label="Скачать CSV"
            title="Все каналы за период, время в UTC"
            disabled={!last}
            onClick={() => data && download(data.readings, demo)}
          >
            <Download size={17} />
            CSV
          </button>
        </div>
      </header>
      <div className="sn-filters">
        <div className="sn-periods" role="group" aria-label="Период наблюдения">
          {periods.map(([n, title]) => (
            <button
              key={n}
              aria-pressed={minutes === n}
              onClick={() => {
                range(n);
                move(null);
              }}
            >
              {title}
            </button>
          ))}
        </div>
        <div className="sn-calendar">
          <button
            aria-label="Раньше"
            disabled={data?.since == null || left <= data.since}
            onClick={() => move(left - minute)}
          >
            <ChevronLeft size={17} />
          </button>
          <span>{data ? showTime(start) + " — " + showTime(right) : "…"}</span>
          <button
            aria-label="Позже"
            disabled={!historical || !data}
            onClick={() => {
              const next = right + minutes * minute;
              move(data && next < floorMinute(data.now) ? next : null);
            }}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      {failed && (
        <div role="alert" className="sn-error">
          Нет ответа от сервера. <button onClick={retry}>Повторить</button>
        </div>
      )}
      {data && model && last ? (
        <div>
          <div className="sn-caption">
            <span>
              {selectedTime !== null
                ? showTime(selectedTime)
                : "Замеры · " + count(data.readings.length)}{" "}
              · {zone(offset)}
            </span>
            {selectedTime !== null || historical ? (
              <button onClick={() => move(null)}>К последним</button>
            ) : (
              <span>
                {missed ? "Пропуски · " + count(missed) + " мин" : "Шаг 1 мин"}
              </span>
            )}
          </div>
          {model.map((m) => (
            <Plot
              key={m.track.key}
              model={m}
              start={start}
              span={span}
              offset={offset}
              cursor={selectedTime}
              focus={focus}
              selected={selected}
            />
          ))}
          <div className="sn-footer">
            <p>
              <b>HW-390</b> Чем ниже АЦП, тем влажнее грунт. Шкала без
              калибровки.
            </p>
            <p>
              <b>SHT41</b> Температура и относительная влажность воздуха.
            </p>
          </div>
          <div className="sn-counts">
            {model.map((m) => (
              <span key={m.track.key}>
                {m.track.title} · {count(m.total)} из{" "}
                {count(data.readings.length)}
              </span>
            ))}
          </div>
          <Journal
            key={minutes + "-" + end}
            rows={data.readings}
            channel={channel}
            offset={offset}
          />
        </div>
      ) : (
        !failed && (
          <div className="sn-blank">
            {data ? (
              <>
                <h2>
                  {data.since
                    ? "В этом интервале нет замеров"
                    : "Ждём первый замер"}
                </h2>
                <p>
                  {data.since
                    ? "Начало записи · " + showTime(data.since)
                    : "Показания появятся автоматически, когда плата их передаст."}
                </p>
                {historical && (
                  <button onClick={() => move(null)}>К последним</button>
                )}
              </>
            ) : (
              <span>Загружаем показания…</span>
            )}
          </div>
        )
      )}
    </div>
  );
}
