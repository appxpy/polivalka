import type { Rule } from "../../shared/api";
import { days, clock, zone, displayTime } from "../format";

type ScheduleProps = {
  rule: Rule;
  edit: (rule: Rule) => void;
  utcOffset: number;
};
export function ScheduleFields({ rule, edit, utcOffset }: ScheduleProps) {
  return (
    <>
      <label>
        Время · {zone(utcOffset)}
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
      <div className="pv-days" role="group" aria-label="Дни полива">
        {days.map((day, i) => (
          <button
            type="button"
            key={day}
            aria-pressed={!!(rule.days & (1 << i))}
            onClick={() => edit({ ...rule, days: rule.days ^ (1 << i) })}
          >
            {day}
          </button>
        ))}
      </div>
      {!rule.days && <small>Выбери хотя бы один день</small>}
    </>
  );
}

type DoseProps = {
  volume: boolean;
  maxMl: number;
  msPerMl: number | null;
  num: string;
  setNum: (n: string) => void;
};
export function DoseFields({ volume, maxMl, msPerMl, num, setNum }: DoseProps) {
  const current = Number(num);
  return (
    <>
      <label>
        {volume ? "Объём, мл · 1–" + maxMl : "Время насоса, с · 1–300"}
        <input
          required
          type="number"
          inputMode="numeric"
          min="1"
          max={volume ? maxMl : 300}
          value={num}
          onChange={(e) => setNum(e.target.value)}
        />
      </label>
      <div className="pv-row">
        {(volume
          ? [50, 100, 200].filter((n) => n <= maxMl)
          : [1, 5, 10, 30]
        ).map((n) => (
          <button
            key={n}
            type="button"
            className="pv-chip"
            aria-pressed={n === current}
            onClick={() => setNum(String(n))}
          >
            {n} {volume ? "мл" : "с"}
          </button>
        ))}
      </div>
      {current > 0 && (
        <p>
          Насос · {displayTime(current * (volume ? (msPerMl ?? 0) : 1000))}
          {volume ? " · объём расчётный" : ""}
        </p>
      )}
    </>
  );
}
