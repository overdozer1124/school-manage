import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ganttSearch, tableDayAt } from "./gantt";
import { schoolYearMonths } from "./lib";

/**
 * Table heads show the period as text. The sidebar and its rail
 * fly-out keep the step buttons, pickers and today action (#291).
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

export function ViewTabs({
  views,
  currentViewId,
  onSelect,
  children,
}: {
  views: readonly { id: string; name: string }[];
  currentViewId: string;
  onSelect(viewId: string): void;
  /** Tabs that stand after the school's own views. */
  children?: ReactNode;
}) {
  return (
    <div className="view-tabs" role="group" aria-label="表の切り替え">
      {views.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-current={v.id === currentViewId || undefined}
          onClick={() => onSelect(v.id)}
        >
          {v.name}
        </button>
      ))}
      {children}
    </div>
  );
}

/**
 * The tab to the one-day gantt (Issue #401): a link, in the same
 * window as the other tabs switch in. It opens on the day the
 * reader last pressed, or began input on, in the table (content);
 * on today without one. Showing a month or a week picks no day,
 * and neither does Tab walking the focus through the cells. The
 * caller keys it by the table and period shown, so another table
 * or period starts from today again. The day is kept here, not in
 * the App: a press in a table must not redraw the whole table.
 */
export function DayGanttTab({ content }: { content: RefObject<HTMLElement | null> }) {
  const [day, setDay] = useState<string | null>(null);
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const onPress = (e: Event) => {
      const pressed = tableDayAt(e.target);
      if (pressed) setDay(pressed);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // "Process" is an IME's keystroke; one letter is typed text.
      if (e.key === "Enter" || e.key === "Process" || e.key.length === 1) onPress(e);
    };
    // Captured: the entries' own handlers stop the bubbling.
    el.addEventListener("click", onPress, true);
    el.addEventListener("keydown", onKey, true);
    return () => {
      el.removeEventListener("click", onPress, true);
      el.removeEventListener("keydown", onKey, true);
    };
  }, [content]);
  const dayWord = day ? `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日` : "今日";
  return (
    <a href={ganttSearch(window.location.search, day)} title={`${dayWord}の動静を開く`}>
      一日の動静
    </a>
  );
}

export function MonthTabs({ nav }: { nav: PeriodNavContext }) {
  return (
    <div className="month-tabs" role="group" aria-label={`${nav.schoolYear}年度の月`}>
      {schoolYearMonths(nav.schoolYear).map(({ year, month }) => (
        <button
          key={month}
          type="button"
          aria-current={
            nav.currentMonth === `${year}-${String(month).padStart(2, "0")}` || undefined
          }
          onClick={() => nav.onPickMonth(year, month)}
        >
          {month}月
        </button>
      ))}
    </div>
  );
}

export function PeriodNav({
  nav,
  bar = false,
  side = false,
}: {
  nav: PeriodNavContext;
  bar?: boolean;
  side?: boolean;
}) {
  if (side) return <SidebarPeriod nav={nav} />;
  const yearSplit = !bar && nav.picker === "months" ? /^(\d+)年(.+)$/.exec(nav.label) : null;
  const wordContent = yearSplit ? (
    <span className="period-word-stack">
      <span className="period-word-year">{yearSplit[1]}年</span>
      <span>{yearSplit[2]}</span>
    </span>
  ) : (
    nav.label
  );
  return (
    <div className={`period-head-nav${bar ? " period-head-bar" : ""}`}>
      {nav.yearWord && <span className="period-year-word">{nav.yearWord}</span>}
      <span className="period-nav-line">
        <span className="period-word">{wordContent}</span>
      </span>
    </div>
  );
}

function SidebarPeriod({ nav }: { nav: PeriodNavContext }) {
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
  return (
    <div className="period-head-nav period-side-nav">
      {nav.yearWord && (
        <button
          type="button"
          className="btn btn-quiet period-year-word"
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
          className="btn period-step"
          aria-label={`前の${nav.stepUnit}`}
          onClick={() => nav.onStep(-1)}
        >
          ◀
        </button>
        <button
          type="button"
          className="btn btn-quiet period-word"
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
          {nav.label}
        </button>
        <button
          type="button"
          className="btn period-step"
          aria-label={`次の${nav.stepUnit}`}
          onClick={() => nav.onStep(1)}
        >
          ▶
        </button>
      </span>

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
