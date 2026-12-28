import { Dropdown } from "./Dropdown";
import { useContext, useRef, useEffect, useState, lazy, Suspense } from "react";
import { Activity, Cpu, Droplets, Timer } from "lucide-react";
import type { State } from "../../shared/api";
import { LinkContext, linkLabel, type PanelState } from "../link";
import { letters } from "../format";
import { Ping } from "./Ping";
import { Firmware, Uptime } from "./Uptime";

const Rig = lazy(() => import("./Rig"));

function stamp(at: number) {
  return new Date(at).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
export function LinkStatus({ s }: { s: PanelState }) {
  const link = useContext(LinkContext);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const serverNow = Math.max(now, s.receivedAt ?? now) + (s.clockOffset ?? 0);
  const age =
    s.lastSeen === null
      ? null
      : Math.max(0, Math.floor((serverNow - s.lastSeen) / 1000));
  return (
    <div>
      <div className="pv-status">
        <i
          className={
            link === "offline"
              ? "muted"
              : link === "delayed" || link === "stale"
                ? "muted delayed"
                : ""
          }
        />
        {linkLabel[link]}
        <span
          className="pv-ping"
          title="Пинг ESP32 за минуту · максимум за каждую секунду"
        >
          <Ping samples={s.pingHistory ?? []} now={serverNow} />
          Пинг{" "}
          {s.device.pingMs == null || link === "offline"
            ? "—"
            : s.device.pingMs + " мс"}
        </span>
      </div>
      {s.device.otaTarget && <Firmware state={s} />}
      <div className="pv-beat">
        Хартбит ·{" "}
        {s.lastSeen
          ? stamp(s.lastSeen) + (age !== null ? " · " + age + " с назад" : "")
          : "ещё не получен"}
      </div>
    </div>
  );
}
export function System({
  s,
  phase,
  demo,
}: {
  s: State;
  phase: string;
  demo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const d = s.device;
  const items = [
    [Cpu, "Контроллер", phase],
    [Activity, "Насос", d.pump ? "Включён" : "Выключен"],
    [
      Droplets,
      "Бак",
      d.empty ? "Пуст" : d.sensor ? "Есть вода" : "Без датчика",
    ],
    [
      Timer,
      "Расписание",
      d.paused
        ? "На паузе"
        : !d.clock
          ? "Нет времени"
          : s.rules.filter((r) => r.enabled).length + " активных",
    ],
  ] as const;
  return (
    <section className="room-shell">
      <div className="room-hud">
        <LinkStatus s={s} />
        <button
          className="room-stats"
          onClick={() => {
            setOpen(true);
            sheet.current?.showModal();
          }}
        >
          <Activity size={17} />
          Показания
        </button>
      </div>
      <Suspense fallback={<p>Загрузка макета…</p>}>
        <Rig s={s} phase={phase} />
      </Suspense>
      <dialog
        className="room-detail"
        ref={sheet}
        onClose={() => setOpen(false)}
        aria-label="Показания системы"
      >
        <div className="pv-between">
          <h2>Система</h2>
          <button onClick={() => sheet.current?.close()}>Закрыть ×</button>
        </div>
        {!s.online && (
          <p>
            {s.lastSeen
              ? "Снимок устарел. Текущее состояние неизвестно."
              : "Ещё нет данных от ESP32."}
          </p>
        )}
        <div className="pv-metrics">
          {items.map(([Icon, title, value]) => (
            <div key={title}>
              <span>
                <Icon size={17} />
                {title}
              </span>
              <strong>{s.lastSeen ? value : "—"}</strong>
            </div>
          ))}
        </div>
        <div className="pv-between">
          <h2>Сервоприводы</h2>
          <span className="pv-mono">PCA9685</span>
        </div>
        <div className="pv-drives">
          {Array.from(letters, (letter, i) => {
            const p = s.channels.find((x) => x.id === i),
              signal = d.servos?.[i],
              us = signal?.lastUs;
            const draft = d.activeChannel === i ? d.draft : null;
            const action =
              us == null
                ? "Нет команды"
                : us === (draft ?? p)?.openUs
                  ? "Открыть"
                  : us === (draft ?? p)?.closedUs
                    ? "Закрыть"
                    : "Импульс";
            const active = s.online && signal?.pwm;
            return (
              <div className="pv-drive" key={letter} data-active={!!active}>
                <b>{letter}</b>
                <div>
                  <small>CH0{i}</small>
                  <strong>{p?.name ?? (s.lastSeen ? "Свободно" : "—")}</strong>
                </div>
                <div>
                  <small>Последняя команда</small>
                  {signal
                    ? action
                    : p && !p.available
                      ? "Привод отключён"
                      : "Нет данных"}
                </div>
                <div>
                  <small>Импульс</small>
                  {us ? us + " мкс" : "—"}
                </div>
                <div>
                  <small>PWM</small>
                  {signal?.pwm == null
                    ? "—"
                    : signal.pwm
                      ? "Включён"
                      : "Выключен"}
                </div>
              </div>
            );
          })}
        </div>
        <p>
          Показаны команды сервам и состояние сигнала PWM. Датчиков положения
          нет. При отключении сигнала последняя команда остаётся на экране до
          перезапуска.
        </p>
        {open && <Uptime state={s} demo={demo} />}{" "}
      </dialog>
    </section>
  );
}
const names: Record<string, string> = {
  water: "Полив по объёму",
  timed: "Полив по времени",
  measure: "Замер",
  measureStop: "Конец замера",
  stop: "Стоп",
  resume: "Возобновление",
  tank: "Отметка бака",
  valve: "Положения клапана",
  valveTest: "Проверка клапана",
  tuneBegin: "Настройка клапана",
  tunePreview: "Движение сервы",
  tuneSave: "Сохранение настройки",
  tuneCancel: "Отмена настройки",
  plantAdd: "Добавление растения",
  plantRemove: "Удаление растения",
  rename: "Переименование",
  ruleSet: "Расписание",
  ruleDelete: "Удаление расписания",
  timezone: "Часовой пояс",
  calibrate: "Калибровка",
};
export function Logs({ s }: { s: State }) {
  const [filter, select] = useState(-1),
    [limit, more] = useState(10);
  const rows = s.history.filter((e) => filter < 0 || filter === e.channel);
  return (
    <section className="pv-history">
      <div className="pv-between">
        <h2>Логи</h2>
        <Dropdown
          label="Канал журнала"
          value={filter}
          onChange={(v) => {
            select(v);
            more(10);
          }}
          options={[
            { value: -1, label: "Все каналы" },
            ...Array.from(letters, (l, i) => ({
              value: i,
              label: "Канал " + l,
            })),
          ]}
        />
      </div>
      {!rows.length && <p>Событий пока нет</p>}
      {rows.slice(0, limit).map((e, i) => (
        <div key={i} className="pv-log">
          <time>{stamp(e.at)}</time>
          <span>
            {letters[e.channel]} ·{" "}
            {e.text.replace(
              / · (\w+)$/,
              (_, key) => " · " + (names[key] ?? key),
            )}
          </span>
          <strong>{e.ml ? e.ml + " мл" : ""}</strong>
        </div>
      ))}
      {rows.length > limit && (
        <button className="pv-link" onClick={() => more(limit + 20)}>
          Показать ещё
        </button>
      )}
    </section>
  );
}
