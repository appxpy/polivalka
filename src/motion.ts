import { MotionReady } from "./entrance";
import { useLayoutEffect, useContext, type RefObject } from "react";
import gsap from "gsap";
const motion = "(prefers-reduced-motion: no-preference)";

export function usePlantMotion(
  hero: RefObject<HTMLElement | null>,
  id: number,
  name: string,
) {
  const ready = useContext(MotionReady);
  const key = id + ":" + name;

  useLayoutEffect(() => {
    const el = hero.current!;
    const photo = el.querySelector<HTMLImageElement>(".pv-art > img");
    if (!photo) return;
    let active = true;
    el.dataset.waiting = "";
    const done = () => {
      if (active) {
        delete el.dataset.waiting;
      }
    };
    photo.decode().then(done, done);
    return () => {
      active = false;
      delete el.dataset.waiting;
    };
  }, [key, hero]);
  useLayoutEffect(() => {
    if (!ready) return;
    const el = hero.current!;
    const media = gsap.matchMedia();
    media.add(
      motion + " and (hover: hover) and (pointer: fine)",
      () => {
        const card = el.querySelector<HTMLElement>(".pv-portrait")!;
        const letter = gsap.quickTo(".pv-art > span", "x", {
          duration: 0.48,
          ease: "power2.out",
        });
        const art = gsap.quickTo(".pv-art", "x", {
          duration: 0.52,
          ease: "power2.out",
        });
        let bounds: DOMRect;
        const enter = () => {
          bounds = card.getBoundingClientRect();
        };
        const move = (e: PointerEvent) => {
          if (!bounds) enter();
          const x = (e.clientX - bounds.left) / bounds.width - 0.5;
          letter(-32 * x);
          art(12 * x);
        };
        const reset = () => {
          letter(0);
          art(0);
        };
        card.addEventListener("pointerenter", enter);
        card.addEventListener("pointermove", move);
        card.addEventListener("pointerleave", reset);
        return () => {
          card.removeEventListener("pointerenter", enter);
          card.removeEventListener("pointermove", move);
          card.removeEventListener("pointerleave", reset);
        };
      },
      el,
    );
    return () => media.revert();
  }, [hero, key, ready]);
}
