import { useCallback, useState } from "react";
import { COLUMN_WIDTH_MAX, NARROW_COLUMN_WIDTH_FLOOR, clampDateColumnWidth } from "./columnWidth";
import { readLocal, writeLocal } from "./local";
import type { RangeData, ViewDefinitionData } from "./types";

/**
 * Personal column widths (Issue #320): a person whose
 * permissions do not carry view.layout (a Viewer) may still
 * drag the rows table's heading edges — the view columns'
 * (#223) and the dated column's (#315) — and the width then
 * stays on this device only, in localStorage, never on the
 * server. The school-shared widths stay the server's, set by
 * Admin / Editor as before.
 *
 * Reading: wherever a width is read on the staff screen, a
 * personal width for the view (and column) wins over the
 * school-shared one. The App lays the personal widths over the
 * range's view once (withPersonalWidths below), before the
 * range reaches any table, so the rows tables, the two-column
 * table, the year table and the calendar's day table all read
 * the same widths through their usual readers
 * (effectiveColumnWidth / dateColumnWidthOf), clamped as any
 * stored width is.
 *
 * Staff screen only, like the #276 display preferences: the
 * public screen (PublicApp) never reads or writes this key.
 *
 * Stored as one JSON object per device:
 *   { "<viewId>": { "columns": { "<columnId>": 180 }, "date": 120 } }
 * — the column widths per view and column, the dated width per
 * view. A damaged or foreign value falls back to "no personal
 * widths" entry by entry, the way #276's restore does.
 */
export const PERSONAL_COLUMN_WIDTH_KEY = "schedule.columnWidths.v1";

export interface PersonalViewWidths {
  columns: Record<string, number>;
  date?: number;
}
export type PersonalWidths = Record<string, PersonalViewWidths>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isWidth = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A column's width as it may stay on the device: whole pixels
 *  inside the widest bounds any column has. The column's own
 *  floor is applied on every read (effectiveColumnWidth). */
const clampStoredColumnWidth = (width: number) =>
  Math.min(COLUMN_WIDTH_MAX, Math.max(NARROW_COLUMN_WIDTH_FLOOR, Math.round(width)));

/** The personal widths kept on this device, read defensively:
 *  any value that is not a finite number is dropped, a broken
 *  JSON reads as none. */
export function restorePersonalWidths(): PersonalWidths {
  const result: PersonalWidths = {};
  try {
    const saved: unknown = JSON.parse(readLocal(PERSONAL_COLUMN_WIDTH_KEY) ?? "null");
    if (!isObject(saved)) return result;
    for (const [viewId, entry] of Object.entries(saved)) {
      if (!isObject(entry)) continue;
      const columns: Record<string, number> = {};
      if (isObject(entry["columns"])) {
        for (const [columnId, width] of Object.entries(entry["columns"])) {
          if (isWidth(width)) columns[columnId] = clampStoredColumnWidth(width);
        }
      }
      const date = entry["date"];
      const view: PersonalViewWidths = { columns };
      if (isWidth(date)) view.date = clampDateColumnWidth(date);
      if (Object.keys(columns).length > 0 || view.date !== undefined) result[viewId] = view;
    }
  } catch {
    /* Ignore a damaged preference. */
  }
  return result;
}

/** Whether any personal width is kept. */
export function hasPersonalWidths(widths: PersonalWidths): boolean {
  return Object.keys(widths).length > 0;
}

/** The view with the personal widths laid over it: a column with
 *  a personal width carries it as its widthHint, and a personal
 *  dated width stands as layoutParams.dateColumnWidth. The view
 *  object comes back unchanged when there is nothing to lay over,
 *  so its identity holds. */
export function withPersonalView<T extends Pick<ViewDefinitionData, "columns" | "layoutParams">>(
  view: T,
  personal: PersonalViewWidths | undefined,
): T {
  if (!personal) return view;
  const columns = view.columns.map((column) => {
    const width = personal.columns[column.id];
    return width === undefined ? column : { ...column, widthHint: width };
  });
  const changed = columns.some((c, i) => c !== view.columns[i]);
  if (!changed && personal.date === undefined) return view;
  return {
    ...view,
    columns,
    ...(personal.date !== undefined
      ? { layoutParams: { ...(view.layoutParams ?? {}), dateColumnWidth: personal.date } }
      : {}),
  };
}

/** The range with the personal widths for its view laid over the
 *  view (withPersonalView). */
export function withPersonalWidths(range: RangeData, widths: PersonalWidths): RangeData {
  const view = withPersonalView(range.view, widths[range.view.id]);
  return view === range.view ? range : { ...range, view };
}

/** The personal widths of this device, as state: saving and
 *  clearing write through to localStorage at once. */
export function usePersonalColumnWidths() {
  const [widths, setWidths] = useState<PersonalWidths>(restorePersonalWidths);

  const update = useCallback((change: (prev: PersonalWidths) => PersonalWidths) => {
    setWidths((prev) => {
      const next = change(prev);
      if (next !== prev) writeLocal(PERSONAL_COLUMN_WIDTH_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const setEntry = (
    prev: PersonalWidths,
    viewId: string,
    entry: PersonalViewWidths,
  ): PersonalWidths => {
    const next = { ...prev };
    if (Object.keys(entry.columns).length === 0 && entry.date === undefined) delete next[viewId];
    else next[viewId] = entry;
    return next;
  };

  const saveColumn = useCallback(
    (viewId: string, columnId: string, width: number) =>
      update((prev) => {
        const entry = prev[viewId] ?? { columns: {} };
        return setEntry(prev, viewId, {
          ...entry,
          columns: { ...entry.columns, [columnId]: clampStoredColumnWidth(width) },
        });
      }),
    [update],
  );

  const saveDate = useCallback(
    (viewId: string, width: number) =>
      update((prev) => {
        const entry = prev[viewId] ?? { columns: {} };
        return setEntry(prev, viewId, { ...entry, date: clampDateColumnWidth(width) });
      }),
    [update],
  );

  const clearColumn = useCallback(
    (viewId: string, columnId: string) =>
      update((prev) => {
        const entry = prev[viewId];
        if (!entry || !(columnId in entry.columns)) return prev;
        const columns = { ...entry.columns };
        delete columns[columnId];
        return setEntry(prev, viewId, { ...entry, columns });
      }),
    [update],
  );

  const clearDate = useCallback(
    (viewId: string) =>
      update((prev) => {
        const entry = prev[viewId];
        if (!entry || entry.date === undefined) return prev;
        return setEntry(prev, viewId, { columns: entry.columns });
      }),
    [update],
  );

  const clearAll = useCallback(
    () => update((prev) => (hasPersonalWidths(prev) ? {} : prev)),
    [update],
  );

  return { widths, saveColumn, saveDate, clearColumn, clearDate, clearAll };
}
