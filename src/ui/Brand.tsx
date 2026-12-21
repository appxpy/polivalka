import { MotionReady } from "../entrance";
import gsap from "gsap";
import { useLayoutEffect, useContext, useRef } from "react";

export function Brand() {
  const root = useRef<HTMLSpanElement>(null);
  const ready = useContext(MotionReady);
  useLayoutEffect(() => {
    if (!ready) return;
    const el = root.current!;
    const media = gsap.matchMedia();
    media.add(
      "(prefers-reduced-motion: no-preference)",
      () => {
        const stripes = el.querySelectorAll("path");
        const letters = el.querySelectorAll("b");
        const timeline = gsap
          .timeline({ defaults: { ease: "power3.out" } })
          .from(
            stripes,
            {
              x: -7,
              y: 7,
              scale: 0.3,
              transformOrigin: "50% 50%",
              opacity: 0,
              stagger: 0.09,
              duration: 0.53,
            },
            0,
          )
          .from(
            letters,
            { yPercent: 108, skewX: -12, duration: 0.5, stagger: 0.039 },
            0.14,
          )
          .from(
            letters,
            {
              "--accent-weight": "100%",
              stagger: 0.039,
              duration: 0.43,
              clearProps: "--accent-weight",
            },
            0.32,
          );
        // A single travelling wave, also available by focusing the home button.
        const wave = gsap
          .timeline({ paused: true })
          .to(stripes, {
            x: 1.5,
            y: -1.5,
            duration: 0.2,
            stagger: { each: 0.085, yoyo: true, repeat: 1 },
            ease: "sine.inOut",
          })
          .to(
            letters,
            {
              yPercent: -12,
              "--accent-weight": "100%",
              duration: 0.2,
              stagger: { each: 0.038, yoyo: true, repeat: 1 },
              ease: "sine.inOut",
              clearProps: "--accent-weight",
            },
            "<.12",
          );
        const play = () => {
          if (!timeline.isActive() && !wave.isActive()) wave.restart();
        };
        const button = el.closest("button");
        button?.addEventListener("pointerenter", play);
        button?.addEventListener("focus", play);
        return () => {
          button?.removeEventListener("pointerenter", play);
          button?.removeEventListener("focus", play);
        };
      },
      el,
    );
    return () => media.revert();
  }, [ready]);
  return (
    <span className="pv-sign" ref={root} role="img" aria-label="polivalka">
      <svg viewBox="0 0 24 10" aria-hidden="true" fill="#ff591e">
        <path d="M0 10h5l5-5H5z" />
        <path d="M7 7.5h5l5-5h-5z" />
        <path d="M14 5h5l5-5h-5z" />
      </svg>
      <span aria-hidden="true">
        {"polivalka".split("").map((char, index) => (
          <b key={index}>{char}</b>
        ))}
      </span>
    </span>
  );
}
