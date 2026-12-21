import { LinkContext, useLink, type PanelState } from "./link";
import { createRoot } from "react-dom/client";
import { useEffect, useState, useRef } from "react";
import "@fontsource-variable/manrope";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import App from "./App";
import { type Command, commandSchema } from "../shared/api";
import { Demo } from "./demo";
import "./login.css";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
sessionStorage.removeItem("token");
class Expired extends Error {}
async function session(action: "login" | "logout", key?: string) {
  const r = await fetch("/api/" + action, {
    method: "POST",
    headers: key ? { Authorization: "Bearer " + key } : {},
    signal: AbortSignal.timeout(8000),
  });
  if (r.status !== 204)
    throw Error(r.status === 401 ? "Неверный ключ" : "Нет связи с сервером");
}
async function request(c?: Command, signal?: AbortSignal) {
  const r = await fetch(c ? "/api/commands" : "/api/state", {
    method: c ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
    },
    body: c ? JSON.stringify(c) : undefined,
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(5000),
  });
  if (r.status === 401) throw new Expired();
  if (!r.headers.get("content-type")?.includes("application/json"))
    throw Error("API недоступен. Для локального просмотра открой демо.");
  const data = (await r.json()) as PanelState & { error?: string };
  if (!r.ok) throw Error(data.error || "Ошибка связи");
  if (!c) {
    const serverTime = Number(r.headers.get("X-Server-Time"));
    data.receivedAt = Date.now();
    data.clockOffset = serverTime > 0 ? serverTime - data.receivedAt : 0;
  }
  return data;
}
function Root() {
  const [demo, setDemo] = useState(() =>
    location.hash === "#demo" ? new Demo() : null,
  );
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [s, set] = useState<PanelState | null>(demo?.state ?? null);
  const [error, err] = useState("");
  const seq = useRef(0);
  const last = useRef(0);
  async function logout() {
    if (demo) {
      location.replace(location.pathname);
      return;
    }
    try {
      await session("logout");
      last.current = ++seq.current;
      setActive(false);
      set(null);
      err("");
    } catch {
      window.alert("Не удалось выйти. Проверь соединение и повтори выход.");
    }
  }
  async function poll(signal?: AbortSignal) {
    const num = ++seq.current;
    try {
      const next = await request(undefined, signal);
      signal?.throwIfAborted();
      if (num > last.current) {
        last.current = num;
        set(next);
        err("");
      }
      return next;
    } catch (e) {
      if (signal?.aborted) throw e;
      if (num > last.current) {
        if (e instanceof Expired) {
          last.current = num;
          setActive(false);
          set(null);
          err("");
          throw e;
        }
        err((e as Error).message);
      }
      throw e;
    }
  }
  useEffect(() => {
    if (demo) {
      const timer = setInterval(() => {
        if (demo.end || Date.now() - (demo.state.lastSeen ?? 0) >= 2000) {
          demo.update();
          set(structuredClone(demo.state));
        }
      }, 250);
      return () => clearInterval(timer);
    }
    if (!active) return;
    // iOS suspends timers in the background. Refresh the snapshot on return
    // without replaying commands or starting a second polling loop.
    let current: AbortController | undefined;
    let timer: number | undefined;
    let retry = 350;
    let started = 0;
    function cancel() {
      clearTimeout(timer);
      current?.abort();
    }
    function run() {
      cancel();
      if (document.hidden) return;
      started = Date.now();
      const controller = new AbortController();
      current = controller;
      function schedule(delay: number) {
        clearTimeout(timer);
        timer = window.setTimeout(run, delay);
      }
      function failed() {
        schedule(retry);
        retry = Math.min(2000, retry * 2);
      }
      // A stalled read must not hold the loop until fetch settles.
      timer = window.setTimeout(() => {
        controller.abort();
        err("Нет ответа сайта");
        failed();
      }, 2800);
      poll(controller.signal).then(
        (snapshot) => {
          if (controller.signal.aborted) return;
          retry = 350;
          schedule(
            snapshot.online && snapshot.device.phase !== "idle" ? 450 : 1700,
          );
        },
        (e) => {
          if (controller.signal.aborted) return;
          if (e instanceof Expired) cancel();
          else failed();
        },
      );
    }
    function focus() {
      if (Date.now() - started > 2000) run();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void run();
    }
    document.addEventListener("visibilitychange", run);
    window.addEventListener("pageshow", restore);
    window.addEventListener("online", run);
    window.addEventListener("focus", focus);
    run();
    return () => {
      cancel();
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("online", run);
    };
  }, [demo, active]);
  async function send(input: Omit<Command, "id">) {
    const c = commandSchema.parse({ ...input, id: crypto.randomUUID() });
    if (demo) {
      demo.apply(c);
      set(structuredClone(demo.state));
      return;
    }
    await request(c);
    const until = Date.now() + 13000;
    while (Date.now() < until) {
      const state = await poll();
      if (state.result?.id === c.id) {
        if (!state.result.ok) throw Error(state.result.message);
        return;
      }
      await wait(500);
    }
    throw Error(
      "Контроллер не подтвердил команду. Проверь состояние перед повтором.",
    );
  }
  const link = useLink(s);
  if (s)
    return (
      <LinkContext.Provider value={link}>
        <App
          state={link === "live" || !s.online ? s : { ...s, online: false }}
          demo={!!demo}
          send={send}
          logout={logout}
        />
      </LinkContext.Provider>
    );
  // Keep the initial HTML loader until the session is known. Network
  // failures are retried by the polling loop and do not imply a logout.
  if (active) {
    if (!error) return null;
    return (
      <main className="boot" role="status">
        <img src="/mark.svg" width="60" height="25" alt="Polivalka" />
        Нет ответа. Пробуем снова…
      </main>
    );
  }
  return (
    <main className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          const key = String(new FormData(e.currentTarget).get("key")).trim();
          try {
            await session("login", key);
            err("");
            setActive(true);
          } catch (e) {
            err((e as Error).message || "Браузер не сохранил сеанс");
          } finally {
            setBusy(false);
          }
        }}
      >
        <div>
          <img src="/mark.svg" width="56" /> polivalka
        </div>
        <h1>Управление поливом</h1>
        <label>
          Ключ владельца
          <input
            type="password"
            name="key"
            required
            autoComplete="current-password"
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>{busy ? "Входим…" : "Войти"}</button>
        <small>На этом устройстве вход сохранится на 90 дней</small>
        <button
          type="button"
          onClick={() => {
            location.hash = "demo";
            location.reload();
          }}
        >
          Посмотреть демо без устройства →
        </button>
      </form>
      <img src="/monstera.png" alt="" />
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Root />);
