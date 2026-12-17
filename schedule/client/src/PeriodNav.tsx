import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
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
 * the screen scrolls under it. Opening one moves the
 * keyboard focus into it, onto its current entry — drawn at
 * the document root, the panel would otherwise stand past
 * the end of the tab order, out of the keyboard's reach.
 * The panel is drawn at the
 * document root (a portal): a fixed panel answers to the
 * nearest transformed ancestor, and the narrow screen's
 * overlay sidebar is transformed open, which once left the
 * sidebar's own list clipped to the sidebar's width, its
 * right-hand months out of reach (Issue #242 review). Only
 * one list stands open at a time, wherever it was opened
 * from. The buttons name what they do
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

/**
 * A period list's place, pulled back inside the screen: past
 * the right edge it slides left to the margin; past the
 * bottom it opens above its button when the whole list fits
 * there, and otherwise sits against the bottom margin (the
 * stylesheet's height cap and inner scroll keep its entries
 * reachable). Inside the screen it stands where it opened.
 */
export function pickerPanelPosition(
  pos: { top: number; left: number },
  panel: { width: number; height: number },
  button: { top: number } | null,
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const margin = 8;
  let { top, left } = pos;
  if (left + panel.width > viewport.width - margin) {
    left = Math.max(margin, viewport.width - margin - panel.width);
  }
  if (top + panel.height > viewport.height - margin) {
    const above = button ? button.top - 4 - panel.height : Number.NEGATIVE_INFINITY;
    top = above >= margin ? above : Math.max(margin, viewport.height - margin - panel.height);
  }
  return { top, left };
}

interface PickerState {
  open: boolean;
  pos: { top: number; left: number } | null;
  /** The panel's element id, for its button's aria-controls. */
  panelId: string;
  toggle(): void;
  close(): void;
  /** Close and give the focus back to the button that opened
   *  the list: the pick buttons themselves unmount with the
   *  panel, so without this the focus falls to the page. */
  closeRestoringFocus(): void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
}

/** One period list's open state and its panel's place: under
 *  the button that opened it, measured as the list opens,
 *  then pulled back inside the screen — a list that ran past
 *  the right or bottom edge would leave months and years no
 *  one could press. When there is no room below, the list
 *  opens above its button; the stylesheet caps its height
 *  and lets it scroll inside itself, so every entry stays
 *  reachable either way. */
/** Opening one period list closes every other (the head's
 *  and the sidebar's are separate components): two lists
 *  standing open together took one Escape for both and left
 *  the focus rule unclear (Issue #242 review). The opening
 *  list announces itself on the document; the open ones
 *  whose id is not announced step aside. */
const PICKER_OPEN_EVENT = "school-manage:period-picker-open";

function usePicker(): PickerState {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = `period-picker-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 4, left: rect.left });
    setOpen(true);
    document.dispatchEvent(new CustomEvent(PICKER_OPEN_EVENT, { detail: panelId }));
  };
  const close = () => setOpen(false);
  const closeRestoringFocus = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  // Opening a list moves the keyboard focus into it, onto
  // the current entry (or the first, when none is current):
  // the panel stands at the document root, at the end of the
  // tab order, so Tab from the button that opened it walks
  // on down the page and never reaches the list (Issue #242
  // review). A pick or an Escape hands the focus back to the
  // button (closeRestoringFocus, the Escape handler below).
  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const entry =
      panel.querySelector<HTMLElement>(".period-pick.current") ??
      panel.querySelector<HTMLElement>(".period-pick");
    entry?.focus();
  }, [open]);

  // Pull the opened panel back inside the screen (see the
  // note above): measured once it stands, and again only if
  // the correction moved it. A layout effect, so the panel
  // never paints once at the uncorrected place (Issue #242
  // review).
  useLayoutEffect(() => {
    if (!open || !pos) return;
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const button = buttonRef.current?.getBoundingClientRect();
    const next = pickerPanelPosition(
      pos,
      { width: rect.width, height: rect.height },
      button ? { top: button.top } : null,
      { width: window.innerWidth, height: window.innerHeight },
    );
    if (next.top !== pos.top || next.left !== pos.left) setPos(next);
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The list is the frontmost layer: Escape closes it
      // alone. Heard in the capture phase and stopped here,
      // so a layer behind it — the rail's fly-out this list
      // may stand in — does not take the same press as its
      // own close and take the button the focus returns to
      // away with it.
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    // The measured place belongs to the window's size as it
    // stood when the list opened; a resize leaves it stale,
    // so the list closes instead (Issue #242 review).
    const onResize = () => setOpen(false);
    const onOtherOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== panelId) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    document.addEventListener(PICKER_OPEN_EVENT, onOtherOpen);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener(PICKER_OPEN_EVENT, onOtherOpen);
    };
  }, [open, panelId]);

  return { open, pos, panelId, toggle, close, closeRestoringFocus, buttonRef, panelRef };
}

/** The month list: the anchor's school year's twelve months.
 *  Another year's month is reached by switching the year
 *  first (the year word's list), so the list needs no year
 *  stepping of its own (Issue #252 論点1). */
function MonthsPanel({
  nav,
  pos,
  panelRef,
  panelId,
  onClose,
}: {
  nav: PeriodNavContext;
  pos: { top: number; left: number };
  panelRef: RefObject<HTMLDivElement | null>;
  panelId: string;
  onClose(): void;
}) {
  return (
    <div
      ref={panelRef}
      id={panelId}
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
                // Close first, pick second: closing gives the
                // focus back to this list's button, and the
                // pick — which may close a fly-out around the
                // whole move — has the last word on where the
                // focus stands.
                onClose();
                nav.onPickMonth(year, month);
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
  panelId,
  onClose,
}: {
  nav: PeriodNavContext;
  pos: { top: number; left: number };
  panelRef: RefObject<HTMLDivElement | null>;
  panelId: string;
  onClose(): void;
}) {
  const years: number[] = [];
  for (let y = nav.years.from; y <= nav.years.to; y++) years.push(y);
  return (
    <div
      ref={panelRef}
      id={panelId}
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
                // Close first, pick second, as in the month
                // list: the pick has the last word on focus.
                onClose();
                nav.onPickYear(year);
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
  // In the dated head cell the word stands between the two
  // step buttons inside the pinned date column, and an
  // out-of-year word (「2027年12月」) cannot stand on one
  // line there: its year rides on a small line of its own
  // above the month (Issue #252 review). The bar and the
  // sidebar have the room and keep the word whole.
  const yearSplit =
    !bar && !side && nav.picker === "months" ? /^(\d+)年(.+)$/.exec(nav.label) : null;
  const wordContent = yearSplit ? (
    <span className="period-word-stack">
      <span className="period-word-year">{yearSplit[1]}年</span>
      <span>{yearSplit[2]}</span>
    </span>
  ) : (
    nav.label
  );
  return (
    <div
      className={`period-head-nav${bar ? " period-head-bar" : ""}${side ? " period-side-nav" : ""}`}
    >
      {nav.yearWord && (
        <button
          type="button"
          className={yearWordClass}
          ref={yearPicker.buttonRef}
          aria-controls={yearPicker.panelId}
          aria-expanded={yearPicker.open}
          aria-label={`${nav.yearWord}、表示する年度を選ぶ`}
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
          aria-controls={nav.picker === "years" ? yearPicker.panelId : monthPicker.panelId}
          aria-expanded={nav.picker === "years" ? yearPicker.open : monthPicker.open}
          aria-label={
            nav.picker === "years"
              ? `${nav.label}、表示する年度を選ぶ`
              : `${nav.label}、表示する月を選ぶ`
          }
          onClick={nav.picker === "years" ? toggleYears : toggleMonths}
        >
          {wordContent}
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
      {/* The lists stand at the document root, not inside
          whatever holds the buttons: a transformed ancestor
          (the narrow screen's open overlay sidebar) would
          become a fixed panel's frame and clip it to that
          ancestor's box (Issue #242 review). */}
      {monthPicker.open &&
        monthPicker.pos &&
        createPortal(
          <MonthsPanel
            nav={nav}
            pos={monthPicker.pos}
            panelRef={monthPicker.panelRef}
            panelId={monthPicker.panelId}
            onClose={monthPicker.closeRestoringFocus}
          />,
          document.body,
        )}
      {yearPicker.open &&
        yearPicker.pos &&
        createPortal(
          <YearsPanel
            nav={nav}
            pos={yearPicker.pos}
            panelRef={yearPicker.panelRef}
            panelId={yearPicker.panelId}
            onClose={yearPicker.closeRestoringFocus}
          />,
          document.body,
        )}
    </div>
  );
}
