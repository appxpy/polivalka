import { useId } from "react";
import type { PingSample } from "../../shared/api";

export function Ping({ samples, now }: { samples: PingSample[]; now: number }) {
  const id = useId();
  const start = now - 60_000;
  const points = samples.filter(({ at }) => at > start && at <= now);
  const max = Math.max(20, ...points.map((p) => p.ms));
  const min = Math.max(0, Math.min(max - 15, ...points.map((p) => p.ms)) - 3);
  const lines: { d: string; from: string; to: string }[] = [];
  points.forEach(({ at, ms }, i) => {
    const x = ((at - start) / 600).toFixed(2);
    const y = (21 - ((ms - min) / (max - min)) * 18).toFixed(2);
    const line = lines.at(-1);
    if (!line || at - points[i - 1].at > 3000) {
      lines.push({ d: "M" + x + " " + y + "h0.01", from: x, to: x });
    } else {
      line.d += " L" + x + " " + y;
      line.to = x;
    }
  });
  return (
    <svg
      className="pv-spark"
      role="img"
      aria-label={
        points.length
          ? "Пинг за 60 секунд, максимум " +
            Math.max(...points.map((p) => p.ms)) +
            " мс"
          : "За 60 секунд нет данных о пинге"
      }
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient
          id={id}
          x1="0"
          x2="0"
          y1="0"
          y2="24"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="currentColor" stopOpacity=".45" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
        </linearGradient>
      </defs>
      <path
        fill={"url(#" + id + ")"}
        d={lines
          .map(({ d, from, to }) => d + " L" + to + " 24 H" + from + "Z")
          .join(" ")}
      />
      <path
        d={lines.map((l) => l.d).join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
