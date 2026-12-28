import { Glass } from "./Glass";
import { usePlantMotion } from "../motion";
import { useRef, useContext, useState, useEffect } from "react";
import { LinkContext } from "../link";
import { LinkStatus } from "./System";
import {
  Expand,
  X,
  ArrowUpRight,
  Plus,
  Droplet,
  ChevronDown,
  CalendarClock,
  Box,
  ChartSpline,
} from "lucide-react";
import type { Channel, State } from "../../shared/api";

import { SoilPreview } from "./Sensors";
import { pad, letter, days, clock, zone, plantPortrait } from "../format";
const dayMs = 86400000;

function nextWater(state: State, plant: Channel, now: number) {
  const start = Math.floor(now / dayMs) * dayMs;
  const rules = state.rules
    .filter((r) => r.enabled && r.channel === plant.id)
    .sort((a, b) => a.minute - b.minute);
  for (let i = 0; i <= 7; i++) {
    const date = new Date(start + i * dayMs);
    const day = (date.getUTCDay() + 6) % 7;
    const rule = rules.find(
      (r) => r.days & (1 << day) && date.getTime() + r.minute * 60000 > now,
    );
    if (rule)
      return {
        rule,
        day: i === 0 ? "Сегодня" : i === 1 ? "Завтра" : days[day],
      };
  }
}

function PortraitViewer({ src, name }: { src: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoomed, zoom] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="pv-expand"
        type="button"
        aria-label="Увеличить фото"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <Expand size={18} />
      </button>
      <dialog
        className="pv-lightbox"
        ref={dialog}
        aria-label={name}
        onClose={() => {
          setOpen(false);
          zoom(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <button
          type="button"
          className="pv-dismiss"
          aria-label="Закрыть фото"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
        <button
          type="button"
          aria-label="Масштаб фото"
          aria-pressed={zoomed}
          className="pv-magnify"
          onClick={(e) => {
            const el = e.currentTarget;
            const rect = el.getBoundingClientRect();
            const x = e.detail ? (e.clientX - rect.left) / rect.width : 0.5;
            const y = e.detail ? (e.clientY - rect.top) / rect.height : 0.5;
            zoom(!zoomed);
            if (!zoomed)
              requestAnimationFrame(() => {
                const d = dialog.current;
                if (d)
                  d.scrollTo(
                    x * el.offsetWidth - d.clientWidth / 2,
                    y * el.offsetHeight - d.clientHeight / 2,
                  );
              });
          }}
        >
          {open && <img alt={name} src={src} decoding="async" />}
        </button>
      </dialog>
    </>
  );
}

export function Overview({
  state,
  demo,
  sensors,
  plant,
  water,
  schedule,
  select,
  choose,
  add,
  blocked,
  system,
}: {
  state: State;
  demo: boolean;
  sensors: () => void;
  plant: Channel;
  water: () => void;
  schedule: () => void;
  select: () => void;
  choose: (i: number) => void;
  add: () => void;
  blocked: boolean;
  system: () => void;
}) {
  const hero = useRef<HTMLElement>(null);
  usePlantMotion(hero, plant.id, plant.name);
  const channels = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setHighlight(null);
    setExpanded(false);
    const rail = channels.current;
    const tab = rail?.querySelector<HTMLButtonElement>("[aria-pressed=true]");
    if (rail && tab && rail.scrollWidth > rail.clientWidth) {
      const origin = rail.getBoundingClientRect();
      const rect = tab.getBoundingClientRect();
      if (rect.left < origin.left || rect.right > origin.right)
        rail.scrollLeft +=
          rect.left - origin.left + (rect.width - origin.width) / 2;
    }
  }, [plant.id]);
  const d = state.device;
  const offset = d.utcOffset * 60000;
  const now = (state.lastSeen ?? Date.now()) + offset;
  const next = nextWater(state, plant, now);
  const history = state.history
    .filter(
      (e) => e.channel === plant.id && !/^(Принято|Отклонено) · /.test(e.text),
    )
    .sort((a, b) => b.at - a.at);
  const data = Array.from({ length: 7 }, (_, i) => {
    const from = (Math.floor(now / dayMs) - 6 + i) * dayMs;
    const values = history.filter(
      (e) =>
        e.at + offset >= from && e.at + offset < from + dayMs && e.ml != null,
    );
    const date = new Date(from);
    return {
      label: days[(date.getUTCDay() + 6) % 7],
      date: date.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }),
      ml: values.length
        ? values.reduce((total, e) => total + (e.ml ?? 0), 0)
        : null,
    };
  });
  const hasVolume = data.some((v) => v.ml !== null);
  const max = Math.max(1, ...data.map((v) => v.ml ?? 0));
  const total = data.reduce((acc, v) => acc + (v.ml ?? 0), 0);
  const image = plantPortrait(plant.name);
  const src = image === "ficus" ? "/ficus-4k.webp" : "/" + image + ".png";
  const unavailable =
    useContext(LinkContext) === "offline"
      ? "Нет связи"
      : d.phase === "fault"
        ? "Ошибка контроллера"
        : d.paused
          ? "На паузе"
          : d.empty
            ? "Нет воды"
            : null;
  const desc =
    unavailable ||
    (!d.clock ? "Часы не настроены" : !d.msPerMl ? "Нужен замер" : null);
  const summary = highlight === null ? null : data[highlight];
  return (
    <>
      <div className="pv-strip">
        <div ref={channels} className="pv-channel-list" aria-label="Растения">
          {[...state.channels]
            .sort((a, b) => a.id - b.id)
            .map((p) => (
              <button
                key={p.id}
                title={p.name}
                aria-label={letter(p.id) + " · " + p.name}
                aria-pressed={p.id === plant.id}
                onClick={() => choose(p.id)}
              >
                <span>{letter(p.id)}</span>
                <b>{p.name}</b>
              </button>
            ))}
          {state.channels.length < 5 && (
            <button
              aria-label="Добавить растение"
              disabled={blocked || d.phase !== "idle"}
              onClick={add}
            >
              <Plus size={18} />
            </button>
          )}
        </div>
        <LinkStatus s={state} />
      </div>
      <section ref={hero} className="pv-hero" key={plant.id}>
        <div className="pv-intro">
          <h1
            className={
              plant.name.length > 10
                ? "pv-long"
                : plant.name.length > 6
                  ? "pv-medium"
                  : ""
            }
          >
            <button
              onClick={select}
              aria-label={"Выбрать растение, сейчас " + plant.name}
            >
              <span
                className="pv-plant-name"
                aria-hidden="true"
                key={plant.name}
              >
                {plant.name}
              </span>
              <ChevronDown aria-hidden="true" />
            </button>
          </h1>
          {plant.available ? (
            <div className="pv-actions">
              <button
                className="pv-primary"
                onClick={water}
                disabled={
                  !!unavailable || blocked || d.phase !== "idle" || !!d.queued
                }
              >
                <Droplet size={21} /> Полить
              </button>
              <button className="pv-next" onClick={schedule}>
                <CalendarClock size={20} aria-hidden="true" />
                <small>
                  {next && !desc
                    ? "Следующий полив · " + next.day.toLowerCase()
                    : "Расписание"}
                </small>
                <strong>
                  {desc ||
                    (next
                      ? clock(next.rule.minute) + " · " + next.rule.ml + " мл"
                      : "Настроить")}
                </strong>
              </button>
            </div>
          ) : (
            <div className="pv-actions">
              <button
                className="pv-primary"
                aria-label="Все датчики"
                onClick={sensors}
              >
                <ChartSpline size={21} /> Датчики
              </button>
              <div className="pv-sensor-mode">
                <strong>Только датчик</strong>
                <small>Клапан {letter(plant.id)} отключён</small>
              </div>
            </div>
          )}
        </div>
        <div className="pv-portrait">
          <div className="pv-art" aria-hidden="true">
            <span>{letter(plant.id)}</span>
            {image ? (
              <img
                alt=""
                data-plant={image}
                src={`/${image}-card.webp`}
                decoding="async"
                fetchPriority="high"
              />
            ) : null}
          </div>
          {image && <PortraitViewer src={src} name={plant.name} />}
          <div className="pv-legend pv-glass">
            <Glass scene={plant.name} />
            <span className="pv-mono">
              Канал {letter(plant.id)} / CH{pad(plant.id)}
            </span>
            <button onClick={system}>
              <Box size={17} />
              Система в 3D
            </button>
          </div>
        </div>
        {!plant.available ? (
          <SoilPreview demo={demo} plant={plant} offset={d.utcOffset} />
        ) : (
          <section className="pv-graph">
            <div className="pv-between">
              <h2>Полив за неделю</h2>
              <span className="pv-mono">
                {hasVolume ? "≈ " + total + " мл" : "—"}
              </span>
            </div>
            <div className="pv-bars" onMouseLeave={() => setHighlight(null)}>
              {data.map(({ ml, date, label }, i) => (
                <button
                  key={date}
                  aria-label={
                    date + ", " + (ml === null ? "нет данных" : ml + " мл")
                  }
                  onClick={() => setHighlight(i)}
                  onFocus={() => setHighlight(i)}
                  onBlur={() => setHighlight(null)}
                  onMouseEnter={() => setHighlight(i)}
                >
                  <span>
                    <i style={{ height: ((ml ?? 0) / max) * 100 + "%" }}>
                      <b>{ml ?? "–"}</b>
                    </i>
                  </span>
                  {label}
                </button>
              ))}
            </div>
            <small aria-live="polite">
              {summary
                ? summary.date +
                  " · " +
                  (summary.ml === null
                    ? "Нет данных"
                    : "≈ " + summary.ml + " мл")
                : hasVolume
                  ? "Расчётный объём в мл по журналу канала"
                  : "Пока нет данных об объёме"}
            </small>
          </section>
        )}
      </section>
      <section className="pv-history">
        <div className="pv-between">
          <h2>История канала {letter(plant.id)}</h2>
          <span className="pv-mono">{zone(d.utcOffset)}</span>
        </div>
        {!history.length && <p>Пока нет событий</p>}
        {history.slice(0, expanded ? undefined : 3).map((e, i) => (
          <div className="pv-log" key={i}>
            <time className="pv-mono">
              {new Date(e.at + offset).toLocaleString("ru-RU", {
                timeZone: "UTC",
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
            <span>{e.text}</span>
            <strong>{e.ml != null ? "≈ " + e.ml + " мл" : ""}</strong>
          </div>
        ))}
        {history.length > 3 && (
          <button className="pv-link" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Свернуть" : "Все события"} <ArrowUpRight size={16} />
          </button>
        )}
      </section>
    </>
  );
}
