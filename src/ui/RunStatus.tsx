import { useState } from "react";
import { Plus, Minus } from "lucide-react";
import { letter, displayTime, phases } from "../format";
import type { Controller } from "../useController";
import { Stop } from "./Controls";

export function RunStatus({
  controller,
  immersive,
}: {
  controller: Controller;
  immersive: boolean;
}) {
  const {
    state: s,
    offline,
    active,
    issue,
    busy,
    blocked,
    show,
    running,
  } = controller;
  const d = s.device;
  const [step, setStep] = useState(10);
  const measuring = d.mode === "measure" && d.phase === "pumping";
  const draft = d.draft;
  const status = offline
    ? "Нет связи"
    : d.phase === "fault"
      ? "Ошибка контроллера"
      : d.paused
        ? "На паузе"
        : d.empty
          ? "Нет воды"
          : null;

  return (
    <>
      {status && !(immersive && !s.online) && (
        <div className="pv-alert" role="status">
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
              <Stop controller={controller} />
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
        <div className="pv-alert" role="status">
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
    </>
  );
}
