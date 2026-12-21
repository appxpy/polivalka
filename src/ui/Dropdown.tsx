import { useLayoutEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

type Props = {
  label: string;
  value: number;
  options: { value: number; label: string }[];
  onChange: (value: number) => void;
};

// The native popover top layer keeps the list inside a modal's focus scope
// without clipping it to the form or the sticky watering controls.
export function Dropdown({ label, value, options, onChange }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = options.findIndex((o) => o.value === value);
  const [cursor, setCursor] = useState(0);

  function position() {
    const menu = list.current!,
      rect = trigger.current!.getBoundingClientRect();
    const view = window.visualViewport;
    const top = (view?.offsetTop ?? 0) + 12;
    const bottom = (view?.height ?? innerHeight) + top - 24;
    const above = rect.top - top - 6,
      below = bottom - rect.bottom - 6;
    const up = below < options.length * 44 + 14 && above > below;
    const width = Math.min(innerWidth - 24, Math.max(rect.width, 172));
    menu.dataset.side = up ? "up" : "down";
    Object.assign(menu.style, {
      width: width + "px",
      left:
        Math.max(12, Math.min(rect.right - width, innerWidth - width - 12)) +
        "px",
      top: up ? "auto" : rect.bottom + 6 + "px",
      bottom: up ? innerHeight - rect.top + 6 + "px" : "auto",
      maxHeight: Math.max(0, up ? above : below) + "px",
    });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const menu = list.current!;
    const close = (e: Event) => {
      if (e.target !== menu) menu.hidePopover();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.visualViewport?.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.visualViewport?.removeEventListener("resize", close);
    };
  }, [open]);
  function highlight(i: number) {
    setCursor(i);
    list.current?.children[i]?.scrollIntoView({ block: "nearest" });
  }
  function choose(i: number) {
    list.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
    if (options[i]) onChange(options[i].value);
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="pv-dropdown"
        role="combobox"
        aria-label={label}
        aria-controls={id}
        aria-expanded={open}
        aria-activedescendant={open ? id + "-" + cursor : undefined}
        disabled={!options.length}
        popoverTarget={id}
        onKeyDown={(e) => {
          const menu = list.current!;
          if (e.key === "Tab" || e.key === "Escape") {
            if (open) menu.hidePopover();
            if (open && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
            }
            return;
          }
          if (open && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            choose(cursor);
            return;
          }
          if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          if (!open) menu.showPopover();
          const base = open ? cursor : selected;
          highlight(
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? options.length - 1
                : Math.min(
                    options.length - 1,
                    Math.max(0, base + (e.key === "ArrowDown" ? 1 : -1)),
                  ),
          );
        }}
      >
        {options[selected]?.label ?? "Выбрать"}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div
        className="pv-options"
        id={id}
        ref={list}
        role="listbox"
        aria-label={label}
        popover="auto"
        onBeforeToggle={(e) => {
          const showing = e.newState === "open";
          setOpen(showing);
          if (showing) {
            position();
            setCursor(Math.max(0, selected));
          }
        }}
        onToggle={(e) => {
          if (e.newState === "open")
            list.current?.children[Math.max(0, selected)]?.scrollIntoView({
              block: "nearest",
            });
        }}
      >
        {options.map((option, i) => (
          <div
            role="option"
            key={option.value}
            id={id + "-" + i}
            aria-selected={i === selected}
            data-active={cursor === i}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse") setCursor(i);
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(i)}
          >
            {option.label}
            {i === selected && <Check aria-hidden="true" size={17} />}
          </div>
        ))}
      </div>
    </>
  );
}
