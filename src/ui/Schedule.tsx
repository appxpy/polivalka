import { Plus, Trash2 } from "lucide-react";
import { days, zone, clock } from "../format";
import type { Controller } from "../useController";
import { ChoosePlant, Measure } from "./Controls";
export function Schedule({ controller }: { controller: Controller }) {
  const {
    state: s,
    plant,
    rules,
    maxMl,
    busy,
    blocked,
    show,
    issue,
  } = controller;
  const d = s.device;
  return (
    <section className="pv-section">
      <div className="pv-section-head">
        <h1>Расписание</h1>
        <ChoosePlant controller={controller} />
      </div>
      <div className="pv-between">
        <span className="pv-mono">
          {zone(d.utcOffset)} · Правил {s.rules.length} из 16
        </span>
        {!plant.available ? null : maxMl ? (
          <button
            className="pv-dark"
            disabled={blocked || busy || s.rules.length >= 16}
            onClick={() => show("ruleSet")}
          >
            <Plus size={18} />
            Добавить полив
          </button>
        ) : (
          <Measure controller={controller} />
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
                  ? "Клапан отключён"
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
      {!plant.available && (
        <p>Только датчик грунта. Для полива нужен клапан.</p>
      )}
      {plant.available && !maxMl && (
        <p>Для расписания сначала измерь расход.</p>
      )}
      {plant.available && !rules.length && (
        <p>У этого растения пока нет поливов по расписанию.</p>
      )}
      {rules.map((r) => (
        <div className="pv-rule" key={r.id}>
          <button
            disabled={busy || blocked || !plant.available}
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
            disabled={busy || blocked || !plant.available}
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
  );
}
