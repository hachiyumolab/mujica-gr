import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CalendarIcon, ChevronRightIcon } from "../icons";
import { todayKey } from "./homeData";
import { placePanel } from "./ChoiceSelect";
import "./ReflectionFilters.css";

const WEEK_LABELS = ["日", "月", "火", "水", "木", "金", "土"];
const LONG_DATE = new Intl.DateTimeFormat("ja-JP", { dateStyle: "full" });

function parseDay(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function moveMonth(date: Date, amount: number) {
  const year = date.getFullYear();
  const month = date.getMonth() + amount;
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(date.getDate(), last));
}

// Ledge:Book の DatePicker の年月移動、曜日と前後月の日を含む７列の格子を使用。
function calendarWeeks(cursor: Date) {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const leading = new Date(year, month, 1).getDay();
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => new Date(year, month, 1 - leading + week * 7 + day)),
  );
}

export function ReflectionDateFilter({ value, onChange, historyDays }: {
  value: string; onChange: (value: string) => void; historyDays: ReadonlySet<string>;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const yearToggle = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(false);
  const [open, setOpen] = useState(false);
  const [yearsOpen, setYearsOpen] = useState(false);
  const [cursor, setCursor] = useState(() => parseDay(value || todayKey()));
  const today = todayKey();
  const cursorKey = todayKey(cursor);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const yearNow = new Date().getFullYear();
  const earliestYear = Math.min(yearNow - 5, year, ...Array.from(historyDays, (day) => Number(day.slice(0, 4))));
  const latestYear = Math.max(yearNow, year);
  const years = Array.from({ length: latestYear - earliestYear + 1 }, (_, index) => earliestYear + index);

  useLayoutEffect(() => {
    if (!open || !dialog.current) return;
    const panel = dialog.current;
    panel.showModal();
    const reposition = () => {
      if (!trigger.current) return;
      const size = panel.querySelector(".reflection-calendar-body")?.scrollHeight ?? 360;
      const pos = placePanel(trigger.current, 304, size + 2);
      panel.style.left = pos.left + "px";
      panel.style.width = pos.width + "px";
      panel.style.top = pos.top === undefined ? "auto" : pos.top + "px";
      panel.style.bottom = pos.bottom === undefined ? "auto" : pos.bottom + "px";
      panel.style.maxHeight = pos.maxHeight + "px";
    };
    reposition();
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("resize", reposition);
      panel.close();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !focusDay.current) return;
    focusDay.current = false;
    dialog.current?.querySelector<HTMLButtonElement>('[data-day="' + cursorKey + '"]')?.focus();
  }, [cursorKey, open, yearsOpen]);

  useEffect(() => {
    if (yearsOpen) dialog.current?.querySelector<HTMLButtonElement>('[data-year="' + year + '"]')?.focus();
  }, [yearsOpen, year]);

  function close() {
    dialog.current?.close();
    setOpen(false);
    trigger.current?.focus();
  }

  function choose(day: string) {
    onChange(day);
    close();
  }

  function onCalendarKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (yearsOpen) {
        setYearsOpen(false);
        yearToggle.current?.focus();
      } else close();
      return;
    }
    if (!(event.target instanceof HTMLElement) || !event.target.dataset.day) return;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -cursor.getDay(), End: 6 - cursor.getDay() }[event.key];
    let next: Date;
    if (delta !== undefined) next = new Date(year, month, cursor.getDate() + delta);
    else if (event.key === "PageUp" || event.key === "PageDown") {
      next = moveMonth(cursor, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1));
    } else return;
    event.preventDefault();
    event.stopPropagation();
    focusDay.current = true;
    setCursor(next);
  }

  return (
    <div className="reflection-field">
      <span id={id + "-label"}>日付</span>
      <button ref={trigger} type="button" className="reflection-filter-trigger reflection-date-trigger"
        aria-labelledby={id + "-label " + id + "-value"} aria-haspopup="dialog" aria-controls={open ? id + "-calendar" : undefined}
        aria-expanded={open} onClick={() => {
          setCursor(parseDay(value || today));
          setYearsOpen(false);
          focusDay.current = true;
          setOpen(true);
        }}
      >
        <CalendarIcon /><span id={id + "-value"}>{value ? LONG_DATE.format(parseDay(value)) : "すべての日付"}</span>
        <ChevronRightIcon className="reflection-filter-chevron" />
      </button>
      {open && createPortal(
        <dialog ref={dialog} className="reflection-calendar" id={id + "-calendar"} aria-label="履歴の日付を選ぶ"
          aria-modal="true" onKeyDown={onCalendarKey}
          onCancel={(event) => { event.preventDefault(); close(); }}
          onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        >
          <div className="reflection-calendar-body">
            <header className="reflection-calendar-head">
              <button type="button" className="reflection-calendar-nav previous" aria-label="前の月"
                onClick={() => setCursor(moveMonth(cursor, -1))}><ChevronRightIcon /></button>
              <div className="reflection-calendar-year">
                <button type="button" className="reflection-calendar-title" ref={yearToggle} aria-expanded={yearsOpen}
                  onClick={() => setYearsOpen(!yearsOpen)}>
                  <span aria-live="polite">{year}年{month + 1}月</span><ChevronRightIcon className="reflection-filter-chevron" />
                </button>
                {yearsOpen && (
                  <div className="reflection-calendar-year-list" aria-label="年を選ぶ">
                    {years.map((entry) => (
                      <button key={entry} type="button" data-year={entry} aria-pressed={entry === year}
                        onClick={() => {
                          setCursor(moveMonth(cursor, (entry - year) * 12));
                          setYearsOpen(false);
                          yearToggle.current?.focus();
                        }}>{entry}</button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className="reflection-calendar-nav" aria-label="次の月"
                onClick={() => setCursor(moveMonth(cursor, 1))}><ChevronRightIcon /></button>
            </header>
            <table className="reflection-calendar-grid" role="grid" aria-label={year + "年" + (month + 1) + "月のカレンダー"}>
              <thead><tr>{WEEK_LABELS.map((weekday) => <th key={weekday} scope="col">{weekday}</th>)}</tr></thead>
              <tbody>
                {calendarWeeks(cursor).map((week) => (
                  <tr key={todayKey(week[0])}>
                    {week.map((day) => {
                      const key = todayKey(day);
                      const hasHistory = historyDays.has(key);
                      return (
                        <td key={key} aria-selected={key === value}>
                          <button type="button" className="reflection-calendar-day" data-day={key}
                            data-outside={day.getMonth() !== month} data-history={hasHistory}
                            aria-current={key === today ? "date" : undefined} tabIndex={key === cursorKey ? 0 : -1}
                            aria-label={LONG_DATE.format(day) + (hasHistory ? "、再生履歴あり" : "")}
                            onClick={() => choose(key)}>{day.getDate()}</button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <footer className="reflection-calendar-footer">
              <button type="button" className="btn" onClick={() => choose("")}>すべての日付</button>
              <button type="button" className="btn" onClick={() => choose(today)}>今日</button>
            </footer>
          </div>
        </dialog>, document.body,
      )}
    </div>
  );
}
