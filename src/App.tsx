import { Uptime } from "./ui/Uptime";
import { useContext } from "react";
import { LinkContext } from "./link";
import { useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  ArrowUpRight,
  Sprout,
  SlidersHorizontal,
  Cpu,
  Waves,
  ChevronDown,
  Plus,
  Check,
  X,
  CalendarDays,
  Settings2,
  Box,
  Power,
  Trash2,
  Minus,
} from "lucide-react";
import {
  commandError,
  commandSchema,
  type Command,
  type State,
  type Rule,
} from "../shared/api";
import { Overview, clock, zone, days, letter } from "./ui/Overview";
import { System, Logs } from "./ui/System";
import "./app.css";

type Request = Omit<Command, "id"> & { value?: number; payload?: any };
type Props = {
  state: State;
  demo: boolean;
  send: (c: Request) => Promise<void>;
  logout: () => void;
};
const paths = ["/", "/schedule", "/settings", "/system"];
const tabIcons = [Sprout, CalendarDays, Settings2, Box];
const tabs = ["Обзор", "Расписание", "Настройки", "Система"];
const titles = {
  select: "Растения",
  plantAdd: "Добавить растение",
  rename: "Название растения",
  plantRemove: "Удалить растение?",
  water: "Разовый полив",
  ruleSet: "Расписание",
  ruleDelete: "Удалить полив?",
  measure: "Измерить расход",
  calibrate: "Сохранить замер",
  valve: "Импульсы клапана",
  valveTest: "Проверить клапан?",
  timezone: "Время контроллера",
  tank: "Отметка бака",
  tuneBegin: "Настройка клапана",
};
type Panel = keyof typeof titles;
const phases = {
  idle: "Ожидание",
  preparing: "Подготовка",
  opening: "Открытие клапана",
  pumping: "Идёт полив",
  draining: "Стекание воды",
  releasing: "Открытие клапанов",
  fault: "Ошибка контроллера",
  tuning: "Настройка клапана",
};
const displayTime = (ms: number) =>
  (ms / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 3 }) + " с";

export default function App({ state: s, send, demo, logout }: Props) {
  const d = s.device;
  const [page, setPage] = useState(() =>
      Math.max(0, paths.indexOf(location.pathname)),
    ),
    [chosen, choose] = useState(0);
  const [panel, setPanel] = useState<Panel | null>(null),
    [error, fail] = useState(""),
    [waiting, wait] = useState<Request["type"] | null>(null);
  const [name, setName] = useState(""),
    [slot, setSlot] = useState(0),
    [num, setNum] = useState(""),
    [volume, setVolume] = useState(false);
  const [openUs, setOpen] = useState(""),
    [closedUs, setClosed] = useState(""),
    [step, setStep] = useState(10);
  const [rule, edit] = useState<Rule>({
    id: 0,
    channel: 0,
    minute: 510,
    ml: 50,
    enabled: true,
    days: 127,
  });
  const root = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const plant = s.channels.find((p) => p.id === chosen) ?? s.channels[0];
  const id = plant?.id ?? 0;
  const active = d.activeChannel ?? id;
  const slots = [0, 1, 2, 3, 4].filter(
    (i) => !s.channels.some((p) => p.id === i),
  );
  const rules = s.rules
    .filter((r) => r.channel === id)
    .sort((a, b) => a.minute - b.minute);
  const offline = useContext(LinkContext) === "offline";
  const blocked = offline || !!waiting || !!s.pending;
  const busy = d.phase !== "idle" || d.queued > 0;
  const running = busy && d.phase !== "fault";
  const measuring = d.mode === "measure" && d.phase === "pumping";
  useLayoutEffect(() => {
    if (running) {
      setPanel(null);
      window.scrollTo(0, 0);
    }
  }, [running]);
  const maxMl = d.msPerMl ? Math.min(500, Math.floor(300000 / d.msPerMl)) : 0;
  const draft = d.draft;
  const current = Number(num);
  const editing = panel === "ruleSet";
  const invalidPlant =
    panel &&
    panel !== "select" &&
    panel !== "plantAdd" &&
    panel !== "timezone" &&
    panel !== "tank" &&
    (!plant || id !== slot);
  useLayoutEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      gsap.from(".pv-sheet", {
        opacity: 0,
        y: 8,
        duration: 0.18,
        ease: "power2.out",
        clearProps: "transform,opacity",
      });
      if (page === 0 && plant) {
        gsap.from(".pv-art > img", {
          opacity: 0,
          x: 18,
          duration: 0.24,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
        gsap.from(".pv-bars i", {
          height: 0,
          duration: 0.22,
          stagger: 0.012,
          ease: "power3.out",
          clearProps: "transform",
        });
      }
    }, root);
    return () => ctx.revert();
  }, [page, id, !!plant]);
  useLayoutEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
  function show(p: Panel, r?: Rule) {
    fail("");
    setPanel(p);
    setSlot(p === "plantAdd" ? slots[0] : id);
    setName(p === "rename" ? (plant?.name ?? "") : "");
    setVolume(!!maxMl);
    setNum(
      p === "timezone"
        ? String(d.utcOffset)
        : p === "measure"
          ? "100"
          : p === "calibrate"
            ? ""
            : p === "water" && !maxMl
              ? "5"
              : String(r?.ml ?? Math.min(50, maxMl)),
    );
    setOpen(String(plant?.openUs ?? 0));
    setClosed(String(plant?.closedUs ?? 0));
    edit(
      r ?? {
        id: 0,
        channel: id,
        minute: 510,
        days: 127,
        enabled: true,
        ml: 50,
      },
    );
  }
  function go(i: number) {
    if (location.pathname !== paths[i])
      history.pushState(null, "", paths[i] + location.hash);
    setPage(i);
  }
  useLayoutEffect(() => {
    function back() {
      setPage(Math.max(0, paths.indexOf(location.pathname)));
      setPanel(null);
    }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useLayoutEffect(() => {
    document.title = tabs[page] + " · Polivalka";
    const theme = document.querySelector('meta[name="theme-color"]');
    theme?.setAttribute("content", page === 3 ? "#30271e" : "#f9f8f4");
    return () => {
      document.title = "Polivalka · Управление поливом";
      theme?.setAttribute("content", "#f9f8f4");
    };
  }, [page]);
  function navigate(i: number) {
    go(i);
    setPanel(null);
    fail("");
    window.scrollTo(0, 0);
  }
  const serial = useRef(0);
  async function issue(
    type: Request["type"],
    args: Partial<Request> = {},
    channel = id,
  ) {
    if ((blocked && type !== "stop") || offline) return;
    const parsed = commandSchema.safeParse({
      type,
      channel,
      ...args,
      id: "ui",
    });
    if (!parsed.success) {
      fail(
        type === "rename" || type === "plantAdd"
          ? "Укажи имя до 47 байт без управляющих символов."
          : type === "valve"
            ? "Импульсы должны отличаться."
            : "Проверь значения и допустимые пределы.",
      );
      return;
    }
    const reason = commandError(parsed.data, s);
    if (reason) {
      fail(reason);
      return;
    }
    const ticket = ++serial.current;
    wait(type);
    fail("");
    try {
      await send({ type, channel, ...args });
      if (ticket !== serial.current) return;
      setPanel(null);
      if (type === "plantAdd") {
        choose(channel);
        go(0);
      }
      if (type === "plantRemove") go(0);
      if (type === "tuneBegin") setStep(10);
    } catch (e) {
      if (ticket === serial.current)
        fail(e instanceof Error ? e.message : "Нет ответа контроллера");
    } finally {
      if (ticket === serial.current) wait(null);
    }
  }
  function submit() {
    if (!panel || panel === "select" || invalidPlant) return;
    switch (panel) {
      case "plantAdd":
      case "rename":
        return issue(panel, { payload: { name: name.trim() } }, slot);
      case "water":
        return issue(volume ? "water" : "timed", { value: current });
      case "measure":
      case "calibrate":
      case "timezone":
        return issue(panel, { value: current });
      case "ruleSet":
        return issue(panel, {
          payload: {
            id: rule.id,
            enabled: rule.enabled,
            days: rule.days,
            minute: rule.minute,
            ml: current,
          },
        });
      case "ruleDelete":
        return issue(panel, { value: rule.id });
      case "valve":
        return issue(panel, {
          payload: { openUs: Number(openUs), closedUs: Number(closedUs) },
        });
      case "tank":
        return issue(panel, { value: d.manualEmpty ? 0 : 1 });
      default:
        return issue(panel);
    }
  }
  const title = panel ? titles[panel] : "";
  const status = offline
    ? "Нет связи"
    : d.phase === "fault"
      ? "Ошибка контроллера"
      : d.paused
        ? "На паузе"
        : d.empty
          ? "Нет воды"
          : null;
  const stop = (
    <button
      className="pv-stop"
      disabled={offline || waiting === "stop"}
      onClick={() => issue("stop", {}, active)}
    >
      Стоп и пауза
    </button>
  );
  const notice = error ? (
    <div className="pv-error" role="alert">
      {error}
      <button aria-label="Скрыть ошибку" onClick={() => fail("")}>
        <X size={18} />
      </button>
    </div>
  ) : waiting || s.pending ? (
    <div className="pv-note" role="status">
      Ждём ответа контроллера…
    </div>
  ) : null;
  const chooseButton = (
    <button className="pv-kicker" onClick={() => show("select")}>
      {plant ? letter(id) + " / " + plant.name : "Растения"}{" "}
      <ChevronDown size={16} />
    </button>
  );
  const calibration = (
    <button
      className="pv-link"
      disabled={!plant?.available || blocked || busy || d.paused || d.empty}
      onClick={() => show("measure")}
    >
      Измерить расход <ArrowUpRight size={18} />
    </button>
  );
  const addButton = (
    <button
      className="pv-dark"
      onClick={() => show("plantAdd")}
      disabled={blocked || busy || !slots.length}
    >
      <Plus size={18} />
      {slots.length ? "Добавить растение" : "Занято 5 из 5"}
    </button>
  );
  return (
    <div className={page === 3 ? "pv pv-room" : "pv"} ref={root}>
      <header className="pv-header">
        <button className="pv-brand" onClick={() => navigate(0)}>
          <img src="/mark.svg" alt="" />
          polivalka
        </button>
        <nav aria-label="Разделы">
          {tabs.map((t, i) => {
            const Icon = tabIcons[i];
            return (
              <button
                key={t}
                aria-current={page === i ? "page" : undefined}
                onClick={() => navigate(i)}
              >
                <Icon
                  size={22}
                  strokeWidth={page === i ? 2.3 : 1.8}
                  aria-hidden="true"
                />
                {t}
              </button>
            );
          })}
        </nav>
        <div className="pv-tools">
          {demo && <span className="pv-mono">Демо</span>}
          <button
            title={demo ? "Выйти из демо" : "Выйти"}
            aria-label="Выйти"
            onClick={logout}
          >
            <Power size={19} />
          </button>
        </div>
      </header>
      {!panel && notice}
      {status && !(page === 3 && !s.online) && (
        <div className="pv-alert">
          <div>
            <strong>{status}</strong>
            <small>
              {!s.online
                ? s.lastSeen
                  ? "Последняя связь " +
                    new Date(s.lastSeen).toLocaleString("ru-RU") +
                    ". Таймеры могут продолжать работу."
                  : "Ждём контроллер"
                : d.phase === "fault"
                  ? "Проверь контроллер и подключение клапанов"
                  : d.paused
                    ? "Пропущенные поливы не повторятся"
                    : "Проверь бак и датчик воды"}
            </small>
          </div>
          {!offline &&
            d.phase !== "fault" &&
            (d.paused ? (
              <button
                className="pv-dark"
                disabled={blocked}
                onClick={() => issue("resume")}
              >
                Снять паузу
              </button>
            ) : (
              d.manualEmpty && (
                <button
                  className="pv-dark"
                  disabled={blocked}
                  onClick={() => show("tank")}
                >
                  Бак наполнен
                </button>
              )
            ))}
        </div>
      )}
      {running && (
        <aside className="pv-run">
          <div className="pv-between">
            <div>
              <strong>
                {letter(active)} ·{" "}
                {measuring ? "Замер расхода" : phases[d.phase]}{" "}
                {d.remainingMs != null &&
                  s.online &&
                  displayTime(d.remainingMs)}
              </strong>
              <small>
                {!s.online
                  ? "Остановка не подтверждена. При необходимости отключи питание установки."
                  : d.queued
                    ? "В очереди " + d.queued
                    : d.phase === "tuning"
                      ? "Привод может нагреваться даже при потере связи"
                      : measuring
                        ? "Останови насос на отметке. Лимит 60 с."
                        : d.mode === "valveTest"
                          ? "Тест без насоса"
                          : d.pump
                            ? "Насос включён"
                            : "Насос выключен"}
              </small>
            </div>
            <div className="pv-row">
              {measuring && (
                <button
                  className="pv-dark"
                  disabled={blocked}
                  onClick={() => issue("measureStop", {}, active)}
                >
                  Завершить замер
                </button>
              )}
              {stop}
            </div>
          </div>
          {d.phase === "tuning" && (
            <div className="pv-tune">
              {draft && (
                <>
                  <div className="pv-segments">
                    {[false, true].map((closed) => (
                      <button
                        key={String(closed)}
                        disabled={blocked}
                        aria-pressed={draft.closed === closed}
                        onClick={() =>
                          issue(
                            "tunePreview",
                            { payload: { closed, delta: 0 } },
                            active,
                          )
                        }
                      >
                        {closed ? "Закрыть" : "Открыть"} ·{" "}
                        {closed ? draft.closedUs : draft.openUs}
                      </button>
                    ))}
                  </div>
                  <div className="pv-row">
                    <button
                      className="pv-icon"
                      aria-label="Уменьшить импульс"
                      disabled={blocked}
                      onClick={() =>
                        issue(
                          "tunePreview",
                          { payload: { closed: draft.closed, delta: -step } },
                          active,
                        )
                      }
                    >
                      <Minus />
                    </button>
                    <select
                      aria-label="Шаг регулировки"
                      value={step}
                      onChange={(e) => setStep(+e.target.value)}
                    >
                      {[5, 10, 20, 50, 100].map((n) => (
                        <option key={n} value={n}>
                          {n} мкс
                        </option>
                      ))}
                    </select>
                    <button
                      className="pv-icon"
                      aria-label="Увеличить импульс"
                      disabled={blocked}
                      onClick={() =>
                        issue(
                          "tunePreview",
                          { payload: { closed: draft.closed, delta: step } },
                          active,
                        )
                      }
                    >
                      <Plus />
                    </button>
                  </div>
                  <button
                    className="pv-dark"
                    disabled={blocked}
                    onClick={() => issue("tuneSave", {}, active)}
                  >
                    Сохранить
                  </button>
                </>
              )}
              <button
                disabled={blocked}
                onClick={() => issue("tuneCancel", {}, active)}
              >
                Отмена
              </button>
            </div>
          )}
        </aside>
      )}
      {!!d.measuredMs && !busy && (
        <div className="pv-alert">
          Замер · {displayTime(d.measuredMs)}
          <button
            className="pv-dark"
            disabled={blocked}
            onClick={() => show("calibrate")}
          >
            Ввести объём
          </button>
        </div>
      )}
      <main className="pv-sheet">
        {page === 3 ? (
          <System demo={demo} s={s} phase={phases[d.phase]} />
        ) : !plant && page !== 2 ? (
          <section className="pv-empty">
            <h1>{s.lastSeen ? "Растения" : "Подключение"}</h1>
            {s.lastSeen ? (
              addButton
            ) : (
              <p>
                Список растений появится после первого обмена с контроллером.
              </p>
            )}
          </section>
        ) : page === 0 ? (
          <Overview
            state={s}
            plant={plant}
            system={() => navigate(3)}
            water={() => show("water")}
            select={() => show("select")}
            choose={choose}
            add={() => show("plantAdd")}
            schedule={() => navigate(1)}
            blocked={blocked}
          />
        ) : page === 1 ? (
          <section className="pv-section">
            <div className="pv-section-head">
              <h1>Расписание</h1>
              {chooseButton}
            </div>
            <div className="pv-between">
              <span className="pv-mono">
                {zone(d.utcOffset)} · Правил {s.rules.length} из 16
              </span>
              {maxMl ? (
                <button
                  className="pv-dark"
                  disabled={
                    blocked || busy || !plant.available || s.rules.length >= 16
                  }
                  onClick={() => show("ruleSet")}
                >
                  <Plus size={18} />
                  Добавить полив
                </button>
              ) : (
                calibration
              )}
            </div>
            {!!rules.length && (
              <section className="pv-plan" aria-label="План на неделю">
                <div className="pv-between">
                  <h2>План на неделю</h2>
                  <span>
                    {d.paused
                      ? "На паузе"
                      : !plant.available
                        ? "Канал недоступен"
                        : !d.clock
                          ? "Ожидание времени"
                          : d.empty
                            ? "Нет воды"
                            : "По активным правилам"}
                  </span>
                </div>
                <div>
                  {days.map((day, i) => {
                    const dayRules = rules.filter(
                      (r) => r.enabled && r.days & (1 << i),
                    );
                    return (
                      <div key={day} data-planned={dayRules.length > 0}>
                        <span>{day}</span>
                        <b>
                          {dayRules.length
                            ? dayRules.reduce((sum, rule) => sum + rule.ml, 0)
                            : "—"}
                          {dayRules.length > 0 && <small> мл</small>}
                        </b>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
            {!d.clock && (
              <p>Часы не синхронизированы. Расписание ждёт точного времени.</p>
            )}
            {!plant.available && <p>Канал недоступен.</p>}
            {!maxMl && <p>Для расписания сначала измерь расход.</p>}
            {!rules.length && (
              <p>У этого растения пока нет поливов по расписанию.</p>
            )}
            {rules.map((r) => (
              <div className="pv-rule" key={r.id}>
                <button
                  disabled={busy || blocked}
                  onClick={() => show("ruleSet", r)}
                >
                  <strong>{clock(r.minute)}</strong>
                  <span>
                    {r.days === 127
                      ? "Каждый день"
                      : days.filter((_, i) => r.days & (1 << i)).join(" ")}
                  </span>
                  <b>{r.ml} мл</b>
                </button>
                <button
                  role="switch"
                  aria-label={"Полив " + clock(r.minute)}
                  aria-checked={r.enabled}
                  disabled={busy || blocked}
                  onClick={() =>
                    issue("ruleSet", {
                      payload: {
                        id: r.id,
                        minute: r.minute,
                        days: r.days,
                        ml: r.ml,
                        enabled: !r.enabled,
                      },
                    })
                  }
                />
                <button
                  className="pv-icon"
                  aria-label="Удалить полив"
                  disabled={busy || blocked}
                  onClick={() => show("ruleDelete", r)}
                >
                  <Trash2 size={19} />
                </button>
              </div>
            ))}
          </section>
        ) : (
          <section className="pv-section">
            <div className="pv-section-head">
              <h1>Настройки</h1>
              {chooseButton}
            </div>
            <div className="pv-grid">
              <article>
                <h2>
                  <Sprout size={21} aria-hidden="true" />
                  Растения
                </h2>
                {plant && (
                  <>
                    <p>
                      {plant.name} · канал {letter(id)}
                      {!plant.available ? " · недоступен" : ""}
                    </p>
                    <div className="pv-row">
                      <button
                        disabled={blocked || busy}
                        onClick={() => show("rename")}
                      >
                        Переименовать
                      </button>
                      <button
                        className="pv-delete"
                        disabled={blocked || busy}
                        onClick={() => show("plantRemove")}
                      >
                        Удалить
                      </button>
                    </div>
                  </>
                )}
                {addButton}
              </article>
              {plant && (
                <article>
                  <h2>
                    <SlidersHorizontal size={21} aria-hidden="true" />
                    Клапан {letter(id)}
                  </h2>
                  <p>
                    {plant.openUs} / {plant.closedUs} мкс · открытие / закрытие
                  </p>
                  <div className="pv-row">
                    <button
                      disabled={busy || blocked || !plant.available}
                      onClick={() => show("tuneBegin")}
                    >
                      Настроить положения
                    </button>
                    <button
                      disabled={busy || blocked}
                      onClick={() => show("valve")}
                    >
                      Ввести импульсы
                    </button>
                  </div>
                  <button
                    className="pv-dark"
                    disabled={
                      busy || blocked || !plant.available || d.empty || d.paused
                    }
                    onClick={() => show("valveTest")}
                  >
                    Проверить без насоса
                  </button>
                </article>
              )}
              <article>
                <h2>
                  <Waves size={21} aria-hidden="true" />
                  Насос
                </h2>
                <p>
                  {d.msPerMl
                    ? "≈ " +
                      Math.round(60000 / d.msPerMl) +
                      " мл/мин · " +
                      d.msPerMl +
                      " мс/мл"
                    : "Расход ещё не измерен"}
                </p>
                <small>Коэффициент общий для всех каналов</small>
                {calibration}
              </article>
              <article>
                <h2>
                  <Cpu size={21} aria-hidden="true" />
                  Система
                </h2>
                <p>
                  {d.sensor ? "Датчик воды включён" : "Бак отмечается вручную"}
                  {d.manualEmpty ? " · пуст" : ""}
                </p>
                <div className="pv-row">
                  <button disabled={blocked} onClick={() => show("tank")}>
                    {d.manualEmpty ? "Бак наполнен" : "Отметить пустым"}
                  </button>
                  <button
                    disabled={blocked || busy}
                    onClick={() => show("timezone")}
                  >
                    {zone(d.utcOffset)} <ChevronDown size={16} />
                  </button>
                </div>
                {d.paused ? (
                  <button
                    className="pv-dark"
                    disabled={blocked}
                    onClick={() => issue("resume")}
                  >
                    Снять паузу
                  </button>
                ) : (
                  stop
                )}
              </article>
            </div>
            <Uptime offset={d.utcOffset} demo={demo} />
            <Logs s={s} />
          </section>
        )}
      </main>
      <dialog
        className="pv-dialog"
        ref={dialog}
        aria-labelledby="pv-title"
        onCancel={() => setPanel(null)}
      >
        {panel && (
          <form
            key={panel}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="pv-between">
              <h2 id="pv-title">{title}</h2>
              <button
                aria-label="Закрыть"
                className="pv-icon"
                type="button"
                onClick={() => setPanel(null)}
              >
                <X />
              </button>
            </div>
            {panel === "select" ? (
              <>
                {s.channels.map((p) => (
                  <button
                    className="pv-choice"
                    key={p.id}
                    type="button"
                    onClick={() => {
                      choose(p.id);
                      setPanel(null);
                    }}
                  >
                    <span className="pv-mono">{letter(p.id)}</span>
                    {p.name}
                    {p.id === id && <Check size={18} />}
                  </button>
                ))}
                <button
                  type="button"
                  className="pv-dark"
                  disabled={blocked || busy || !slots.length}
                  onClick={() => show("plantAdd")}
                >
                  {slots.length ? "Добавить растение" : "Занято 5 из 5"}
                </button>
              </>
            ) : invalidPlant ? (
              <p>Состав растений изменился. Открой форму заново.</p>
            ) : (
              <>
                {panel !== "plantAdd" &&
                  panel !== "tank" &&
                  panel !== "timezone" &&
                  plant && (
                    <div className="pv-mono">
                      {letter(id)} / {plant.name}
                    </div>
                  )}
                {panel === "plantAdd" && (
                  <label>
                    Свободный канал
                    <select
                      value={slot}
                      onChange={(e) => setSlot(+e.target.value)}
                    >
                      {slots.map((i) => (
                        <option key={i} value={i}>
                          {letter(i)} · CH{i}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(panel === "plantAdd" || panel === "rename") && (
                  <label>
                    Название
                    <input
                      required
                      maxLength={47}
                      placeholder="Например, Фикус"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <small>
                      {new TextEncoder().encode(name.trim()).length} / 47 байт
                      UTF-8
                    </small>
                  </label>
                )}
                {panel === "plantRemove" && (
                  <p>
                    {rules.length
                      ? "Сначала удали правила этого растения в расписании."
                      : "Канал " +
                        letter(id) +
                        " освободится. История относится к выходу контроллера."}
                  </p>
                )}
                {panel === "water" && (
                  <>
                    <div className="pv-segments">
                      {["По времени", "По объёму"].map((mode, i) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={!!i && !maxMl}
                          aria-pressed={volume === !!i}
                          onClick={() => {
                            setVolume(!!i);
                            setNum(i ? String(Math.min(50, maxMl)) : "5");
                          }}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                    {!maxMl && (
                      <button
                        className="pv-link"
                        type="button"
                        onClick={() => show("measure")}
                      >
                        Для полива в мл измерь расход <ArrowUpRight size={17} />
                      </button>
                    )}
                  </>
                )}
                {editing && (
                  <>
                    <label>
                      Время · {zone(d.utcOffset)}
                      <input
                        type="time"
                        required
                        value={clock(rule.minute)}
                        onChange={(e) => {
                          if (e.target.value)
                            edit({
                              ...rule,
                              minute: e.target.valueAsNumber / 60000,
                            });
                        }}
                      />
                    </label>
                    <div className="pv-days">
                      {days.map((day, i) => (
                        <button
                          type="button"
                          key={day}
                          aria-pressed={!!(rule.days & (1 << i))}
                          onClick={() =>
                            edit({ ...rule, days: rule.days ^ (1 << i) })
                          }
                        >
                          {day}
                        </button>
                      ))}
                    </div>
                    {!rule.days && <small>Выбери хотя бы один день</small>}
                  </>
                )}
                {(panel === "water" || editing) && (
                  <>
                    <label>
                      {volume || editing
                        ? "Объём, мл · 1–" + maxMl
                        : "Время насоса, с · 1–300"}
                      <input
                        required
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max={volume || editing ? maxMl : 300}
                        value={num}
                        onChange={(e) => setNum(e.target.value)}
                      />
                    </label>
                    <div className="pv-row">
                      {(volume || editing
                        ? [50, 100, 200].filter((n) => n <= maxMl)
                        : [1, 5, 10, 30]
                      ).map((n) => (
                        <button
                          key={n}
                          type="button"
                          className="pv-chip"
                          onClick={() => setNum(String(n))}
                        >
                          {n} {volume || editing ? "мл" : "с"}
                        </button>
                      ))}
                    </div>
                    {current > 0 && (
                      <p>
                        Насос ·{" "}
                        {displayTime(
                          current *
                            (volume || editing ? (d.msPerMl ?? 0) : 1000),
                        )}
                        {volume || editing ? " · объём расчётный" : ""}
                      </p>
                    )}
                  </>
                )}
                {panel === "ruleDelete" && (
                  <p>
                    {clock(rule.minute)} · {rule.ml} мл ·{" "}
                    {days.filter((_, i) => rule.days & (1 << i)).join(" ")}
                  </p>
                )}
                {panel === "measure" && (
                  <p>
                    Поставь мерный стакан с запасом на задержку связи. На
                    отметке нажми «Завершить замер». Через 60 секунд насос
                    остановится без сохранения.
                  </p>
                )}
                {panel === "calibrate" && (
                  <p>
                    Насос работал {displayTime(d.measuredMs ?? 0)}. Дождись
                    последних капель и введи фактический объём в стакане.
                  </p>
                )}
                {(panel === "calibrate" || panel === "measure") && (
                  <label>
                    {panel === "measure" ? "Отметка" : "Фактический объём"}, мл
                    · 1–5000
                    <input
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="5000"
                      required
                      value={num}
                      onChange={(e) => setNum(e.target.value)}
                    />
                  </label>
                )}
                {panel === "calibrate" &&
                  current > 0 &&
                  d.measuredMs != null && (
                    <small>
                      {Math.round(d.measuredMs / current)} мс/мл для всех
                      каналов
                    </small>
                  )}
                {panel === "valve" && (
                  <>
                    <label>
                      Открытие, мкс
                      <input
                        type="number"
                        inputMode="numeric"
                        required
                        min="1000"
                        max="2000"
                        value={openUs}
                        onChange={(e) => setOpen(e.target.value)}
                      />
                    </label>
                    <label>
                      Закрытие, мкс
                      <input
                        type="number"
                        inputMode="numeric"
                        required
                        min="1000"
                        max="2000"
                        value={closedUs}
                        onChange={(e) => setClosed(e.target.value)}
                      />
                    </label>
                    <small>
                      Две разные точки от 1000 до 2000 мкс. Сохранение без
                      движения.
                    </small>
                  </>
                )}
                {panel === "valveTest" && (
                  <p>
                    Клапан закроется и снова откроется без запуска насоса.
                    Фактическое положение проверяй визуально.
                  </p>
                )}
                {panel === "tuneBegin" && (
                  <p>
                    Вход без движения. «Открыть», «Закрыть» и шаги сразу двигают
                    привод. При потере связи сигнал остаётся активным, серва
                    может нагреваться. Насос заблокирован до выхода.
                  </p>
                )}
                {panel === "timezone" && (
                  <label>
                    Смещение UTC в минутах
                    <input
                      type="number"
                      min="-720"
                      max="840"
                      required
                      value={num}
                      onChange={(e) => setNum(e.target.value)}
                    />
                    <small>
                      {zone(current)} · применяется ко всем расписаниям
                    </small>
                  </label>
                )}
                {panel === "tank" && (
                  <p>
                    {d.manualEmpty
                      ? "Снять ручную отметку пустого бака? Сигнал датчика останется в силе."
                      : "Отметить бак пустым? Насос остановится, очередь очистится."}
                  </p>
                )}
                <button
                  className="pv-primary"
                  disabled={
                    blocked ||
                    (panel === "plantRemove" && !!rules.length) ||
                    (editing && !rule.days)
                  }
                >
                  {panel === "water"
                    ? "Начать полив"
                    : panel === "measure"
                      ? "Начать замер"
                      : panel === "valveTest"
                        ? "Проверить"
                        : panel === "tuneBegin"
                          ? "Начать настройку"
                          : panel === "ruleDelete" || panel === "plantRemove"
                            ? "Удалить"
                            : panel === "plantAdd"
                              ? "Добавить"
                              : "Сохранить"}
                </button>
              </>
            )}
            {offline && <small>Нет связи с контроллером</small>}
            {notice}
          </form>
        )}
      </dialog>
    </div>
  );
}
