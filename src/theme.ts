import { useLayoutEffect, useState } from "react";
const key = "polivalka.theme";
export type Theme = "light" | "dark" | "system";
function read(): Theme {
  const saved = document.documentElement.dataset.preference;
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function useTheme(room: boolean) {
  const [theme, setTheme] = useState(read);
  useLayoutEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && system.matches);
      const html = document.documentElement;
      html.dataset.preference = theme;
      html.dataset.theme = dark ? "dark" : "light";
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute(
          "content",
          room ? "#30271e" : dark ? "#131517" : "#f9f8f4",
        );
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme, room]);
  function select(next: Theme) {
    setTheme(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Private windows may disallow persistence. */
    }
  }
  return { theme, select };
}
