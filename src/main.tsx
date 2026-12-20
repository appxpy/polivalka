import { createRoot } from "react-dom/client";
import { useEffect, useState, useRef } from "react";
import "@fontsource-variable/manrope";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import App from "./App";
import { type State, type Command, commandSchema } from "../shared/api";
import { Demo } from "./demo";
import "./login.css";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function request(token: string, c?: Command) {
  const r = await fetch(c ? "/api/commands" : "/api/state", {
    method: c ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: c ? JSON.stringify(c) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!r.headers.get("content-type")?.includes("application/json"))
    throw Error("API недоступен. Для локального просмотра открой демо.");
  const data = (await r.json()) as State & { error?: string };
  if (!r.ok) throw Error(data.error || "Ошибка связи");
  return data;
}
function Root() {
  const [demo, setDemo] = useState(() =>
    location.hash === "#demo" ? new Demo() : null,
  );
  const [token, setToken] = useState(sessionStorage.getItem("token") || "");
  const [s, set] = useState<State | null>(demo?.state ?? null);
  const [error, err] = useState("");
  const seq = useRef(0);
  const last = useRef(0);
  function logout() {
    sessionStorage.removeItem("token");
    location.replace(location.pathname + "#login");
    location.reload();
  }
  async function poll() {
    const num = ++seq.current;
    try {
      const next: State = await request(token);
      if (num > last.current) {
        last.current = num;
        set(next);
        err("");
      }
      return next;
    } catch (e) {
      if (num > last.current) {
        last.current = num;
        set((old) => (old ? { ...old, online: false } : null));
        err((e as Error).message);
      }
      throw e;
    }
  }
  useEffect(() => {
    if (demo) {
      const timer = setInterval(() => {
        if (demo.end) {
          demo.update();
          set(structuredClone(demo.state));
        }
      }, 250);
      return () => clearInterval(timer);
    }
    if (!token) return;
    let off = false;
    async function run() {
      while (!off) {
        await poll().catch(() => {});
        await wait(document.hidden ? 5000 : 1700);
      }
    }
    run();
    return () => {
      off = true;
    };
  }, [demo, token]);
  async function send(input: Omit<Command, "id">) {
    const c = commandSchema.parse({ ...input, id: crypto.randomUUID() });
    if (demo) {
      demo.apply(c);
      set(structuredClone(demo.state));
      return;
    }
    await request(token, c);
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
  if (s) return <App state={s} demo={!!demo} send={send} logout={logout} />;
  return (
    <main className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          let key = String(new FormData(e.currentTarget).get("key")).trim();
          try {
            const data = await request(key);
            sessionStorage.setItem("token", key);
            setToken(key);
            set(data);
          } catch (e) {
            err((e as Error).message);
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
        <button>Войти</button>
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
