import { useContext, useEffect, useRef } from "react";
import { MotionReady } from "../entrance";
import { drawGlass } from "../glass";

export function Glass({
  scene,
  mobileDock = false,
}: {
  scene: string;
  mobileDock?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const ready = useContext(MotionReady);
  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext("2d");
    if (!ready || !context) return;
    const host = canvas.parentElement!;
    const hero = document.querySelector(".pv-hero");
    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    const transparency = matchMedia("(prefers-reduced-transparency: reduce)");
    let frame = 0,
      timer = 0;
    // Native backdrop-filter follows moving content. Only sample pixels for
    // the refracted rim when the actual background is stable.
    function paint() {
      frame = 0;
      if (
        document.hidden ||
        transparency.matches ||
        hero?.hasAttribute("data-waiting")
      )
        return;
      if (picture?.getAnimations().some((a) => a.playState === "running"))
        return;
      drawGlass(context!, 0.24, -0.1);
      canvas.style.opacity = "";
    }
    function schedule() {
      if (!frame && !timer) frame = requestAnimationFrame(paint);
    }
    function settle() {
      cancelAnimationFrame(frame);
      frame = 0;
      clearTimeout(timer);
      canvas.style.opacity = "0";
      timer = window.setTimeout(() => {
        timer = 0;
        schedule();
      }, 120);
    }
    function scroll() {
      if (mobileDock && innerWidth <= 760) settle();
    }
    // The hover highlight moves on its own compositor layer. No WebGL texture
    // uploads or chart layout reads on pointermove.
    let bounds: DOMRect | undefined;
    function enter() {
      bounds = host.getBoundingClientRect();
    }
    function illuminate(e: PointerEvent) {
      if (!motion.matches || e.pointerType !== "mouse" || !bounds) return;
      host.style.setProperty("--shine-x", e.clientX - bounds.left + "px");
    }
    const size = new ResizeObserver(schedule);
    size.observe(host);
    const changes = new MutationObserver(schedule);
    changes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    if (hero)
      changes.observe(hero, {
        attributes: true,
        attributeFilter: ["data-waiting"],
      });
    const picture = hero?.querySelector(".pv-art > img");
    picture?.addEventListener("animationend", schedule);
    picture?.addEventListener("animationstart", hideLens);
    function hideLens() {
      canvas.style.opacity = "0";
    }
    picture?.addEventListener("load", schedule);
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointermove", illuminate);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("scroll", scroll, { passive: true });
    transparency.addEventListener("change", schedule);
    motion.addEventListener("change", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      size.disconnect();
      changes.disconnect();
      picture?.removeEventListener("animationend", schedule);
      picture?.removeEventListener("animationstart", hideLens);
      picture?.removeEventListener("load", schedule);
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointermove", illuminate);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("scroll", scroll);
      transparency.removeEventListener("change", schedule);
      motion.removeEventListener("change", schedule);
    };
  }, [scene, mobileDock, ready]);
  return <canvas className="pv-lens" ref={ref} aria-hidden="true" />;
}
