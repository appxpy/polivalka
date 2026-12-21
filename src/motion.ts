import { useLayoutEffect, type RefObject } from "react";
import gsap from "gsap";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(SplitText);
const motion = "(prefers-reduced-motion: no-preference)";

function titleIn(timeline: gsap.core.Timeline, element: HTMLElement) {
  const { chars } = SplitText.create(element, {
    type: "chars",
    tag: "span",
    aria: element.hasAttribute("aria-hidden") ? "none" : "auto",
  });
  timeline.from(
    chars,
    {
      opacity: 0.15,
      yPercent: 68,
      rotation: 4,
      stagger: { amount: 0.22 },
      duration: 0.48,
    },
    0.03,
  );
}

export function usePageMotion(
  root: RefObject<HTMLDivElement | null>,
  page: string,
) {
  useLayoutEffect(() => {
    const media = gsap.matchMedia();
    media.add(
      motion,
      () => {
        const el = root.current!;
        const timeline = gsap.timeline({
          defaults: {
            ease: "power3.out",
            clearProps: "transform,opacity,transformOrigin",
          },
        });
        const title = el.querySelector<HTMLElement>(".pv-section-head h1");
        if (title) titleIn(timeline, title);
        const layers = el.querySelectorAll(
          ".pv-grid article, .pv-plan [data-planned], .pv-rule, .pv-channel-list button, .room-dock, .room-hud",
        );
        if (layers.length)
          timeline.from(
            layers,
            { y: 14, opacity: 0.48, stagger: { amount: 0.21 }, duration: 0.44 },
            0.04,
          );
        const icon = el.querySelector("nav [aria-current] svg");
        if (icon)
          timeline.from(
            icon,
            { scale: 0.72, rotation: -13, duration: 0.45, ease: "back.out(2)" },
            0,
          );
      },
      root,
    );
    return () => media.revert();
  }, [page, root]);
}

export function usePlantMotion(
  hero: RefObject<HTMLElement | null>,
  id: number,
  name: string,
) {
  useLayoutEffect(() => {
    const el = hero.current!;
    const media = gsap.matchMedia();
    media.add(
      motion,
      () => {
        const timeline = gsap.timeline({
          defaults: {
            ease: "power3.out",
            clearProps: "transform,opacity,transformOrigin",
          },
        });
        const title = el.querySelector<HTMLElement>(".pv-plant-name")!;
        titleIn(timeline, title);
        timeline
          .from(
            ".pv-art > span",
            { xPercent: -17, opacity: 0.2, duration: 0.68 },
            0,
          )
          .from(
            ".pv-legend > :not(canvas)",
            { y: 10, opacity: 0.3, stagger: 0.055, duration: 0.42 },
            0.1,
          )
          .from(
            ".pv-actions > *",
            { y: 12, opacity: 0.6, stagger: 0.06, duration: 0.44 },
            0.08,
          )
          .from(
            ".pv-bars b",
            { y: 8, opacity: 0.15, duration: 0.3, stagger: 0.035 },
            0.12,
          );
        const portrait = el.querySelector(".pv-art > img");
        if (portrait)
          timeline.from(
            portrait,
            {
              scale: 1.1,
              xPercent: 5,
              transformOrigin: "50% 90%",
              duration: 0.78,
            },
            0,
          );
        timeline.fromTo(
          ".pv-wipe",
          { opacity: 1, xPercent: -98 },
          {
            opacity: 1,
            xPercent: 98,
            ease: "power2.inOut",
            duration: 0.75,
            clearProps: "transform,opacity",
          },
          0,
        );
      },
      el,
    );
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
  }, [hero, id, name]);
}
