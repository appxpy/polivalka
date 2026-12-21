import { useContext, useLayoutEffect, useRef } from "react";
import { MotionReady } from "../entrance";
import { createGlass } from "../glass";

export function Glass({
  scene,
  mobileDock = false,
}: {
  scene: string;
  mobileDock?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const ready = useContext(MotionReady);
  const renderer = useRef<ReturnType<typeof createGlass>>(null);
  useLayoutEffect(() => {
    if (!ready) return;
    const canvas = ref.current!;
    function init() {
      renderer.current = createGlass(canvas, mobileDock);
    }
    init();
    const lost = (event: Event) => {
      event.preventDefault();
      renderer.current = null;
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", init);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", init);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [ready, mobileDock]);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    if (!ready) return;
    const host = canvas.parentElement!;
    const hero = document.querySelector(".pv-hero");
    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    const transparency = matchMedia("(prefers-reduced-transparency: reduce)");
    let frame = 0,
      timer = 0;
    const picture = hero?.querySelector(".pv-art > img");
    // Follow the CSS animation only while it moves. GSAP updates the
    // parent transform on pointer movement, observed separately below.
    function paint() {
      frame = 0;
      if (document.hidden || transparency.matches) return;
      if (!renderer.current) return;
      renderer.current.draw(canvas, 0.24, -0.1);
      if (
        !mobileDock &&
        picture?.getAnimations().some((a) => a.playState === "running")
      )
        schedule();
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
    if (!mobileDock && picture?.parentElement) {
      changes.observe(picture.parentElement, {
        attributes: true,
        attributeFilter: ["style"],
      });
      picture.addEventListener("animationstart", schedule);
      picture.addEventListener("animationend", schedule);
      picture.addEventListener("animationcancel", schedule);
    }
    canvas.addEventListener("webglcontextrestored", schedule);
    picture?.addEventListener("load", schedule);
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointermove", illuminate);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("scroll", scroll, { passive: true });
    transparency.addEventListener("change", schedule);
    motion.addEventListener("change", schedule);
    paint();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      size.disconnect();
      changes.disconnect();
      canvas.removeEventListener("webglcontextrestored", schedule);
      picture?.removeEventListener("animationstart", schedule);
      picture?.removeEventListener("animationend", schedule);
      picture?.removeEventListener("animationcancel", schedule);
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
