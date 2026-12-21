import { LinkContext, useLink } from "./link";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import App from "./App";
import { Login } from "./ui/Login";
import { useSession } from "./useSession";

sessionStorage.removeItem("token");

function Root() {
  const {
    state: s,
    active,
    demo,
    error,
    loggedIn,
    logout,
    send,
  } = useSession();
  const link = useLink(s);
  if (s)
    return (
      <LinkContext.Provider value={link}>
        <App
          state={link === "live" || !s.online ? s : { ...s, online: false }}
          demo={demo}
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
        <strong>
          <img src="/mark.svg" width="60" height="25" alt="" />
          <b>polivalka</b>
        </strong>
        Нет ответа. Пробуем снова…
      </main>
    );
  }
  return <Login onLogin={loggedIn} />;
}
createRoot(document.getElementById("root")!).render(<Root />);
