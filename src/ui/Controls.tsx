import { ArrowUpRight, ChevronDown, Plus, X } from "lucide-react";
import { letter } from "../format";
import type { Controller } from "../useController";

type Props = { controller: Controller };
function Stop({ controller: { offline, waiting, issue, active } }: Props) {
  return (
    <button
      className="pv-stop"
      disabled={offline || waiting === "stop"}
      onClick={() => issue("stop", {}, active)}
    >
      Стоп и пауза
    </button>
  );
}
function Notice({
  controller: { error, clearError, waiting, state: s },
}: Props) {
  return error ? (
    <div className="pv-error" role="alert">
      {error}
      <button aria-label="Скрыть ошибку" type="button" onClick={clearError}>
        <X size={18} />
      </button>
    </div>
  ) : waiting || s.pending ? (
    <div className="pv-note" role="status">
      Ждём ответа контроллера…
    </div>
  ) : null;
}
function ChoosePlant({ controller: { plant, id, show } }: Props) {
  return (
    <button
      className="pv-kicker"
      aria-haspopup="dialog"
      onClick={() => show("select")}
    >
      {plant ? letter(id) + " / " + plant.name : "Растения"}{" "}
      <ChevronDown size={16} />
    </button>
  );
}
function Measure({
  controller: {
    plant,
    blocked,
    busy,
    state: { device: d },
    show,
  },
}: Props) {
  return (
    <button
      className="pv-link"
      disabled={!plant?.available || blocked || busy || d.paused || d.empty}
      onClick={() => show("measure")}
    >
      Измерить расход <ArrowUpRight size={18} />
    </button>
  );
}
function AddPlant({ controller: { slots, show, blocked, busy } }: Props) {
  return (
    <button
      className="pv-dark"
      onClick={() => show("plantAdd")}
      disabled={blocked || busy || !slots.length}
    >
      <Plus size={18} />
      {slots.length ? "Добавить растение" : "Занято 5 из 5"}
    </button>
  );
}
export { Stop, Notice, ChoosePlant, Measure, AddPlant };
