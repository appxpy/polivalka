import { Sun, Moon, SunMoon } from "lucide-react";
import { useTheme } from "../theme";

const modes = [
  ["light", "Светлая", Sun],
  ["system", "Как в системе", SunMoon],
  ["dark", "Тёмная", Moon],
] as const;

export function ThemePicker({ room = false }: { room?: boolean }) {
  const { theme, select } = useTheme(room);
  return (
    <span
      className="pv-theme"
      role="group"
      aria-label="Тема оформления"
      data-mode={theme}
    >
      {modes.map(([mode, label, Icon]) => (
        <button
          key={mode}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={mode === theme}
          onClick={(event) => select(mode, event.currentTarget)}
        >
          <Icon size={17} aria-hidden="true" />
        </button>
      ))}
    </span>
  );
}
