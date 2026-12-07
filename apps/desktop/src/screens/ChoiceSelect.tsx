// 振り返りと設定で使う単一選択のプルダウン。選択肢もアプリ内で描き、テーマを適用する。
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronRightIcon } from "../icons";
import "./ChoiceSelect.css";
import { OverlayScrollbar } from "../OverlayScrollbar";

export function placePanel(anchor: HTMLElement, desiredWidth: number, desiredHeight: number) {
  const edge = 8;
  const gap = 6;
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(desiredWidth, window.innerWidth - 2 * edge);
  const below = window.innerHeight - rect.bottom - gap - edge;
  const above = rect.top - gap - edge;
  const opensAbove = below < desiredHeight && above > below;
  return {
    width,
    left: Math.max(edge, Math.min(rect.left, window.innerWidth - edge - width)),
    top: opensAbove ? undefined : rect.bottom + gap,
    bottom: opensAbove ? window.innerHeight - rect.top + gap : undefined,
    maxHeight: Math.max(0, opensAbove ? above : below),
  };
}

type Option<T extends string> = { id: T; label: string };

// Candle Witch の Picker から、単一選択・ハイライト・ポータル配置を移植。
export function ChoiceSelect<T extends string>({
  label, options, value, onChange, className = "choice-field", labelClassName,
}: {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  labelClassName?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<ReturnType<typeof placePanel>>();
  const selected = Math.max(0, options.findIndex((option) => option.id === value));

  useLayoutEffect(() => {
    if (!open) return;
    trigger.current?.focus();
    const reposition = () => {
      const anchor = trigger.current;
      if (anchor) setPosition(placePanel(anchor, Math.max(152, anchor.offsetWidth), 118));
    };
    reposition();
    window.addEventListener("resize", reposition);
    const onScroll = (event: Event) => {
      if (event.target !== list.current) reposition();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !list.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [open]);

  const positioned = open && !!position;
  useEffect(() => {
    if (positioned) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, positioned]);

  function show() {
    setActive(selected);
    setOpen(true);
  }

  function choose(option: Option<T>) {
    onChange(option.id);
    setOpen(false);
    trigger.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "Escape"].includes(event.key)) return;
    if (!open && !["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!open) {
      show();
      return;
    }
    if (event.key === "ArrowDown") setActive((index) => Math.min(index + 1, options.length - 1));
    if (event.key === "ArrowUp") setActive((index) => Math.max(0, index - 1));
    if (event.key === "Home") setActive(0);
    if (event.key === "End") setActive(options.length - 1);
    if (event.key === "Escape") setOpen(false);
    if (event.key === "Enter" || event.key === " ") choose(options[active]);
  }

  return (
    <div className={className}>
      <span id={id + "-label"} className={labelClassName}>{label}</span>
      <button
        type="button" ref={trigger} role="combobox" className="choice-trigger"
        aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? id + "-list" : undefined}
        aria-labelledby={id + "-label " + id + "-value"}
        aria-activedescendant={open ? id + "-option-" + active : undefined}
        onClick={() => open ? setOpen(false) : show()} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
      >
        <span id={id + "-value"}>{options[selected].label}</span>
        <ChevronRightIcon className="choice-chevron" />
      </button>
      {open && position && createPortal(
        <div className="choice-options" ref={list} style={position} role="listbox" id={id + "-list"} aria-labelledby={id + "-label"}>
          {options.map((option, index) => (
            <div key={option.id} id={id + "-option-" + index} role="option"
              aria-selected={value === option.id} data-active={index === active}
              onPointerMove={(event) => { if (event.pointerType === "mouse") setActive(index); }}
              onPointerDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
              <span>{option.label}</span>
              {value === option.id && <CheckIcon />}
            </div>
          ))}
          <OverlayScrollbar />
        </div>, document.body,
      )}
    </div>
  );
}

