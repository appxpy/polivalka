import { Dropdown } from "./Dropdown";
import { useState, useLayoutEffect, useRef } from "react";
import { Check, X, ArrowUpRight } from "lucide-react";
import type { Rule } from "../../shared/api";
import { DoseFields, ScheduleFields } from "./WateringFields";
import { letter, days, clock, zone, displayTime } from "../format";
import { titles, type Controller, type Dialog } from "../useController";
import { Notice } from "./Controls";

const submitLabels: Partial<Record<Dialog["panel"], string>> = {
  water: "Начать полив",
  measure: "Начать замер",
  valveTest: "Проверить",
  tuneBegin: "Начать настройку",
  ruleDelete: "Удалить",
  plantRemove: "Удалить",
  plantAdd: "Добавить",
};

export function CommandDialog({
  controller,
  dialog: { panel, rule: r },
}: {
  controller: Controller;
  dialog: Dialog;
}) {
  const {
    state: s,
    id,
    plant,
    maxMl,
    show,
    choose,
    close,
    issue,
    blocked,
    offline,
    slots,
    busy,
    rules,
  } = controller;
  const d = s.device;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  // Keep edits independent of fresh snapshots while this dialog is open.
  const [slot, setSlot] = useState(panel === "plantAdd" ? slots[0] : id);
  const [name, setName] = useState(
    panel === "rename" ? (plant?.name ?? "") : "",
  );
  const [volume, setVolume] = useState(!!maxMl);
  const [num, setNum] = useState(() =>
    panel === "timezone"
      ? String(d.utcOffset)
      : panel === "measure"
        ? "100"
        : panel === "calibrate"
          ? ""
          : panel === "water" && !maxMl
            ? "5"
            : String(r?.ml ?? Math.min(50, maxMl)),
  );

  const [openUs, setOpen] = useState(String(plant?.openUs ?? 0));
  const [closedUs, setClosed] = useState(String(plant?.closedUs ?? 0));
  const [rule, edit] = useState<Rule>(
    r ?? {
      id: 0,
      channel: id,
      minute: 510,
      days: 127,
      enabled: true,
      ml: 50,
    },
  );
  const current = Number(num);
  const editing = panel === "ruleSet";
  const invalidPlant =
    panel === "plantAdd"
      ? !slots.includes(slot)
      : panel !== "select" &&
        panel !== "timezone" &&
        panel !== "tank" &&
        (!plant || id !== slot);
  function submit() {
    if (panel === "select" || invalidPlant) return;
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

  return (
    <dialog
      className="pv-dialog"
      ref={dialog}
      aria-labelledby="pv-title"
      onCancel={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="pv-between">
          <h2 id="pv-title">{titles[panel]}</h2>
          <button
            aria-label="Закрыть"
            className="pv-icon"
            type="button"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {panel === "select" ? (
          <>
            {s.channels.map((p) => (
              <button
                className="pv-choice"
                aria-pressed={p.id === id}
                key={p.id}
                type="button"
                onClick={() => {
                  choose(p.id);
                  close();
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
              <div className="pv-slot">
                Свободный канал
                <Dropdown
                  label="Свободный канал"
                  value={slot}
                  onChange={setSlot}
                  options={slots.map((i) => ({
                    value: i,
                    label: letter(i) + " · CH" + i,
                  }))}
                />
              </div>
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
                  {new TextEncoder().encode(name.trim()).length} / 47 байт UTF-8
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
                <div
                  className="pv-segments"
                  role="group"
                  aria-label="Режим полива"
                >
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
              <ScheduleFields rule={rule} edit={edit} utcOffset={d.utcOffset} />
            )}
            {(panel === "water" || editing) && (
              <DoseFields
                volume={volume || editing}
                maxMl={maxMl}
                msPerMl={d.msPerMl}
                num={num}
                setNum={setNum}
              />
            )}
            {panel === "ruleDelete" && (
              <p>
                {clock(rule.minute)} · {rule.ml} мл ·{" "}
                {days.filter((_, i) => rule.days & (1 << i)).join(" ")}
              </p>
            )}
            {panel === "measure" && (
              <p>
                Поставь мерный стакан с запасом на задержку связи. На отметке
                нажми «Завершить замер». Через 60 секунд насос остановится без
                сохранения.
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
                {panel === "measure" ? "Отметка" : "Фактический объём"}, мл ·
                1–5000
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
            {panel === "calibrate" && current > 0 && d.measuredMs != null && (
              <small>
                {Math.round(d.measuredMs / current)} мс/мл для всех каналов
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
                  Две разные точки от 1000 до 2000 мкс. Сохранение без движения.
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
                привод. При потере связи сигнал остаётся активным, серва может
                нагреваться. Насос заблокирован до выхода.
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
                <small>{zone(current)} · применяется ко всем расписаниям</small>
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
              {submitLabels[panel] ?? "Сохранить"}
            </button>
          </>
        )}
        {offline && <small>Нет связи с контроллером</small>}
        <Notice controller={controller} />
      </form>
    </dialog>
  );
}
