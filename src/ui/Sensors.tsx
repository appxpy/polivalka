import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Droplets,
  Layers3,
  RefreshCw,
  Thermometer,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import type { Channel } from "../../shared/api";
import { zone } from "../format";
import {
  fixedRange,
  floorMinute,
  minute,
  missingRanges,
  periods,
  rangeFromUrl,
  rangeUrl,
  reduceSeries,
  series,
  type Reading,
  type SensorRange,
} from "../readings";
import { exportHistory, useReadings } from "../useReadings";
import { Dropdown } from "./Dropdown";
import { SensorPeriod } from "./SensorPeriod";
import "./sensors.css";

const format = (n: number, digits = 1) => n.toFixed(digits).replace(".", ",");
const count = (n: number) => n.toLocaleString("ru-RU");
function stamp(
  at: number,
  offset: number,
  part: "time" | "day" | "both" = "both",
  seconds = false,
) {
  const iso = new Date(at + offset * minute).toISOString();
  const date = iso.slice(8, 10) + "." + iso.slice(5, 7);
  const time = iso.slice(11, seconds ? 19 : 16);
  return part === "time" ? time : part === "day" ? date : date + " · " + time;
}

function download(blob: Blob, start: number, demo: boolean) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download =
    (demo ? "demo-" : "") +
    "polivalka-" +
    new Date(start).toISOString().slice(0, 16).replace(":", "-") +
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
  stepMs: number,
) {
  const { points, min, max, avg } = series(rows, track.read);
  const step = track.decimals ? 0.1 : 1;
  // Avoid magnifying a couple of counts of ADC noise into a large excursion.
  const padding = Math.max(
    (max - min) * 0.14,
    track.key === "soil" ? 16 : step * 3,
  );
  const lower = Math.floor((min - padding) / step) * step;
  const upper = Math.ceil((max + padding) / step) * step;
  const y = (v: number) => ((upper - v) / (upper - lower)) * 100;
  const x = (at: number) => ((at - start) / span) * 1000;
  const runs = reduceSeries(points, start, span);
  const gaps = missingRanges(runs, start, span, stepMs)
    .map(([from, to]) => {
      const left = x(from).toFixed(2);
      return "M" + left + " 0 H" + x(to).toFixed(2) + " V100 H" + left + " Z";
    })
    .join(" ");
  const paths = runs.map((run) => {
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
    stepMs,
    min,
    max,
    avg,
    upper,
    lower,
    y,
    total: points.length,
    gaps,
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
      {model.gaps && <path className="sn-gaps" d={model.gaps} />}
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
  active,
  bottom,
  legacyUntil,
  anchor,
  setAnchor,
  zoom,
}: {
  model: ChartModel;
  start: number;
  span: number;
  offset: number;
  cursor: number | null;
  focus: (at: number | null) => void;
  selected: Reading | undefined;
  active: boolean;
  bottom: boolean;
  legacyUntil: number;
  anchor: number | null;
  setAnchor: (at: number | null) => void;
  zoom: (range: SensorRange) => void;
}) {
  const { track: t, total, upper, lower, min, max, y, stepMs } = model;
  const Icon = t.icon;
  const v = selected ? t.read(selected) : null;
  const at = cursor ?? selected?.at ?? start + span;
  const left = ((at - start) / span) * 100 + "%";
  const fmt = (n: number) =>
    format(n, t.decimals && max - min < 1 ? 2 : t.decimals);
  const when = stamp(at, offset, "both", stepMs < minute && at >= legacyUntil);
  const slots = Math.floor(span / stepMs);
  const value = v == null ? "—" : fmt(v);
  const drag = useRef<{ id: number; x: number; at: number } | null>(null);
  function timeAt(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(1, (e.clientX - box.left) / box.width),
    );
    return (
      start + stepMs * Math.min(slots, Math.round((fraction * span) / stepMs))
    );
  }
  function cancelDrag() {
    drag.current = null;
    setAnchor(null);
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
        {t.key === "soil" && total > 0 && <small>Чем ниже, тем влажнее</small>}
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
            aria-valuemax={slots}
            aria-valuenow={(at - start) / stepMs}
            aria-valuetext={
              when + " · " + (v == null ? "Нет данных" : value + " " + t.unit)
            }
            tabIndex={0}
            onPointerMove={(e) => {
              if (e.pointerType === "touch" && !e.buttons) return;
              const origin = drag.current;
              if (
                origin?.id === e.pointerId &&
                Math.abs(e.clientX - origin.x) >= 6
              )
                setAnchor(origin.at);
              focus(timeAt(e));
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              const at = timeAt(e);
              focus(at);
              if (e.pointerType === "mouse") {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { id: e.pointerId, x: e.clientX, at };
              }
            }}
            onPointerUp={(e) => {
              const origin = drag.current;
              if (origin?.id !== e.pointerId) return;
              cancelDrag();
              const at = timeAt(e);
              if (Math.abs(e.clientX - origin.x) >= 6 && origin.at !== at) {
                const from = floorMinute(Math.min(origin.at, at)),
                  to = floorMinute(Math.max(origin.at, at));
                if (to > from) zoom(fixedRange(from, to));
              }
            }}
            onLostPointerCapture={cancelDrag}
            onPointerLeave={(e) => {
              if (
                e.pointerType === "mouse" &&
                matchMedia("(hover: hover)").matches
              )
                focus(null);
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 60 : 1;
              if (e.key === "Escape") {
                cancelDrag();
                focus(null);
              } else if (e.key === "Home") focus(start);
              else if (e.key === "End") focus(start + slots * stepMs);
              else if (
                ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                  e.key,
                )
              ) {
                const dir =
                  e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1;
                const delta = at < legacyUntil ? minute : stepMs;
                focus(
                  Math.max(
                    start,
                    Math.min(start + slots * stepMs, at + dir * delta * step),
                  ),
                );
              } else return;
              e.preventDefault();
            }}
          >
            <Curve model={model} />
            {anchor !== null && cursor !== null && (
              <i
                className="sn-brush"
                style={{
                  left: ((Math.min(anchor, cursor) - start) / span) * 100 + "%",
                  width: (Math.abs(cursor - anchor) / span) * 100 + "%",
                }}
              />
            )}
            {cursor !== null && <i className="sn-cross" style={{ left }} />}
            {cursor !== null && v != null && (
              <i className="sn-dot" style={{ left, top: y(v) + "%" }} />
            )}
            {cursor !== null && active && (
              <span
                className="sn-tag"
                style={{ left: "clamp(66px," + left + ",100% - 66px)" }}
              >
                {when}
              </span>
            )}
            {bottom && <TimeAxis start={start} span={span} offset={offset} />}
          </div>
        </div>
      ) : (
        <div className="sn-frame">
          <div className="sn-missing">
            {t.key === "soil"
              ? "Нет показаний датчика грунта"
              : "Нет данных SHT41"}
            {bottom && <TimeAxis start={start} span={span} offset={offset} />}
          </div>
        </div>
      )}
    </section>
  );
}

function TimeAxis({
  start,
  span,
  offset,
}: {
  start: number;
  span: number;
  offset: number;
}) {
  const width = span % minute ? 10000 : minute;
  const intervals = span / width >= 8 ? 8 : Math.min(4, span / width);
  return (
    <div className="sn-ticks" data-dense={intervals > 4} aria-hidden="true">
      {Array.from({ length: intervals + 1 }, (_, i) => {
        const at = start + Math.round((i * span) / intervals / width) * width;
        const date = stamp(at, offset, "day");
        const time = stamp(
          at,
          offset,
          "time",
          span < 8 * minute && width < minute,
        );
        return (
          <span key={at} style={{ left: ((at - start) * 100) / span + "%" }}>
            {span >= 1440 * minute ? date : time}
            {span >= 1440 * minute && span < 8 * 1440 * minute && (
              <em>{time}</em>
            )}
          </span>
        );
      })}
    </div>
  );
}

function Summary({ model, total }: { model: ChartModel[]; total: number }) {
  return (
    <table className="sn-summary" aria-label="Сводка за период">
      <thead>
        <tr>
          <th>Показатель</th>
          <th>Мин.</th>
          <th>Сред.</th>
          <th>Макс.</th>
          <th>Точки</th>
        </tr>
      </thead>
      <tbody>
        {model.map((m) => {
          const t = m.track;
          return (
            <tr key={t.key}>
              <th scope="row">
                {t.title}
                <small>
                  {t.key === "soil" ? "HW-390" : "SHT41"} · {t.unit}
                </small>
              </th>
              {[m.min, m.avg, m.max].map((v, i) => (
                <td key={i}>{m.total ? format(v, t.decimals ? 2 : 0) : "—"}</td>
              ))}
              <td title={"Из " + count(total)}>
                {count(m.total)}
                {m.total < total && <small>из {count(total)}</small>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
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
                <td>{stamp(r.at, offset, "both", r.stepSeconds === 10)}</td>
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
  const [range, setRange] = useState(() =>
    rangeFromUrl(new URL(location.href)),
  );
  const { minutes, end } = range;
  const [previous, setPrevious] = useState<SensorRange[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [cursor, focus] = useState<number | null>(null);
  const [active, setActive] = useState("");
  useEffect(() => {
    function clearOutside(event: Event) {
      if (event.target instanceof Element && event.target.closest(".sn-plot"))
        return;
      focus(null);
    }
    document.addEventListener("pointerdown", clearOutside, true);
    document.addEventListener("click", clearOutside, true);
    return () => {
      document.removeEventListener("pointerdown", clearOutside, true);
      document.removeEventListener("click", clearOutside, true);
    };
  }, []);
  const { data, failed, refreshing, retry } = useReadings(demo, minutes, end);
  const skew = useMemo(() => (data ? data.now - Date.now() : 0), [data]);
  const last = data?.readings.at(-1);
  const right = end ?? floorMinute(data?.now ?? Date.now());
  const start = right - (minutes - 1) * minute;
  const stepMs = (data?.step ?? 60) * 1000;
  const edge =
    stepMs < minute
      ? Math.min(
          right + minute - stepMs,
          Math.floor((data?.now ?? right) / stepMs) * stepMs,
        )
      : right;
  const span = edge - start;
  const legacyUntil = useMemo(() => {
    if (!data || stepMs >= minute || data.readings[0]?.stepSeconds === 10)
      return start;
    const first = data.readings.find((r) => r.stepSeconds === 10);
    return first ? floorMinute(first.at) : start;
  }, [data, stepMs, start]);
  const total =
    (legacyUntil - start) / minute +
    Math.floor((edge - legacyUntil) / stepMs) +
    1;
  const model = useMemo(
    () =>
      data &&
      tracks(channel, name).map((t) =>
        chartModel(t, data.readings, start, span, stepMs),
      ),
    [channel, name, data, start, span, stepMs],
  );
  const selectedTime =
    cursor !== null &&
    cursor >= start &&
    cursor <= edge &&
    (cursor - start) % stepMs === 0
      ? cursor < legacyUntil
        ? floorMinute(cursor)
        : cursor
      : null;
  const selected =
    selectedTime === null
      ? last
      : data?.readings.find((r) => r.at === selectedTime);
  const historical = end !== null;
  const custom = !periods.some(([n]) => n === minutes);
  const fresh = !!(last && data && data.now - last.at < stepMs * 2);
  const live = !failed && !historical && fresh;
  const showTime = (at: number) => stamp(at, offset);
  const latest = last
    ? stamp(last.at, offset, live ? "time" : "both", stepMs < minute)
    : "";
  const fullDay = (at: number) =>
    stamp(at, offset, "day") +
    "." +
    new Date(at + offset * minute).getUTCFullYear();
  const windowLabel =
    span >= 180 * 1440 * minute
      ? fullDay(start) + " – " + fullDay(right)
      : fullDay(start) === fullDay(right)
        ? showTime(start) + "–" + stamp(right, offset, "time")
        : showTime(start) + " – " + showTime(right);
  const portrait = /фикус|ficus/i.test(name)
    ? "ficus"
    : /монстер|monstera/i.test(name)
      ? "monstera"
      : /бонс|bonsai/i.test(name)
        ? "bonsai"
        : null;
  const apply = (next: SensorRange, history: SensorRange[] = []) => {
    focus(null);
    setAnchor(null);
    setPrevious(history);
    setRange(next);
    window.history.replaceState(
      window.history.state,
      "",
      rangeUrl(new URL(location.href), next),
    );
  };
  const move = (target: number | null) => apply({ minutes, end: target });
  const stepLabel =
    stepMs < minute
      ? legacyUntil > start
        ? "1 мин / 10 с"
        : "10 с"
      : stepMs === 3600000
        ? "1 ч"
        : stepMs / minute + " мин";
  const [exporting, setExporting] = useState(false);
  const [csvError, setCsvError] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setCsvError(false);
    setExporting(false);
    return () => exportRequest.current?.abort();
  }, [minutes, end]);
  async function saveCsv() {
    if (!data || exporting) return;
    const request = new AbortController();
    exportRequest.current = request;
    setExporting(true);
    setCsvError(false);
    try {
      const blob = await exportHistory(
        start,
        right,
        data,
        demo,
        request.signal,
      );
      if (!request.signal.aborted) download(blob, start, demo);
    } catch {
      if (!request.signal.aborted) setCsvError(true);
    } finally {
      if (!request.signal.aborted) setExporting(false);
    }
  }
  const status = failed
    ? "Ошибка обновления"
    : !data
      ? "Загрузка…"
      : data.since == null
        ? "Ждём первый замер"
        : historical
          ? "Архив"
          : !last
            ? "Нет замеров за период"
            : fresh
              ? "Обновлено"
              : "Последний замер";
  return (
    <div className="sn" role="region" aria-label="Датчики">
      <header className="sn-head">
        <div className="sn-plant">
          {portrait && (
            <img
              src={"/" + portrait + "-card.webp"}
              alt=""
              width="90"
              height="100"
              className="sn-photo"
            />
          )}
          <div>
            <h1 data-long={name.length > 12}>
              {channelOptions.length > 1 ? (
                <Dropdown
                  label="Растение"
                  value={channel}
                  options={channelOptions}
                  onChange={choose}
                />
              ) : (
                name || "Датчики"
              )}
            </h1>
            <div className="sn-status">
              <i data-live={live} />
              {demo ? "Демо · " : ""}
              {last && stepMs > minute && !failed
                ? (historical ? "Архив · " : "") + "Средние за " + stepLabel
                : status + (last ? " " + latest : "")}
            </div>
          </div>
        </div>
        <div className="sn-filters">
          <div className="sn-toolbar">
            <div
              className="sn-periods"
              role="group"
              aria-label="Период наблюдения"
            >
              {periods.map(([n, title]) => (
                <button
                  key={n}
                  aria-pressed={!historical && minutes === n}
                  onClick={() => apply({ minutes: n, end: null })}
                >
                  {title}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="sn-refresh"
              aria-label="Обновить показания"
              title="Обновить показания"
              aria-busy={refreshing}
              disabled={refreshing || (!data && !failed)}
              onClick={(e) => {
                if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
                  e.currentTarget
                    .querySelector("svg")
                    ?.animate(
                      [
                        { transform: "rotate(0deg)" },
                        { transform: "rotate(360deg)" },
                      ],
                      { duration: 480, easing: "ease-out" },
                    );
                retry();
              }}
            >
              <RefreshCw size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="sn-calendar">
            <button
              aria-label="Раньше"
              disabled={data?.since == null || start <= data.since}
              onClick={() => move(start - minute)}
            >
              <ChevronLeft size={17} />
            </button>
            <SensorPeriod
              start={start}
              right={right}
              offset={offset}
              since={data?.since ?? null}
              skew={skew}
              active={historical || custom}
              relative={custom && !historical}
              label={data ? windowLabel : "…"}
              apply={(next) => apply(next)}
            />
            <button
              aria-label="Позже"
              disabled={!historical || !data}
              onClick={() => {
                const next = right + minutes * minute;
                move(next < floorMinute(Date.now() + skew) ? next : null);
              }}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </header>
      {failed && (
        <div role="alert" className="sn-error">
          Нет ответа от сервера. <button onClick={retry}>Повторить</button>
        </div>
      )}
      {data && model ? (
        <div>
          <div className="sn-tracks">
            {model.map((m) => (
              <Plot
                key={m.track.key}
                model={m}
                start={start}
                span={span}
                offset={offset}
                cursor={selectedTime}
                focus={(at) => {
                  setActive(m.track.key);
                  focus(at);
                }}
                active={active === m.track.key}
                anchor={anchor}
                setAnchor={setAnchor}
                zoom={(next) => apply(next, [...previous, range])}
                bottom={model.at(-1) === m}
                legacyUntil={legacyUntil}
                selected={selected}
              />
            ))}
          </div>
          <div className="sn-caption">
            <span>
              {selectedTime !== null
                ? stamp(
                    selectedTime,
                    offset,
                    "both",
                    stepMs < minute && selectedTime >= legacyUntil,
                  )
                : "Шаг " + stepLabel}{" "}
              · {zone(offset)}
            </span>
            {model.some((m) => m.gaps) && (
              <span className="sn-gap-key">Нет данных</span>
            )}
            {previous.length > 0 && (
              <button
                onClick={() =>
                  apply(previous[previous.length - 1], previous.slice(0, -1))
                }
              >
                <Undo2 size={16} /> Вернуть период
              </button>
            )}
            {selectedTime !== null || historical ? (
              <button onClick={() => move(null)}>К последним</button>
            ) : (
              <span>Точек · {count(data.readings.length)}</span>
            )}
          </div>
          <div className="sn-report">
            <h2>За период</h2>
            <button
              className="sn-csv"
              aria-label="Скачать CSV"
              title="Все каналы за период, время в UTC"
              disabled={!last || exporting}
              onClick={saveCsv}
            >
              <Download size={17} />
              {exporting ? "Готовим…" : "CSV"}
            </button>
          </div>
          {csvError && (
            <p className="sn-error" role="alert">
              Не удалось скачать CSV. Попробуй ещё раз.
            </p>
          )}
          <Summary model={model} total={total} />
          {last && (
            <Journal
              key={minutes + "-" + end}
              rows={data.readings}
              channel={channel}
              offset={offset}
            />
          )}
        </div>
      ) : (
        !failed && (
          <div className="sn-blank">
            <div role="status" className="sn-loading">
              Загружаем показания…
            </div>
          </div>
        )
      )}
    </div>
  );
}
