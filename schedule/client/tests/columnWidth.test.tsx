import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import {
  clampColumnWidth,
  columnsUseFixedLayout,
  fixedColumnWidths,
  fixedTableMinWidth,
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

afterEach(cleanup);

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

describe("the width bounds (Issue #223)", () => {
  const events = column("col-events", "event_category", 1);
  const lunch = column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" });

  it("floors an event column at the time column plus the title's floor while times show", () => {
    expect(minColumnWidth(events, true)).toBe(150);
    expect(minColumnWidth(events, false)).toBe(80);
    expect(minColumnWidth(lunch, true)).toBe(80);
  });

  it("clamps a width into its bounds and rounds it", () => {
    expect(clampColumnWidth(events, 40, true)).toBe(150);
    expect(clampColumnWidth(events, 260.4, true)).toBe(260);
    expect(clampColumnWidth(lunch, 5000, true)).toBe(1200);
    expect(clampColumnWidth(lunch, 90, true)).toBe(90);
  });

  it("reads the fixed layout off any column standing at a width", () => {
    expect(columnsUseFixedLayout([events, lunch])).toBe(false);
    expect(columnsUseFixedLayout([events, { ...lunch, widthHint: 120 }])).toBe(true);
    expect(columnsUseFixedLayout([events], { "col-events": 200 })).toBe(true);
  });

  it("adds a fixed table's minimum up from the dated column, the sized widths and the unsized floors", () => {
    const widthOf = (c: ViewColumnData) => c.widthHint;
    // The dated column stands at 128 (Issues #242 / #252:
    // the head's period move stands in it, its out-of-year
    // word stacked; the date's content is 116 of it). Unsized,
    // the event column
    // is held at its floor of
    // 150 and the lunch column at its 80.
    expect(fixedTableMinWidth([events, lunch], widthOf, true)).toBe(128 + 150 + 80);
    // Sized, the event column counts at its own 200 instead.
    expect(fixedTableMinWidth([{ ...events, widthHint: 200 }, lunch], widthOf, true)).toBe(
      128 + 200 + 80,
    );
    // Without the times the event column's own floor is 80.
    expect(fixedTableMinWidth([events, lunch], widthOf, false)).toBe(128 + 80 + 80);
  });

  it("names every fixed column's width: a sized column at its width, an unsized one at its floor or above", () => {
    const widthOf = (c: ViewColumnData) => c.widthHint;
    // Unmeasured (or a wrapper no wider than the minimum):
    // the unsized columns stand at their floors exactly.
    expect(fixedColumnWidths([events, lunch], widthOf, true, null)).toEqual([150, 80]);
    expect(fixedColumnWidths([events, lunch], widthOf, true, 200)).toEqual([150, 80]);
    // A sized column keeps its width; the unsized event
    // column keeps its 150 floor in full — the case the
    // re-review found, where the fixed layout's own equal
    // sharing let it fall to the common share.
    const wide = { ...lunch, widthHint: 609 };
    const cols = [events, wide];
    expect(fixedColumnWidths(cols, widthOf, true, null)).toEqual([150, 609]);
    // What the wrapper leaves beyond the floors is shared
    // equally among the unsized columns, and the named
    // widths add up to the wrapper's width exactly: the
    // minimum is 128 + 150 + 609 + 80 = 967, so 1067 leaves
    // 100 over the two unsized columns' floors.
    const three = [
      events,
      wide,
      column("col-cleaning", "daily_item", 3, { itemDefinitionId: "item-lunch" }),
    ];
    const named = fixedColumnWidths(three, widthOf, true, 1067);
    expect(named).toEqual([200, 609, 130]);
    expect(128 + named.reduce((a, b) => a + b, 0)).toBe(1067);
    // The rounding's remainder lands a pixel at a time on
    // the first unsized columns, never under a floor.
    expect(fixedColumnWidths(three, widthOf, true, 1068)).toEqual([201, 609, 130]);
    // No unsized column: the sized widths stand as they are.
    expect(fixedColumnWidths([{ ...events, widthHint: 200 }], widthOf, true, 900)).toEqual([200]);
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
    expect((cols[0] as HTMLElement).style.width).toBe("128px");
    expect((cols[1] as HTMLElement).style.width).toBe("200px");
    // The unsized column is named too, at its floor: this
    // DOM has no ResizeObserver to measure the wrapper, so
    // it stands at the floor until a real browser measures
    // — never at the fixed layout's own equal share, which
    // is what let a column fall under its floor.
    expect((cols[2] as HTMLElement).style.width).toBe("80px");
    // The table's min-width holds the unsized column's floor:
    // the dated column's 128, the sized 200, the floor of 80.
    expect(table.style.minWidth).toBe("408px");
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
      expect((cols[i] as HTMLElement).style.width).toBe("80px");
    }
    expect(table.style.minWidth).toBe(`${128 + 150 + 609 + 8 * 80}px`);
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
    expect(table.style.minWidth).toBe(`${128 + 528 + 9 * 80}px`);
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
    // One block is the dated column's 128, the sized 200 and
    // the unsized floor of 80; the table is twelve of them,
    // in width as in min-width (its stylesheet width is auto,
    // under which a fixed layout never takes hold).
    expect(table.style.width).toBe(`${12 * 408}px`);
    expect(table.style.minWidth).toBe(`${12 * 408}px`);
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

describe("the table drag and the settings screen together (Issue #223)", () => {
  it("a width dragged on the table is the width the settings form opens with", async () => {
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
    // The drag saved through the adapter (the heading's
    // measured width in this DOM is 0, so the saved width is
    // the pointer's travel inside the column's bounds).
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const events = view?.columns.find((c) => c.sourceKind === "event_category");
      expect(events?.widthHint).toBe(200);
    });

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    expect((inPage.getByLabelText("行事の幅（px）") as HTMLInputElement).value).toBe("200");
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
