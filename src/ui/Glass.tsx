import { useEffect, useRef } from "react";
import { drawGlass } from "../glass";

export function Glass({
  scene,
  mobileDock = false,
}: {
  scene: string;
  mobileDock?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext("2d");
    if (!context) return;
    const host = canvas.parentElement!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let x = 0.24,
      y = -0.1,
      frame = 0;
    function paint() {
      frame = 0;
      if (!document.hidden) drawGlass(context!, x, y);
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function illuminate(event: PointerEvent) {
      if (reduced.matches || event.pointerType !== "mouse") return;
      const rect = host.getBoundingClientRect();
      x = (event.clientX - rect.left) / rect.width;
      y = (event.clientY - rect.top) / rect.height;
      schedule();
    }
    function reset() {
      x = 0.24;
      y = -0.1;
      schedule();
    }
    function scroll() {
      if (mobileDock && innerWidth <= 760) schedule();
    }
    const size = new ResizeObserver(schedule);
    size.observe(host);
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const photo = document.querySelector(".pv-art > img");
    photo?.addEventListener("load", schedule);
    const settled = setTimeout(schedule, 820);
    host.addEventListener("pointermove", illuminate);
    host.addEventListener("pointerleave", reset);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      size.disconnect();
      theme.disconnect();
      photo?.removeEventListener("load", schedule);
      host.removeEventListener("pointermove", illuminate);
      host.removeEventListener("pointerleave", reset);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", schedule);
    };
  }, [scene, mobileDock]);
  return <canvas className="pv-lens" ref={ref} aria-hidden="true" />;
}
