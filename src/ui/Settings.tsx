import {
  Sprout,
  SlidersHorizontal,
  Waves,
  Cpu,
  ChevronDown,
} from "lucide-react";
import { letter, zone } from "../format";
import type { Controller } from "../useController";
import { ChoosePlant, Measure, AddPlant, Stop } from "./Controls";
import { Uptime } from "./Uptime";
import { Logs } from "./System";
export function Settings({
  controller,
  demo,
}: {
  controller: Controller;
  demo: boolean;
}) {
  const { state: s, id, plant, issue, busy, blocked, show } = controller;
  const d = s.device;
  return (
    <section className="pv-section">
      <div className="pv-section-head">
        <h1>Настройки</h1>
        <ChoosePlant controller={controller} />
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
                {!plant.available ? " · только датчик" : ""}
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
          <AddPlant controller={controller} />
        </article>
        {plant?.available && (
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
              <button disabled={busy || blocked} onClick={() => show("valve")}>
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
          {plant?.available && <Measure controller={controller} />}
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
            <button disabled={blocked || busy} onClick={() => show("timezone")}>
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
            <Stop controller={controller} />
          )}
        </article>
      </div>
      <Uptime state={s} demo={demo} />
      <Logs s={s} />
    </section>
  );
}
