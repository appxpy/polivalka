import { useContext } from "react";
import { LinkContext } from "../link";
import { LinkStatus } from "./System";
import { useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import type { Channel, State } from "../../shared/api";

export const letter = (i: number) => "ABCDE"[i];
export const days = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (minute: number) =>
  pad(Math.floor(minute / 60)) + ":" + pad(minute % 60);
export const zone = (m: number) =>
  "UTC" + (m < 0 ? "−" : "+") + clock(Math.abs(m));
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

export function Overview({
  state,
  plant,
  water,
  schedule,
  select,
  choose,
  add,
  blocked,
}: {
  state: State;
  plant: Channel;
  water: () => void;
  schedule: () => void;
  select: () => void;
  choose: (i: number) => void;
  add: () => void;
  blocked: boolean;
}) {
  const [highlight, setHighlight] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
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
  const max = Math.max(1, ...data.map((v) => v.ml ?? 0));
  const total = data.reduce((acc, v) => acc + (v.ml ?? 0), 0);
  const image = /фикус|ficus/i.test(plant.name)
    ? "ficus"
    : /монстер|monstera/i.test(plant.name)
      ? "monstera"
      : /бонс|bonsai/i.test(plant.name)
        ? "bonsai"
        : null;
  const unavailable =
    useContext(LinkContext) === "offline"
      ? "Нет связи"
      : d.phase === "fault"
        ? "Ошибка контроллера"
        : !plant.available
          ? "Канал недоступен"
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
      <section className="pv-hero" key={plant.id}>
        <div className="pv-intro">
          <div className="pv-channel-list" aria-label="Растения">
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
              {plant.name}
            </button>
          </h1>
          <LinkStatus s={state} label={unavailable} />
          <div className="pv-actions">
            <button
              className="pv-primary"
              onClick={water}
              disabled={
                !!unavailable || blocked || d.phase !== "idle" || !!d.queued
              }
            >
              Полить
            </button>
            <button className="pv-next" onClick={schedule}>
              <small>
                {next && !desc
                  ? "Следующий полив · " + next.day.toLowerCase()
                  : "Расписание"}
              </small>
              <strong>
                {desc ||
                  (next
                    ? clock(next.rule.minute) + ", " + next.rule.ml + " мл"
                    : "Настроить")}
              </strong>
            </button>
          </div>
        </div>
        <div className="pv-art" aria-hidden="true">
          {image ? (
            <img alt="" src={"/" + image + ".png"} />
          ) : (
            <span>
              {letter(plant.id)}
              <img src="/mark.svg" alt="" />
            </span>
          )}
        </div>
        <section className="pv-graph">
          <div className="pv-between">
            <h2>Полив за неделю</h2>
            <span className="pv-mono">
              {total ? "≈ " + total + " мл" : "—"}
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
                  <i style={{ height: ((ml ?? 0) / max) * 100 + "%" }} />
                </span>
                {label}
              </button>
            ))}
          </div>
          <small aria-live="polite">
            {summary
              ? summary.date +
                " · " +
                (summary.ml === null ? "Нет данных" : "≈ " + summary.ml + " мл")
              : total
                ? "Расчётный объём по журналу канала"
                : "Пока нет данных об объёме"}
          </small>
        </section>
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
