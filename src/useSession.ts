import { useEffect, useRef, useState } from "react";
import type { PanelState } from "./link";
import { commandSchema } from "../shared/api";
import { Demo } from "./demo";
import type { CommandInput } from "./useController";
import { Expired, readState, postCommand, session } from "./client";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useSession() {
  const [demo] = useState(() =>
    location.hash === "#demo" ? new Demo() : null,
  );
  const [active, setActive] = useState(true);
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
      const next = await readState(signal);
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
  async function send(input: CommandInput) {
    const c = commandSchema.parse({ ...input, id: crypto.randomUUID() });
    if (demo) {
      demo.apply(c);
      set(structuredClone(demo.state));
      return;
    }
    await postCommand(c);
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

  function loggedIn() {
    err("");
    setActive(true);
  }
  return { state: s, active, demo: !!demo, error, loggedIn, logout, send };
}
