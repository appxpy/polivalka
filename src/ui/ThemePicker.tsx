import { Sun, Moon, SunMoon } from "lucide-react";
import { useTheme, type Theme } from "../theme";

export function ThemePicker({ room = false }: { room?: boolean }) {
  const { theme, select } = useTheme(room);
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : SunMoon;
  return (
    <label className="pv-theme">
      <Icon size={20} aria-hidden="true" />
      <select
        aria-label="Тема оформления"
        value={theme}
        onChange={(event) => select(event.target.value as Theme)}
      >
        <option value="system">Как в системе</option>
        <option value="light">Светлая</option>
        <option value="dark">Тёмная</option>
      </select>
    </label>
  );
}
