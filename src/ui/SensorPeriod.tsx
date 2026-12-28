import { useId, useRef, useState, useLayoutEffect } from "react";
import { CalendarDays, X } from "lucide-react";
import { zone } from "../format";
import {
  fixedRange,
  floorMinute,
  localMinute,
  minute,
  parseMinute,
  type SensorRange,
} from "../readings";

type Props = {
  start: number;
  right: number;
  offset: number;
  since: number | null;
  now: () => number;
  apply: (range: SensorRange) => void;
};

const units = [
  [1, "Минуты"],
  [60, "Часы"],
  [1440, "Дни"],
] as const;

function PeriodForm({
  start,
  right,
  since,
  offset,
  now,
  apply,
  close,
  relative,
}: Props & { close: () => void; relative: boolean }) {
  const [rolling, setRolling] = useState(relative);
  const [from, setFrom] = useState(() => localMinute(start, offset));
  const [to, setTo] = useState(() => localMinute(right, offset));
  const duration = (right - start) / minute + 1;
  const initialUnit =
    duration % 1440 === 0 ? 1440 : duration % 60 === 0 ? 60 : 1;
  const [unit, setUnit] = useState<number>(initialUnit);
  const [amount, setAmount] = useState(String(duration / initialUnit));
  const [error, setError] = useState("");
  const today = parseMinute(
    localMinute(now(), offset).slice(0, 10) + "T00:00",
    offset,
  );

  function fill(a: number, b: number) {
    setError("");
    setFrom(localMinute(a, offset));
    setTo(localMinute(b, offset));
  }

  function submit() {
    const current = now();
    if (rolling) {
      const minutes = Number(amount) * unit;
      if (!Number.isInteger(Number(amount)) || minutes < 2)
        return setError("Укажи целое число. Минимум — 2 минуты.");
      if (current - (minutes - 1) * minute < 0)
        return setError("Выбери период с 1970 года или позже.");
      apply({ minutes, end: null });
    } else {
      const a = parseMinute(from, offset),
        b = parseMinute(to, offset);
      if (!Number.isFinite(a) || !Number.isFinite(b))
        return setError("Укажи обе даты и время.");
      if (a < 0) return setError("Выбери начало с 1970 года или позже.");
      if (a >= b) return setError("Конец должен быть позже начала.");
      if (b > current)
        return setError(
          "Конец периода в будущем. Выбери время до текущей минуты.",
        );
      apply(fixedRange(a, b));
    }
    close();
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onChange={() => setError("")}
    >
      <div className="sn-picker-head">
        <strong>Период</strong>
        <span>{zone(offset)}</span>
        <button
          type="button"
          onClick={close}
          aria-label="Закрыть выбор периода"
        >
          <X size={19} />
        </button>
      </div>
      <div className="sn-periods" role="group" aria-label="Тип периода">
        <button
          type="button"
          aria-pressed={!rolling}
          onClick={() => {
            setRolling(false);
            setError("");
          }}
        >
          По датам
        </button>
        <button
          type="button"
          aria-pressed={rolling}
          onClick={() => {
            setRolling(true);
            setError("");
          }}
        >
          За последние
        </button>
      </div>
      {rolling ? (
        <div className="sn-rolling">
          <input
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            aria-label="Длительность"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <div className="sn-units" role="group" aria-label="Единица времени">
            {units.map(([value, title]) => (
              <button
                type="button"
                key={value}
                aria-pressed={unit === value}
                onClick={() => {
                  setUnit(value);
                  setError("");
                }}
              >
                {title}
              </button>
            ))}
          </div>
          <p>Период сдвигается с каждым обновлением.</p>
        </div>
      ) : (
        <>
          <label>
            Начало
            <input
              type="datetime-local"
              step={60}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            Конец
            <input
              type="datetime-local"
              step={60}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <div className="sn-shortcuts">
            <button type="button" onClick={() => fill(today, now())}>
              Сегодня
            </button>
            <button
              type="button"
              onClick={() => fill(today - 1440 * minute, today - minute)}
            >
              Вчера
            </button>
            {since !== null && since < now() && (
              <button type="button" onClick={() => fill(since, now())}>
                С начала записи
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="sn-apply">
        Применить
      </button>
    </form>
  );
}

export function SensorPeriod({
  label,
  active,
  relative,
  skew,
  ...props
}: Omit<Props, "now"> & {
  label: string;
  active: boolean;
  relative: boolean;
  skew: number;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = panel.current!;
    const anchor = trigger.current!;
    function position() {
      const rect = anchor.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight) return menu.hidePopover();
      const right = Math.min(innerWidth - 12, rect.right + 44);
      menu.style.setProperty("--picker-right", innerWidth - right + "px");
      menu.style.setProperty(
        "--picker-top",
        Math.max(12, Math.min(rect.bottom + 4, innerHeight - 442)) + "px",
      );
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position);
    };
  }, [open]);

  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="sn-range"
        data-active={active}
        aria-label={"Выбрать период, " + label}
        title="Выбрать период"
        aria-haspopup="dialog"
        aria-expanded={open}
        popoverTarget={id}
      >
        <CalendarDays size={16} aria-hidden="true" />
        <span>{label}</span>
      </button>
      <div
        ref={panel}
        id={id}
        role="dialog"
        popover="auto"
        className="pv-options sn-picker"
        aria-label="Выбор периода"
        onBeforeToggle={(e) => setOpen(e.newState === "open")}
      >
        {open && (
          <PeriodForm
            {...props}
            relative={relative}
            now={() => floorMinute(Date.now() + skew)}
            close={close}
          />
        )}
      </div>
    </>
  );
}
