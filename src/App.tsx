import { ThemePicker } from "./ui/ThemePicker";
import { Glass } from "./ui/Glass";
import { useState, useLayoutEffect } from "react";
import {
  Sprout,
  ChartSpline,
  CalendarDays,
  Settings2,
  Box,
  Power,
} from "lucide-react";
import { Brand } from "./ui/Brand";
import type { State } from "../shared/api";
import { useController, type Send } from "./useController";
import { phases } from "./format";
import { Sensors } from "./ui/Sensors";
import { Overview } from "./ui/Overview";
import { System } from "./ui/System";
import { Settings } from "./ui/Settings";
import { Schedule } from "./ui/Schedule";
import { Notice, AddPlant } from "./ui/Controls";
import { CommandDialog } from "./ui/CommandDialog";
import { RunStatus } from "./ui/RunStatus";
import "./app.css";

type Props = { state: State; send: Send; demo: boolean; logout: () => void };
const routes = {
  "/": { title: "Обзор", icon: Sprout },
  "/sensors": { title: "Датчики", icon: ChartSpline },
  "/schedule": { title: "Расписание", icon: CalendarDays },
  "/settings": { title: "Настройки", icon: Settings2 },
  "/system": { title: "Система", icon: Box },
};
type Page = keyof typeof routes;
const paths = Object.keys(routes) as Page[];
const currentPage = () =>
  paths.find((path) => path === location.pathname) ?? "/";

export default function App({ state: s, send, demo, logout }: Props) {
  const d = s.device;

  const [page, setPage] = useState(currentPage);
  const controller = useController(s, send, () => go("/"));
  const { plant, choose, blocked, show, dialog } = controller;
  function go(path: Page) {
    if (location.pathname !== path)
      history.pushState(null, "", path + location.hash);
    setPage(path);
  }
  useLayoutEffect(() => {
    function back() {
      setPage(currentPage());
      controller.dismiss();
    }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useLayoutEffect(() => {
    document.title = routes[page].title + " · Polivalka";
    return () => {
      document.title = "Polivalka · Управление поливом";
    };
  }, [page]);
  function navigate(path: Page) {
    go(path);
    controller.dismiss();
    window.scrollTo(0, 0);
  }
  return (
    <div className={page === "/system" ? "pv pv-room" : "pv"}>
      <header className="pv-header">
        <button className="pv-brand" onClick={() => navigate("/")}>
          <Brand />
        </button>
        <nav className="pv-glass" aria-label="Разделы">
          <Glass scene={page + plant?.name} mobileDock />
          {paths.map((path) => {
            const { title, icon: Icon } = routes[path];
            return (
              <button
                key={path}
                aria-current={page === path ? "page" : undefined}
                onClick={() => navigate(path)}
              >
                <Icon
                  size={22}
                  strokeWidth={page === path ? 2.3 : 1.8}
                  aria-hidden="true"
                />
                {title}
              </button>
            );
          })}
        </nav>
        <div className="pv-tools">
          {demo && <span className="pv-mono">Демо</span>}
          <ThemePicker room={page === "/system"} />
          <button
            title={demo ? "Выйти из демо" : "Выйти"}
            aria-label="Выйти"
            onClick={logout}
          >
            <Power size={19} />
          </button>
        </div>
      </header>

      {!dialog && <Notice controller={controller} />}
      <RunStatus
        key={d.phase}
        controller={controller}
        immersive={page === "/system"}
      />
      <main className="pv-sheet">
        {page === "/system" ? (
          <System demo={demo} s={s} phase={phases[d.phase]} />
        ) : page === "/sensors" ? (
          <Sensors
            demo={demo}
            offset={d.utcOffset}
            plants={s.channels}
            plant={plant}
            choose={choose}
          />
        ) : !plant && page !== "/settings" ? (
          <section className="pv-empty">
            <h1>{s.lastSeen ? "Растения" : "Подключение"}</h1>
            {s.lastSeen ? (
              <AddPlant controller={controller} />
            ) : (
              <p>
                Список растений появится после первого обмена с контроллером.
              </p>
            )}
          </section>
        ) : page === "/" ? (
          <Overview
            state={s}
            plant={plant}
            system={() => navigate("/system")}
            water={() => show("water")}
            select={() => show("select")}
            choose={choose}
            add={() => show("plantAdd")}
            schedule={() => navigate("/schedule")}
            blocked={blocked}
          />
        ) : page === "/schedule" ? (
          <Schedule controller={controller} />
        ) : (
          <Settings demo={demo} controller={controller} />
        )}
      </main>
      {dialog && (
        <CommandDialog
          key={dialog.panel}
          controller={controller}
          dialog={dialog}
        />
      )}
    </div>
  );
}
