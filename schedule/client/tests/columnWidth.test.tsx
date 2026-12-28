import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import {
  columnPadsNarrow,
  columnStandsVertical,
  clampColumnWidth,
  columnsUseFixedLayout,
  effectiveColumnWidth,
  fixedColumnWidths,
  fixedTableMinWidth,
  headingStandsVertical,
  minColumnWidth,
} from "../src/columnWidth";
import { createDevApi } from "../src/devAdapter";
import { RowsTable } from "../src/RowsTable";
import { YearTable } from "../src/YearTable";
import type {
  BootstrapData,
  RangeData,
  RangeDayData,
  ViewColumnData,
  ViewDefinitionData,
} from "../src/types";

// A drag on the staff screen keeps a personal width in
// localStorage (Issue #332); no test may inherit another's.
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/**
 * Column widths (Issue #223): the width a view's column
 * carries is set from the screens — a mouse drag on the rows
 * table's heading edge, or a number on the settings screen —
 * and the tables then hold it as the column's width. A view
 * with no width anywhere keeps the automatic layout it has
 * always had; once one column has a width, the layout is
 * fixed, the dated column keeps its width, and the unsized
 * columns share what is left. A width stays inside its
 * column's bounds, and a touch press never starts the drag.
 */

function column(
  id: string,
  sourceKind: ViewColumnData["sourceKind"],
  sort: number,
  extra: Partial<ViewColumnData> = {},
): ViewColumnData {
  return {
    id,
    viewDefinitionId: "view-month-staff",
    sourceKind,
    itemDefinitionId: null,
    dutyDefinitionId: null,
    targetGroupId: null,
    groupSameValues: true,
    lineBreakParts: false,
    widthHint: null,
    sort,
    ...extra,
  };
}

function viewWith(columns: ViewColumnData[]): ViewDefinitionData {
  return {
    id: "view-month-staff",
    name: "職員用月表",
    layout: "month_rows",
    layoutParams: null,
    audience: "staff",
    periodScope: "month",
    printSettings: null,
    isArchived: false,
    columns,
  };
}

const bootstrap: BootstrapData = {
  school: { id: "school-1", name: "テスト学校" },
  user: { name: "山田先生" },
  schools: [{ schoolId: "school-1", name: "テスト学校", slug: "school-1" }],
  userId: "user-1",
  teacherId: "staff-1",
  role: "Editor",
  permissions: ["view.read", "view.layout"],
  views: [],
  itemDefinitions: [
    {
      id: "item-lunch",
      key: "lunch",
      name: "給食",
      valueType: "symbol",
      targetGroupId: null,
      targetPlatformAxis: null,
      granularity: "day",
      defaultVisibility: "staff_only",
      sort: 1,
      options: [],
    },
  ],
  targetGroups: [],
  kindTemplates: [],
  dutyDefinitions: [],
  locations: [],
  absenceSubdivisions: [],
  leaveSlots: [],
  inputOpener: "popover",
  masters: { staff: [], grades: [], dayPatterns: [] },
};

const day: RangeDayData = {
  date: "2026-11-16",
  day: {
    date: "2026-11-16",
    dayType: "class_day",
    dayTypeLabel: null,
    dayScheduleId: null,
    weekdaySwap: null,
    note: null,
    source: "default",
  },
  holidays: [],
  events: [],
  absences: [],
  entryOrder: [],
  dailyValues: [],
  dutyAssignments: [],
};

function rangeOf(view: ViewDefinitionData): RangeData {
  return {
    view,
    from: "2026-11-16",
    to: "2026-11-16",
    days: [day],
    undecided: [],
    eventValues: [],
    conflicts: [],
    monthNotes: [],
  };
}

const items = bootstrap.itemDefinitions;

describe("the width bounds (Issue #223)", () => {
  const events = column("col-events", "event_category", 1);
  const lunch = column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" });

  it("floors an event column at the time column plus the title's floor while times show", () => {
    expect(minColumnWidth(events, true, items)).toBe(150);
    expect(minColumnWidth(events, false, items)).toBe(80);
    // The lunch item is a symbol item (○ ×): its floor is the
    // narrow one of Issue #241, not the shared 80.
    expect(minColumnWidth(lunch, true, items)).toBe(24);
  });

  it("clamps a width into its bounds and rounds it", () => {
    expect(clampColumnWidth(events, 40, true, items)).toBe(150);
    expect(clampColumnWidth(events, 260.4, true, items)).toBe(260);
    expect(clampColumnWidth(lunch, 5000, true, items)).toBe(1200);
    expect(clampColumnWidth(lunch, 90, true, items)).toBe(90);
  });

  it("reads the fixed layout off any column standing at a width", () => {
    expect(columnsUseFixedLayout([events, lunch])).toBe(false);
    expect(columnsUseFixedLayout([events, { ...lunch, widthHint: 120 }])).toBe(true);
    expect(columnsUseFixedLayout([events], { "col-events": 200 })).toBe(true);
  });

  it("adds a fixed table's minimum up from the dated column, the sized widths and the unsized floors", () => {
    const widthOf = (c: ViewColumnData) => c.widthHint;
    // The dated column stands at its default of 100 (Issue
    // #315: ODN's decided default for a view that never set
    // one; 128 before). Unsized, the event column is held at
    // its floor of 150 and the lunch column at its narrow 24
    // (Issue #241).
    expect(fixedTableMinWidth([events, lunch], widthOf, true, items)).toBe(100 + 150 + 24);
    // Sized, the event column counts at its own 200 instead.
    expect(fixedTableMinWidth([{ ...events, widthHint: 200 }, lunch], widthOf, true, items)).toBe(
      100 + 200 + 24,
    );
    // Without the times the event column's own floor is 80.
    expect(fixedTableMinWidth([events, lunch], widthOf, false, items)).toBe(100 + 80 + 24);
    // A dated column the view set wider counts at its width.
    expect(fixedTableMinWidth([events, lunch], widthOf, true, items, 140)).toBe(140 + 150 + 24);
  });

  it("adds the span drawing's room to a column's floor, a stored width under it shown at it (Issue #267)", () => {
    const widthOf = (c: ViewColumnData) => c.widthHint;
    // Three 案B lanes (3 × 1.7em at 14px = 72px) on the event
    // column's cells: its floor grows from 150 to 222.
    const roomOf = (c: ViewColumnData) => (c.id === events.id ? 72 : 0);
    expect(fixedTableMinWidth([events, lunch], widthOf, true, items, 128, roomOf)).toBe(
      128 + 222 + 24,
    );
    expect(fixedColumnWidths([events, lunch], widthOf, true, null, items, 128, roomOf)).toEqual([
      222, 24,
    ]);
    // A width stored at 160, before the drawing needed the room,
    // shows at the floor plus the room; a wider one stands.
    const stored = { ...events, widthHint: 160 };
    expect(fixedColumnWidths([stored, lunch], widthOf, true, null, items, 128, roomOf)).toEqual([
      222, 24,
    ]);
    const wide = { ...events, widthHint: 300 };
    expect(fixedColumnWidths([wide, lunch], widthOf, true, null, items, 128, roomOf)).toEqual([
      300, 24,
    ]);
  });

  it("names every fixed column's width: a sized column at its width, an unsized one at its floor or above", () => {
    const widthOf = (c: ViewColumnData) => c.widthHint;
    // Unmeasured (or a wrapper no wider than the minimum):
    // the unsized columns stand at their floors exactly.
    expect(fixedColumnWidths([events, lunch], widthOf, true, null, items)).toEqual([150, 24]);
    expect(fixedColumnWidths([events, lunch], widthOf, true, 200, items)).toEqual([150, 24]);
    // A sized column keeps its width; the unsized event
    // column keeps its 150 floor in full — the case the
    // re-review found, where the fixed layout's own equal
    // sharing let it fall to the common share.
    const wide = { ...lunch, widthHint: 609 };
    const cols = [events, wide];
    expect(fixedColumnWidths(cols, widthOf, true, null, items)).toEqual([150, 609]);
    // What the wrapper leaves beyond the floors is shared
    // equally among the unsized columns, and the named
    // widths add up to the wrapper's width exactly: the
    // minimum is 100 + 150 + 609 + 24 = 883 (the dated
    // column at its Issue #315 default), so 1067 leaves 184
    // over the two unsized columns' floors.
    const three = [
      events,
      wide,
      column("col-cleaning", "daily_item", 3, { itemDefinitionId: "item-lunch" }),
    ];
    const named = fixedColumnWidths(three, widthOf, true, 1067, items);
    expect(named).toEqual([242, 609, 116]);
    expect(100 + named.reduce((a, b) => a + b, 0)).toBe(1067);
    // The rounding's remainder lands a pixel at a time on
    // the first unsized columns, never under a floor.
    expect(fixedColumnWidths(three, widthOf, true, 1068, items)).toEqual([243, 609, 116]);
    // No unsized column: the sized widths stand as they are.
    expect(fixedColumnWidths([{ ...events, widthHint: 200 }], widthOf, true, 900, items)).toEqual([
      200,
    ]);
  });
});

describe("the narrow floor and vertical writing (Issue #241)", () => {
  const lunch = column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" });
  const duty = column("col-duty", "duty", 3, { dutyDefinitionId: "duty-day" });

  it("floors a short-value, a duty and a vertical column at 24, and nothing else", () => {
    // A duty column may stand narrow whatever its writing: it
    // turns its names upright by itself (Issue #384).
    expect(minColumnWidth(duty, true, items)).toBe(24);
    expect(minColumnWidth({ ...duty, verticalWriting: true }, true, items)).toBe(24);
    // A free-text item's column keeps the shared floor, so
    // prose cannot be crushed a character at a time.
    const noteItems = [
      ...items,
      {
        id: "item-note",
        key: "note",
        name: "連絡",
        valueType: "text",
        targetGroupId: null,
        targetPlatformAxis: null,
        granularity: "day",
        defaultVisibility: "staff_only",
        sort: 2,
        options: [],
      },
    ];
    const note = column("col-note", "daily_item", 4, { itemDefinitionId: "item-note" });
    expect(minColumnWidth(note, true, noteItems)).toBe(80);
    // A symbol item WITH targets is not a short-value column:
    // its values carry their target names ("1年 ○／2年 ×").
    const targetedItems = items.map((i) => ({ ...i, targetGroupId: "tg-grades" }));
    expect(minColumnWidth(lunch, true, targetedItems)).toBe(80);
  });

  it("clamps a narrow column's width at 24 and lets 30 stand", () => {
    expect(clampColumnWidth(lunch, 10, true, items)).toBe(24);
    expect(clampColumnWidth(lunch, 30, true, items)).toBe(30);
  });

  it("drags a short-value column's heading edge down to the narrow floor", async () => {
    const onSave = vi.fn(async () => {});
    const view = viewWith([
      column("col-events", "event_category", 1, { widthHint: 200 }),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch", widthHint: 100 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} columnResize={{ onSave }} />);
    const handle = document.querySelectorAll(".col-resize-handle")[1] as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: -200, clientY: 10 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith("col-lunch", 24);
  });
});

describe("the floors against vertical writing and stored widths (Issue #241 review)", () => {
  const events = column("col-events", "event_category", 1);
  const lunch = column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" });
  const duty = column("col-duty", "duty", 3, { dutyDefinitionId: "duty-day" });
  const noteItems = [
    ...items,
    {
      id: "item-note",
      key: "note",
      name: "連絡",
      valueType: "text",
      targetGroupId: null,
      targetPlatformAxis: null,
      granularity: "day",
      defaultVisibility: "staff_only",
      sort: 2,
      options: [],
    },
  ];
  const note = column("col-note", "daily_item", 4, { itemDefinitionId: "item-note" });

  it("keeps the event column's own floor even in vertical writing", () => {
    // The kind is judged before the vertical flag: standing
    // the event lines upright does not shrink what a line
    // (a time column and a title of four characters) needs.
    const vertical = { ...events, verticalWriting: true };
    expect(minColumnWidth(vertical, true, items)).toBe(150);
    expect(minColumnWidth(vertical, false, items)).toBe(80);
    expect(clampColumnWidth(vertical, 24, true, items)).toBe(150);
  });

  it("keeps a free text column's floor even in vertical writing", () => {
    const vertical = { ...note, verticalWriting: true };
    expect(minColumnWidth(vertical, true, noteItems)).toBe(80);
    expect(clampColumnWidth(vertical, 24, true, noteItems)).toBe(80);
  });

  it("reads a stored width back inside its column's bounds", () => {
    // The server's acceptance is one flat range, so a width
    // of 24 can be stored on an event column (or the item's
    // kind can change under a stored width): the readers
    // hold it at the column's floor, on load as on save.
    const stored = { ...events, widthHint: 24 };
    expect(effectiveColumnWidth(stored, true, items)).toBe(150);
    expect(effectiveColumnWidth(events, true, items)).toBeNull();
    expect(effectiveColumnWidth({ ...events, widthHint: 200 }, true, items)).toBe(200);
    expect(effectiveColumnWidth({ ...lunch, widthHint: 30 }, true, items)).toBe(30);
    // The fixed layout's own sums clamp what they are
    // handed, whoever hands it.
    const widthOf = (c: ViewColumnData) => c.widthHint;
    expect(fixedTableMinWidth([stored], widthOf, true, items)).toBe(100 + 150);
    expect(fixedColumnWidths([stored], widthOf, true, null, items)).toEqual([150]);
  });

  it("stands a narrowed short-value column's heading upright, and a widened one down", () => {
    expect(headingStandsVertical(lunch, 24, items)).toBe(true);
    expect(headingStandsVertical(lunch, 30, items)).toBe(true);
    expect(headingStandsVertical(lunch, 80, items)).toBe(false);
    expect(headingStandsVertical(lunch, 120, items)).toBe(false);
    expect(headingStandsVertical(lunch, null, items)).toBe(false);
    // A column in vertical writing stands its heading at
    // any width, and no width stands an event column's
    // heading up.
    expect(headingStandsVertical({ ...duty, verticalWriting: true }, null, items)).toBe(true);
    expect(headingStandsVertical(events, 30, items)).toBe(false);
  });
});

describe("a duty column narrowed without vertical writing (Issue #384)", () => {
  const duty = column("col-duty", "duty", 2, { dutyDefinitionId: "duty-day" });
  const events = column("col-events", "event_category", 1, { widthHint: 200 });

  it("turns upright under 80px, its heading and padding with it, and back at 80", () => {
    for (const [width, upright] of [
      [24, true],
      [79, true],
      [80, false],
      [120, false],
      [null, false],
    ] as const) {
      expect(columnStandsVertical(duty, width)).toBe(upright);
      expect(headingStandsVertical(duty, width, items)).toBe(upright);
      expect(columnPadsNarrow(duty, width, items)).toBe(upright);
    }
    expect(columnStandsVertical({ ...duty, verticalWriting: true }, 200)).toBe(true);
    // The rule is the duty column's alone.
    expect(columnStandsVertical(column("c", "day_attribute", 3), 30)).toBe(false);
    expect(minColumnWidth(column("c", "day_attribute", 3), true, items)).toBe(80);
  });

  it("keeps an unsized duty column at 80 when another column is the sized one", () => {
    const widthOf = (c: ViewColumnData) => c.widthHint;
    expect(fixedColumnWidths([events, duty], widthOf, true, null, items)).toEqual([200, 80]);
    expect(fixedTableMinWidth([events, duty], widthOf, true, items)).toBe(100 + 200 + 80);
    const sized = { ...duty, widthHint: 24 };
    expect(fixedColumnWidths([events, sized], widthOf, true, null, items)).toEqual([200, 24]);
    expect(fixedTableMinWidth([events, sized], widthOf, true, items)).toBe(100 + 200 + 24);
  });

  it("drags down to 24px, turning upright on the way, and back across when widened", async () => {
    const onSave = vi.fn(async () => {});
    const view = viewWith([events, { ...duty, widthHint: 100 }]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} columnResize={{ onSave }} />);
    const head = () => document.querySelector('th[data-column-id="col-duty"]') as HTMLElement;
    const width = () =>
      (document.querySelectorAll(".rows-table colgroup col")[2] as HTMLElement).style.width;
    expect(head().querySelector(".v-head")).toBeNull();
    const handle = document.querySelectorAll(".col-resize-handle")[1] as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: -200, clientY: 10 });
    expect(width()).toBe("24px");
    expect(head().querySelector(".v-head")).not.toBeNull();
    fireEvent.pointerMove(window, { clientX: 80, clientY: 10 });
    expect(width()).toBe("80px");
    expect(head().querySelector(".v-head")).toBeNull();
    fireEvent.pointerMove(window, { clientX: -200, clientY: 10 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith("col-duty", 24);
  });
});

describe("the rows table's column widths (Issue #223)", () => {
  const sizedView = viewWith([
    column("col-events", "event_category", 1, { widthHint: 200 }),
    column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" }),
  ]);
  const unsizedView = viewWith([
    column("col-events", "event_category", 1),
    column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" }),
  ]);

  it("keeps the automatic layout while no column has a width", () => {
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(unsizedView)} />);
    const table = document.querySelector(".rows-table") as HTMLElement;
    expect(table.classList.contains("cols-fixed")).toBe(false);
    expect(table.querySelector("colgroup")).toBeNull();
    expect(table.style.minWidth).toBe("");
  });

  it("lays out fixed once a column has a width: the dated column and the sized column hold theirs", () => {
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(sizedView)} />);
    const table = document.querySelector(".rows-table") as HTMLElement;
    expect(table.classList.contains("cols-fixed")).toBe(true);
    const cols = table.querySelectorAll("colgroup col");
    expect(cols).toHaveLength(3);
    expect((cols[0] as HTMLElement).style.width).toBe("100px");
    expect((cols[1] as HTMLElement).style.width).toBe("200px");
    // The unsized column is named too, at its floor: this
    // DOM has no ResizeObserver to measure the wrapper, so
    // it stands at the floor until a real browser measures
    // — never at the fixed layout's own equal share, which
    // is what let a column fall under its floor.
    expect((cols[2] as HTMLElement).style.width).toBe("24px");
    // The table's min-width holds the unsized column's floor:
    // the dated column's 100 (its Issue #315 default), the
    // sized 200, the narrow floor of 24 the symbol item's
    // column may stand at (Issue #241).
    expect(table.style.minWidth).toBe("324px");
  });

  it("holds the event column's floor when ANOTHER column is the sized one (the re-review's case)", () => {
    // The re-review's reproduction: the lunch column set
    // wide (609) on a desktop, the event column itself
    // unsized. The fixed layout's own sharing handed every
    // unsized column the same 89px, and the event column's
    // titles folded a character or two at a time under their
    // 150px floor. Its <col> must name the floor in full.
    const lunchWideView = viewWith([
      column("col-events", "event_category", 1),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch", widthHint: 609 }),
      ...Array.from({ length: 8 }, (_, i) =>
        column(`col-item-${i}`, "daily_item", 3 + i, { itemDefinitionId: "item-lunch" }),
      ),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(lunchWideView)} />);
    const table = document.querySelector(".rows-table") as HTMLElement;
    expect(table.classList.contains("cols-fixed")).toBe(true);
    const cols = table.querySelectorAll("colgroup col");
    expect(cols).toHaveLength(11);
    expect((cols[1] as HTMLElement).style.width).toBe("150px");
    expect((cols[2] as HTMLElement).style.width).toBe("609px");
    for (let i = 3; i < 11; i++) {
      expect((cols[i] as HTMLElement).style.width).toBe("24px");
    }
    expect(table.style.minWidth).toBe(`${100 + 150 + 609 + 8 * 24}px`);
  });

  it("holds every unsized column's floor in the min-width, however wide a sized column stands", () => {
    // The review's case: one column set wide (528) on a
    // desktop must not crush the other nine on a narrow
    // screen. The min-width is the only thing standing
    // between the unsized columns and 0px under a fixed
    // layout, so it must carry each one's floor in full.
    const wideView = viewWith([
      column("col-events", "event_category", 1, { widthHint: 528 }),
      ...Array.from({ length: 9 }, (_, i) =>
        column(`col-item-${i}`, "daily_item", 2 + i, { itemDefinitionId: "item-lunch" }),
      ),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(wideView)} />);
    const table = document.querySelector(".rows-table") as HTMLElement;
    expect(table.classList.contains("cols-fixed")).toBe(true);
    expect(table.style.minWidth).toBe(`${100 + 528 + 9 * 24}px`);
  });

  it("stands the year table at twelve blocks of the same minimum, so its fixed layout takes hold", () => {
    const yearView: ViewDefinitionData = {
      ...viewWith([
        column("col-events", "event_category", 1, { widthHint: 200 }),
        column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" }),
      ]),
      id: "view-year-staff",
      name: "職員用年間表",
      layout: "year_columns",
      periodScope: "year",
    };
    const yearRange: RangeData = {
      view: yearView,
      from: "2026-04-01",
      to: "2027-03-31",
      days: [],
      undecided: [],
      eventValues: [],
      conflicts: [],
      monthNotes: [],
    };
    render(<YearTable bootstrap={bootstrap} range={yearRange} />);
    const table = document.querySelector(".year-table") as HTMLElement;
    expect(table.classList.contains("cols-fixed")).toBe(true);
    // One block is the dated column's 100 (its Issue #315
    // default), the sized 200 and the unsized narrow floor of
    // 24; the table is twelve of them, in width as in min-width
    // (its stylesheet width is auto, under which a fixed layout
    // never takes hold).
    expect(table.style.width).toBe(`${12 * 324}px`);
    expect(table.style.minWidth).toBe(`${12 * 324}px`);
  });

  it("offers no drag edge without the resize context (a viewer)", () => {
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(sizedView)} />);
    expect(document.querySelectorAll(".col-resize-handle")).toHaveLength(0);
  });

  it("drags a heading's edge with the mouse and saves once, at the let-go", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <RowsTable bootstrap={bootstrap} range={rangeOf(sizedView)} columnResize={{ onSave }} />,
    );
    const handles = document.querySelectorAll(".col-resize-handle");
    expect(handles).toHaveLength(2);
    const handle = handles[0] as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 10 });
    // The width follows the pointer while the drag runs, and
    // nothing is saved yet.
    const cols = document.querySelectorAll(".rows-table colgroup col");
    expect((cols[1] as HTMLElement).style.width).toBe("260px");
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.pointerUp(window);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith("col-events", 260);
  });

  it("keeps a dragged width at or above the column's floor", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <RowsTable bootstrap={bootstrap} range={rangeOf(sizedView)} columnResize={{ onSave }} />,
    );
    const handle = document.querySelectorAll(".col-resize-handle")[0] as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: -400, clientY: 10 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith("col-events", 150);
  });

  it("never starts the drag on a touch press", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <RowsTable bootstrap={bootstrap} range={rangeOf(sizedView)} columnResize={{ onSave }} />,
    );
    const handle = document.querySelectorAll(".col-resize-handle")[0] as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 10 });
    fireEvent.pointerUp(window);
    expect(onSave).not.toHaveBeenCalled();
    const cols = document.querySelectorAll(".rows-table colgroup col");
    expect((cols[1] as HTMLElement).style.width).toBe("200px");
  });
});

describe("the table drag and the settings screen together (Issue #223, #332)", () => {
  it("a width dragged on the table stays personal: the school's width and the settings form keep theirs", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    // The table follows the bootstrap; its first heading edge
    // is the event column's.
    await waitFor(() =>
      expect(document.querySelectorAll(".col-resize-handle").length).toBeGreaterThan(0),
    );
    const handle = document.querySelectorAll(".col-resize-handle")[0] as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 10 });
    fireEvent.pointerUp(window);
    // The drag stands on the table as a personal width (the
    // heading's measured width in this DOM is 0, so the width is
    // the pointer's travel inside the column's bounds)…
    await waitFor(() =>
      expect(
        (document.querySelectorAll(".rows-table colgroup col")[1] as HTMLElement | undefined)?.style
          .width,
      ).toBe("200px"),
    );
    // …and never reaches the school's view (Issue #332).
    const boot = await api.getBootstrap();
    const view = boot.views.find((v) => v.id === "view-month-staff");
    const events = view?.columns.find((c) => c.sourceKind === "event_category");
    expect(events?.widthHint).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    // The settings form shows the school's width, still unset.
    expect((inPage.getByLabelText("行事の幅（px）") as HTMLInputElement).value).toBe("");
  }, 20000);
});

describe("the settings screen's column width (Issue #223)", () => {
  async function openViews() {
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    return inPage;
  }

  it("sets a column's width by number, saves it, and clears it back to automatic", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openViews();

    const width = inPage.getByLabelText("行事の幅（px）") as HTMLInputElement;
    expect(width.value).toBe("");
    fireEvent.change(width, { target: { value: "320" } });
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const events = view?.columns.find((c) => c.sourceKind === "event_category");
      expect(events?.widthHint).toBe(320);
    });

    // The saved form shows the width, and 自動に戻す clears it.
    const savedWidth = inPage.getByLabelText("行事の幅（px）") as HTMLInputElement;
    expect(savedWidth.value).toBe("320");
    fireEvent.click(inPage.getByRole("button", { name: "自動に戻す" }));
    expect((inPage.getByLabelText("行事の幅（px）") as HTMLInputElement).value).toBe("");
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const events = view?.columns.find((c) => c.sourceKind === "event_category");
      expect(events?.widthHint).toBeNull();
    });
  }, 20000);

  it("pulls a width typed under the floor up to the floor when the field is left", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openViews();
    const width = inPage.getByLabelText("行事の幅（px）") as HTMLInputElement;
    fireEvent.change(width, { target: { value: "50" } });
    fireEvent.blur(width);
    expect(width.value).toBe("150");
  }, 20000);

  it("sets a short-value column's width under the old floor, down to the narrow one (Issue #241)", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openViews();

    // 30px was under the old shared floor of 80; the lunch
    // column (a symbol item) now takes it as it stands.
    const width = inPage.getByLabelText("給食の幅（px）") as HTMLInputElement;
    fireEvent.change(width, { target: { value: "30" } });
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const lunch = view?.columns.find((c) => c.itemDefinitionId === "item-lunch");
      expect(lunch?.widthHint).toBe(30);
    });

    // Under the narrow floor the field pulls the number up
    // to 24 when it is left, as the event column's does to 150.
    const saved = inPage.getByLabelText("給食の幅（px）") as HTMLInputElement;
    fireEvent.change(saved, { target: { value: "10" } });
    fireEvent.blur(saved);
    expect(saved.value).toBe("24");
  }, 20000);

  it("takes a duty column down to 24 without vertical writing, the preview turning with it (Issue #384)", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openViews();
    const uprightHeads = () =>
      [...document.querySelectorAll(".settings-page th .v-head")].map((h) => h.textContent);
    const width = inPage.getByLabelText("日番の幅（px）") as HTMLInputElement;
    expect(width.min).toBe("24");
    expect(uprightHeads()).not.toContain("日番");
    fireEvent.change(width, { target: { value: "10" } });
    fireEvent.blur(width);
    expect(width.value).toBe("24");
    expect(uprightHeads()).toContain("日番");
    expect(document.querySelector(".settings-page td .v-strip")).not.toBeNull();
    fireEvent.change(width, { target: { value: "80" } });
    expect(uprightHeads()).not.toContain("日番");
    expect(document.querySelector(".settings-page td .v-strip")).toBeNull();
    fireEvent.change(width, { target: { value: "24" } });
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const duty = view?.columns.find((c) => c.sourceKind === "duty");
      expect(duty?.widthHint).toBe(24);
      expect(duty?.verticalWriting).toBe(false);
    });
  }, 20000);
});

describe("the settings screen's line-break-parts switch (Issue #240)", () => {
  async function openViews() {
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    return inPage;
  }

  it("offers the switch on daily item columns only, and saves the choice", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openViews();

    // Daily item columns carry the switch; the event and duty
    // columns do not (a duty column keeps its joined form).
    const dismissal = inPage.getByLabelText("下校時刻をパートごとに改行する") as HTMLInputElement;
    expect(dismissal.checked).toBe(false);
    expect(inPage.getByLabelText("スクールバスをパートごとに改行する")).toBeDefined();
    expect(inPage.queryByLabelText("行事をパートごとに改行する")).toBeNull();
    expect(inPage.queryByLabelText("日番をパートごとに改行する")).toBeNull();
    // An event_list item's column draws entry lines, not
    // parts, so the switch would change nothing there and is
    // not offered (Issue #240, review): 〆切・職員動静・休暇
    // are the event_list columns of this view.
    expect(inPage.queryByLabelText("〆切をパートごとに改行する")).toBeNull();
    expect(inPage.queryByLabelText("職員動静をパートごとに改行する")).toBeNull();
    expect(inPage.queryByLabelText("休暇をパートごとに改行する")).toBeNull();

    fireEvent.click(dismissal);
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const column = view?.columns.find((c) => c.itemDefinitionId === "item-dismissal");
      expect(column?.lineBreakParts).toBe(true);
      const bus = view?.columns.find((c) => c.itemDefinitionId === "item-bus");
      expect(bus?.lineBreakParts).toBe(false);
    });
    // The saved form shows the switch on.
    expect(
      (inPage.getByLabelText("下校時刻をパートごとに改行する") as HTMLInputElement).checked,
    ).toBe(true);
  }, 20000);
});
