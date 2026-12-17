import { useEffect, useRef, useState, type RefObject } from "react";
import { schoolYearMonths } from "./lib";

/**
 * The period move in the tables' own heads (Issue #242), with
 * the school-year move folded in (Issue #252): the head's left
 * end carries 「◀ 2026年度 12月 ▶」 — the school-year word and
 * the period word as two buttons between the step buttons.
 * The year word opens the list of school years (from the
 * oldest year with records through the year after the current
 * one, Issue #252 論点3); the period word opens the anchor's
 * school year's twelve months, April to March, or — on the
 * year-shaped tables, whose word is the year itself — the
 * same year list. One press of ◀▶ steps by the view's own
 * period (lib's stepAnchor, through the App's context).
 * Picking a year keeps the month (論点4), and the sidebar's
 * period and the bars above the headless tables carry the
 * same move, the sidebar's with a ［今日］ button beside it.
 *
 * A list is a fixed panel under its button, in the rail
 * fly-outs' manner (Issue #227): it closes on an outside
 * press, on Escape (focus returning to its button), and when
 * the screen scrolls under it. The buttons name what they do
 * — 前の月 / 次の月, 前の週, 前の年度, 表示する月を選ぶ,
 * 表示する年度を選ぶ — so a screen reader hears the move
 * plainly (#242 終わりの条件）.
 */
export interface PeriodNavContext {
  /** The period word between the step buttons: "12月",
   *  "12/14〜12/20", "2026年度" on the year-shaped tables. */
  label: string;
  /** The school-year word standing before the period word
   *  ("2026年度"); null on the year-shaped tables, whose
   *  period word is the year itself. */
  yearWord: string | null;
  /** What one step moves, for the step buttons' names:
   *  "月" | "週" | "年度". */
  stepUnit: string;
  /** The list the period word opens: the school year's
   *  months, or school years on the year-shaped tables. */
  picker: "months" | "years";
  /** The school year the anchor stands in: the month list's
   *  year and the year list's current mark. */
  schoolYear: number;
  /** The anchor's own "YYYY-MM", marked in the month list;
   *  null when the table is year-shaped. */
  currentMonth: string | null;
  /** The school years the year list offers, oldest first
   *  (Issue #252 論点3, lib's schoolYearListRange). */
  years: { from: number; to: number };
  onStep(dir: 1 | -1): void;
  onPickMonth(year: number, month: number): void;
  onPickYear(schoolYear: number): void;
  onToday(): void;
}

interface PickerState {
  open: boolean;
  pos: { top: number; left: number } | null;
  toggle(): void;
  close(): void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
}

/** One period list's open state and its panel's place: under
 *  the button that opened it, measured as the list opens. */
function usePicker(): PickerState {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 4, left: rect.left });
    setOpen(true);
  };
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  return { open, pos, toggle, close, buttonRef, panelRef };
}

/** The month list: the anchor's school year's twelve months.
 *  Another year's month is reached by switching the year
 *  first (the year word's list), so the list needs no year
 *  stepping of its own (Issue #252 論点1). */
function MonthsPanel({
  nav,
  pos,
  panelRef,
  onClose,
}: {
  nav: PeriodNavContext;
  pos: { top: number; left: number };
  panelRef: RefObject<HTMLDivElement | null>;
  onClose(): void;
}) {
  return (
    <div
      ref={panelRef}
      className="period-picker"
      role="group"
      aria-label="表示する月を選ぶ"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="period-picker-head">
        <span className="period-picker-year">{nav.schoolYear}年度</span>
      </div>
      <div className="period-picker-grid">
        {schoolYearMonths(nav.schoolYear).map(({ year, month }) => {
          const key = `${year}-${String(month).padStart(2, "0")}`;
          const current = nav.currentMonth === key;
          return (
            <button
              key={key}
              type="button"
              className={`period-pick${current ? " current" : ""}`}
              aria-current={current || undefined}
              onClick={() => {
                nav.onPickMonth(year, month);
                onClose();
              }}
            >
              {month}月
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The year list: every school year from the oldest with
 *  records through the year after the current one. */
function YearsPanel({
  nav,
  pos,
  panelRef,
  onClose,
}: {
  nav: PeriodNavContext;
  pos: { top: number; left: number };
  panelRef: RefObject<HTMLDivElement | null>;
  onClose(): void;
}) {
  const years: number[] = [];
  for (let y = nav.years.from; y <= nav.years.to; y++) years.push(y);
  return (
    <div
      ref={panelRef}
      className="period-picker"
      role="group"
      aria-label="表示する年度を選ぶ"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="period-picker-grid period-picker-years">
        {years.map((year) => {
          const current = year === nav.schoolYear;
          return (
            <button
              key={year}
              type="button"
              className={`period-pick${current ? " current" : ""}`}
              aria-current={current || undefined}
              onClick={() => {
                nav.onPickYear(year);
                onClose();
              }}
            >
              {year}年度
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 「◀ 年度 期間 ▶」 with its lists. `bar` is the strip above
 * a table with no head cell of its own; `side` is the
 * sidebar's period and the rail's period fly-out, which also
 * carry the ［今日］ button (Issue #252 論点4).
 */
export function PeriodNav({
  nav,
  bar = false,
  side = false,
}: {
  nav: PeriodNavContext;
  bar?: boolean;
  side?: boolean;
}) {
  const monthPicker = usePicker();
  const yearPicker = usePicker();
  const toggleMonths = () => {
    yearPicker.close();
    monthPicker.toggle();
  };
  const toggleYears = () => {
    monthPicker.close();
    yearPicker.toggle();
  };
  // In the sidebar the move's buttons wear the common button
  // classes (Issue #169), like every other sidebar button;
  // the words wear them quietly, back to a word's own look in
  // the stylesheet.
  const stepClass = side ? "btn period-step" : "period-step";
  const wordClass = side ? "btn btn-quiet period-word" : "period-word";
  const yearWordClass = side ? "btn btn-quiet period-year-word" : "period-year-word";
  return (
    <div
      className={`period-head-nav${bar ? " period-head-bar" : ""}${side ? " period-side-nav" : ""}`}
    >
      {nav.yearWord && (
        <button
          type="button"
          className={yearWordClass}
          ref={yearPicker.buttonRef}
          aria-haspopup="true"
          aria-expanded={yearPicker.open}
          aria-label="表示する年度を選ぶ"
          onClick={toggleYears}
        >
          {nav.yearWord}
        </button>
      )}
      {/* The step line never breaks: the head's column sizes
          to the wider of the year word and this line. */}
      <span className="period-nav-line">
        <button
          type="button"
          className={stepClass}
          aria-label={`前の${nav.stepUnit}`}
          onClick={() => nav.onStep(-1)}
        >
          ◀
        </button>
        <button
          type="button"
          className={wordClass}
          ref={nav.picker === "years" ? yearPicker.buttonRef : monthPicker.buttonRef}
          aria-haspopup="true"
          aria-expanded={nav.picker === "years" ? yearPicker.open : monthPicker.open}
          aria-label={nav.picker === "years" ? "表示する年度を選ぶ" : "表示する月を選ぶ"}
          onClick={nav.picker === "years" ? toggleYears : toggleMonths}
        >
          {nav.label}
        </button>
        <button
          type="button"
          className={stepClass}
          aria-label={`次の${nav.stepUnit}`}
          onClick={() => nav.onStep(1)}
        >
          ▶
        </button>
      </span>
      {side && (
        <button
          type="button"
          className="btn period-today"
          onClick={() => {
            monthPicker.close();
            yearPicker.close();
            nav.onToday();
          }}
        >
          今日
        </button>
      )}
      {monthPicker.open && monthPicker.pos && (
        <MonthsPanel
          nav={nav}
          pos={monthPicker.pos}
          panelRef={monthPicker.panelRef}
          onClose={monthPicker.close}
        />
      )}
      {yearPicker.open && yearPicker.pos && (
        <YearsPanel
          nav={nav}
          pos={yearPicker.pos}
          panelRef={yearPicker.panelRef}
          onClose={yearPicker.close}
        />
      )}
    </div>
  );
}
