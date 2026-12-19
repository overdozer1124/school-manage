import type { CellEditorContext } from "./cells";
import type { EventDragContext } from "./drag";
import { PeriodNav, type PeriodNavContext } from "./PeriodNav";
import { RowsTable } from "./RowsTable";
import type { BootstrapData, RangeData } from "./types";

/**
 * The two-column table (Issue #46; DESIGN schedule 4.8.1's
 * extension layouts, §7's student table): one month of the rows
 * table stood in two halves side by side — the first half of
 * the month in the left column, the rest in the right — so the
 * month takes the height of half a month, the way the paper
 * student tables have always been laid out (and the way the
 * issued document prints it, publications/render.ts). The two
 * halves are the one RowsTable drawn twice over two slices of
 * the same range: same columns, same cells, same input — each
 * half keeps its own cell activation, as two tables on one
 * screen do. Without an editor (the public screen) both halves
 * are read-only, as in every layout.
 *
 * The period move (Issue #242) stands once, in a bar above
 * both halves: the halves' own heads keep the plain 「日」, so
 * the move is not drawn twice for one month.
 */
export function TwoColumnTable({
  bootstrap,
  range,
  editor,
  drag,
  periodNav,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  editor?: CellEditorContext;
  /** Drag & drop moving (Issue #50), shared by both halves. */
  drag?: EventDragContext;
  /** The period move (Issue #242), drawn once above the
   *  halves; the public screen passes none. */
  periodNav?: PeriodNavContext;
}) {
  const half = Math.ceil(range.days.length / 2);
  const editorProps = editor ? { editor } : {};
  const dragProps = drag ? { drag } : {};
  return (
    <>
      {periodNav && <PeriodNav nav={periodNav} bar />}
      <div className="two-column">
        <RowsTable
          drawSpans={false}
          bootstrap={bootstrap}
          range={{ ...range, days: range.days.slice(0, half) }}
          {...editorProps}
          {...dragProps}
        />
        <RowsTable
          drawSpans={false}
          bootstrap={bootstrap}
          range={{ ...range, days: range.days.slice(half) }}
          {...editorProps}
          {...dragProps}
        />
      </div>
    </>
  );
}
