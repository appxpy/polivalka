import {
  createContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

export const MotionReady = createContext(false);

// The shell is already mounted so the browser knows which fonts and images
// are needed. Never delay access to an active watering operation.
export function Entrance({
  children,
  urgent = false,
}: {
  children: ReactNode;
  urgent?: boolean;
}) {
  const [phase, set] = useState<"loading" | "static" | "ready">(
    urgent ? "static" : "loading",
  );
  useLayoutEffect(() => {
    if (phase !== "loading") return;
    if (urgent) {
      set("static");
      return;
    }
    const root = document.getElementById("root")!;
    const controller = new AbortController();
    const { signal } = controller;
    const loaded =
      document.readyState === "complete"
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            window.addEventListener("load", () => resolve(), {
              once: true,
              signal,
            });
          });
    const images = Array.from(
      root.querySelectorAll<HTMLImageElement>("img[src]"),
      (img) => img.decode(),
    );
    // Resolve layout-dependent font requests before observing FontFaceSet.ready.
    root.getBoundingClientRect();
    const timeout = window.setTimeout(() => set("static"), 3500);
    Promise.allSettled([loaded, document.fonts.ready, ...images]).then(() => {
      if (!signal.aborted) set("ready");
    });
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [phase, urgent]);
  return (
    <MotionReady.Provider value={phase === "ready"}>
      <div data-entrance={phase}>{children}</div>
    </MotionReady.Provider>
  );
}
