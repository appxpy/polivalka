import { ThemePicker } from "./ThemePicker";
import { Brand } from "./Brand";
import { useState } from "react";
import { session } from "../client";
import "../login.css";

export function Login({ onLogin }: { onLogin: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, err] = useState("");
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
            onLogin();
          } catch (e) {
            err((e as Error).message || "Браузер не сохранил сеанс");
          } finally {
            setBusy(false);
          }
        }}
      >
        <div>
          <Brand />
          <ThemePicker />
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
        <button disabled={busy} aria-busy={busy}>
          {busy ? "Входим…" : "Войти"}
        </button>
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
      <img src="/monstera-card.webp" alt="" />
    </main>
  );
}
