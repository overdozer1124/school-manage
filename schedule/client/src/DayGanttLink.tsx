import {
  createContext,
  useContext,
  useMemo,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { hasActiveLeaveGuard, runActiveLeaveGuard } from "./cells";
import { ganttSearch, tableSearch, type TablePlace } from "./gantt";

const TablePlaceContext = createContext<TablePlace | null>(null);

/**
 * Makes the dates of the tables inside it the way in to the
 * one-day gantt (Issue #404), which comes back to this very table
 * and period. Without a view — a table that is not a staff one,
 * and the public screen, which mounts no provider — the dates
 * stay plain text.
 */
export function DayGanttLinks({
  viewId,
  anchor,
  children,
}: {
  viewId: string | null;
  anchor: string;
  children: ReactNode;
}) {
  const place = useMemo(() => (viewId === null ? null : { viewId, anchor }), [viewId, anchor]);
  return <TablePlaceContext.Provider value={place}>{children}</TablePlaceContext.Provider>;
}

/** A day's date (its number and weekday) in a table: a link to the
 *  day's gantt where the tables are given one. */
export function DayGanttLink({ date, children }: { date: string; children: ReactNode }) {
  const place = useContext(TablePlaceContext);
  if (!place) return <>{children}</>;
  const here = tableSearch(window.location.search, place);
  const href = ganttSearch(here, date);
  const onClick = (e: ReactMouseEvent) => {
    // The calendar's cell under the date opens the day's detail.
    e.stopPropagation();
    // Another tab or window leaves this one as it stands.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    // The browser's own Back comes to the same table, too.
    const leave = () => window.history.replaceState(window.history.state, "", here);
    if (!hasActiveLeaveGuard()) {
      leave();
      return;
    }
    // A time being typed is saved first (Issue #194); one that
    // cannot be keeps the reader here, with its notice.
    e.preventDefault();
    void (async () => {
      if (!(await runActiveLeaveGuard())) return;
      leave();
      window.location.assign(href);
    })();
  };
  return (
    <a
      className="day-gantt-link"
      href={href}
      title={`${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日の動静を開く`}
      draggable={false}
      onClick={onClick}
    >
      {children}
    </a>
  );
}
