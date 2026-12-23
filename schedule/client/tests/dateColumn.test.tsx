import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import {
  clampDateColumnWidth,
  dateColumnWidthOf,
  defaultDateColumnWidth,
  storedDateColumnWidth,
} from "../src/columnWidth";
import { createDevApi } from "../src/devAdapter";
import { pinDateColumnOf } from "../src/lib";
import { RowsTable } from "../src/RowsTable";
import { TwoColumnTable } from "../src/TwoColumnTable";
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
 * The dated column (Issue #315, ODN's decisions):
 * - its width is the view's own setting (layout_params
 *   .dateColumnWidth), set by number on the settings screen or
 *   by the heading edge's drag on the rows table — the column
 *   widths' hand (Issue #223) — 100px on a month-shaped view
 *   that never set one and 120px on the week rows, inside the
 *   shared floor (80) and cap (1200); the year table's month
 *   blocks share the one width;
 * - the month and week rows and the two-column table keep it
 *   pinned at the left edge (layout_params.pinDateColumn, on
 *   unless turned off), on the staff screen and on the screen
 *   only; the year table never pins.
 */

function column(
  id: string,
  sourceKind: ViewColumnData["sourceKind"],
  sort: number,
  extra: Partial<ViewColumnData> = {},
): ViewColumnData {
  return {
    id,
    viewDefinitionId: "view-1",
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

function viewOf(
  layout: string,
  layoutParams: Record<string, unknown> | null = null,
  columns: ViewColumnData[] = [column("col-events", "event_category", 1)],
): ViewDefinitionData {
  return {
    id: "view-1",
    name: "テスト表",
    layout,
    layoutParams,
    audience: "staff",
    periodScope: layout === "week_rows" ? "week" : layout === "year_columns" ? "year" : "month",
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
  itemDefinitions: [],
  targetGroups: [],
  kindTemplates: [],
  dutyDefinitions: [],
  locations: [],
  absenceSubdivisions: [],
  leaveSlots: [],
  inputOpener: "popover",
  masters: { staff: [], grades: [], dayPatterns: [] },
};

function dayOf(date: string, dayType = "class_day"): RangeDayData {
  return {
    date,
    day: {
      date,
      dayType,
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
}

function rangeOf(
  view: ViewDefinitionData,
  days: RangeDayData[] = [dayOf("2026-11-16")],
): RangeData {
  return {
    view,
    from: days[0]?.date ?? "2026-11-01",
    to: days[days.length - 1]?.date ?? "2026-11-30",
    days,
    undecided: [],
    eventValues: [],
    conflicts: [],
    monthNotes: [],
  };
}

const rowsTable = () => document.querySelector(".rows-table") as HTMLElement;

describe("the dated column's width setting (Issue #315)", () => {
  it("defaults to 100px on the month-shaped tables and 120px on the week rows", () => {
    expect(defaultDateColumnWidth("month_rows")).toBe(100);
    expect(defaultDateColumnWidth("two_column")).toBe(100);
    expect(defaultDateColumnWidth("year_columns")).toBe(100);
    expect(defaultDateColumnWidth("week_rows")).toBe(120);
    expect(dateColumnWidthOf(viewOf("month_rows"))).toBe(100);
    expect(dateColumnWidthOf(viewOf("week_rows", {}))).toBe(120);
  });

  it("reads the view's own width, clamped into the floor and the cap", () => {
    expect(dateColumnWidthOf(viewOf("month_rows", { dateColumnWidth: 140 }))).toBe(140);
    expect(dateColumnWidthOf(viewOf("week_rows", { dateColumnWidth: 90 }))).toBe(90);
    // A stray stored value is read back inside the bounds.
    expect(dateColumnWidthOf(viewOf("month_rows", { dateColumnWidth: 10 }))).toBe(80);
    expect(dateColumnWidthOf(viewOf("month_rows", { dateColumnWidth: 9999 }))).toBe(1200);
    expect(dateColumnWidthOf(viewOf("month_rows", { dateColumnWidth: 120.6 }))).toBe(121);
    // Not a number is no setting at all.
    expect(storedDateColumnWidth(viewOf("month_rows", { dateColumnWidth: "140" }))).toBeNull();
    expect(dateColumnWidthOf(viewOf("week_rows", { dateColumnWidth: null }))).toBe(120);
    expect(clampDateColumnWidth(79.4)).toBe(80);
    expect(clampDateColumnWidth(1201)).toBe(1200);
  });

  it("stands the month rows' dated column at its default in the automatic layout", () => {
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(viewOf("month_rows"))} />);
    const table = rowsTable();
    expect(table).toHaveClass("date-sized");
    expect(table.classList.contains("cols-fixed")).toBe(false);
    expect(table.style.getPropertyValue("--date-col-width")).toBe("100px");
  });

  it("stands the week rows' dated column at 120px by default", () => {
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(viewOf("week_rows"))} />);
    expect(rowsTable().style.getPropertyValue("--date-col-width")).toBe("120px");
  });

  it("honours the view's width in the automatic and the fixed layout alike", () => {
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("month_rows", { dateColumnWidth: 150 }))}
      />,
    );
    expect(rowsTable().style.getPropertyValue("--date-col-width")).toBe("150px");
    cleanup();
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(
          viewOf("month_rows", { dateColumnWidth: 150 }, [
            column("col-events", "event_category", 1, { widthHint: 200 }),
          ]),
        )}
      />,
    );
    const table = rowsTable();
    expect(table).toHaveClass("cols-fixed");
    const cols = table.querySelectorAll("colgroup col");
    expect((cols[0] as HTMLElement).style.width).toBe("150px");
    expect(table.style.minWidth).toBe(`${150 + 200}px`);
    expect(table.style.getPropertyValue("--date-col-width")).toBe("150px");
  });

  it("repeats the one width in every month block of the year table", () => {
    const yearView = viewOf("year_columns", { dateColumnWidth: 90 }, [
      column("col-events", "event_category", 1, { widthHint: 200 }),
    ]);
    render(
      <YearTable
        bootstrap={bootstrap}
        range={{ ...rangeOf(yearView, []), from: "2026-04-01", to: "2027-03-31" }}
      />,
    );
    const table = document.querySelector(".year-table") as HTMLElement;
    expect(table).toHaveClass("date-sized");
    expect(table.style.getPropertyValue("--date-col-width")).toBe("90px");
    const cols = [...table.querySelectorAll("colgroup col")] as HTMLElement[];
    // Twelve blocks of the dated column and the one view column.
    expect(cols).toHaveLength(24);
    for (let i = 0; i < 24; i += 2) expect(cols[i]?.style.width).toBe("90px");
    expect(table.style.width).toBe(`${12 * (90 + 200)}px`);
  });
});

describe("the dated heading's edge drag (Issue #315)", () => {
  it("offers no dated edge without onSaveDateWidth, and the column edges stand as before", () => {
    const onSave = vi.fn(async () => {});
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("month_rows"))}
        columnResize={{ onSave }}
      />,
    );
    expect(document.querySelectorAll(".date-resize-handle")).toHaveLength(0);
    expect(document.querySelectorAll(".col-resize-handle")).toHaveLength(1);
  });

  it("drags the dated heading's edge with the mouse and saves once, at the let-go", async () => {
    const onSave = vi.fn(async () => {});
    const onSaveDateWidth = vi.fn(async () => {});
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("month_rows"))}
        columnResize={{ onSave, onSaveDateWidth }}
      />,
    );
    const head = document.querySelector("th.date-col") as HTMLElement;
    const handle = within(head).getByTitle("ドラッグで日付の列の幅を変える");
    expect(handle).toHaveClass("date-resize-handle");
    // The column's own edge is still the first column edge.
    expect(document.querySelectorAll(".col-resize-handle")).toHaveLength(1);
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 140, clientY: 10 });
    expect(rowsTable().style.getPropertyValue("--date-col-width")).toBe("140px");
    expect(onSaveDateWidth).not.toHaveBeenCalled();
    fireEvent.pointerUp(window);
    await waitFor(() => expect(onSaveDateWidth).toHaveBeenCalledTimes(1));
    expect(onSaveDateWidth).toHaveBeenCalledWith(140);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps a dragged width at or above the dated column's floor", async () => {
    const onSaveDateWidth = vi.fn(async () => {});
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("week_rows"))}
        columnResize={{ onSave: vi.fn(async () => {}), onSaveDateWidth }}
      />,
    );
    const handle = document.querySelector(".date-resize-handle") as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 300, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: -200, clientY: 10 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(onSaveDateWidth).toHaveBeenCalledWith(80));
  });

  it("never starts the drag on a touch press, and a press that never moved saves nothing", () => {
    const onSaveDateWidth = vi.fn(async () => {});
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("month_rows"))}
        columnResize={{ onSave: vi.fn(async () => {}), onSaveDateWidth }}
      />,
    );
    const handle = document.querySelector(".date-resize-handle") as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 10 });
    fireEvent.pointerUp(window);
    expect(rowsTable().style.getPropertyValue("--date-col-width")).toBe("100px");
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(window);
    expect(onSaveDateWidth).not.toHaveBeenCalled();
  });

  it("drops the dragged width when the save fails, back to the stored one", async () => {
    const onSaveDateWidth = vi.fn(async (): Promise<void> => {
      throw new Error("refused");
    });
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("month_rows", { dateColumnWidth: 110 }))}
        columnResize={{ onSave: vi.fn(async () => {}), onSaveDateWidth }}
      />,
    );
    const handle = document.querySelector(".date-resize-handle") as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 10 });
    expect(rowsTable().style.getPropertyValue("--date-col-width")).toBe("170px");
    fireEvent.pointerUp(window);
    await waitFor(() =>
      expect(rowsTable().style.getPropertyValue("--date-col-width")).toBe("110px"),
    );
  });
});

describe("pinning the dated column (Issue #315)", () => {
  it("pins on the month and week rows and the two-column table unless the view turns it off", () => {
    for (const layout of ["month_rows", "week_rows", "two_column"]) {
      expect(pinDateColumnOf(viewOf(layout))).toBe(true);
      expect(pinDateColumnOf(viewOf(layout, { pinDateColumn: true }))).toBe(true);
      expect(pinDateColumnOf(viewOf(layout, { pinDateColumn: false }))).toBe(false);
    }
    // The year table has a dated column per month: never pinned.
    expect(pinDateColumnOf(viewOf("year_columns"))).toBe(false);
    expect(pinDateColumnOf(viewOf("transposed"))).toBe(false);
    expect(pinDateColumnOf(viewOf("calendar_grid"))).toBe(false);
  });

  it("marks the rows table date-pinned by default and not when turned off", () => {
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(viewOf("month_rows"))} />);
    expect(rowsTable()).toHaveClass("date-pinned");
    cleanup();
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("week_rows", { pinDateColumn: false }))}
      />,
    );
    expect(rowsTable()).not.toHaveClass("date-pinned");
  });

  it("pins both halves of the two-column table", () => {
    render(
      <TwoColumnTable
        bootstrap={bootstrap}
        range={rangeOf(viewOf("two_column"), [dayOf("2026-11-16"), dayOf("2026-11-17")])}
      />,
    );
    const tables = document.querySelectorAll(".rows-table");
    expect(tables).toHaveLength(2);
    for (const table of tables) expect(table).toHaveClass("date-pinned");
  });

  it("never pins the year table", () => {
    render(
      <YearTable
        bootstrap={bootstrap}
        range={{ ...rangeOf(viewOf("year_columns"), []), from: "2026-04-01", to: "2027-03-31" }}
      />,
    );
    expect(document.querySelector(".year-table")).not.toHaveClass("date-pinned");
  });
});

describe("the pinned column's stylesheet (Issue #315)", () => {
  const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");
  const at = css.indexOf("\n  .app-shell .day-rows.date-pinned tbody th.date-cell {");
  /** The @media block standing around the pinned rules. */
  const blockStart = css.lastIndexOf("\n@media ", at);
  const blockEnd = css.indexOf("\n}\n", at);
  const block = css.slice(blockStart, blockEnd);
  const rule = (selector: string): string => {
    const from = block.indexOf(`\n  ${selector} {`);
    if (from < 0) throw new Error(`no rule for ${selector}`);
    const open = block.indexOf("{", from);
    return block.slice(open + 1, block.indexOf("}", open));
  };

  it("stands on the staff screen and the screen only", () => {
    expect(at).toBeGreaterThan(-1);
    // A screen-only block: paper keeps the plain sheet.
    expect(block.startsWith("\n@media screen {")).toBe(true);
    // Every rule of the block is the staff screen's (.app-shell):
    // the public screen is as it was.
    const selectors = [...block.matchAll(/\n {2}([^\n{]+) \{/g)].map((m) => m[1] as string);
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector.startsWith(".app-shell ")).toBe(true);
  });

  it("sticks the dated cells at the left edge above the body cells, the head above them", () => {
    const cell = rule(".app-shell .day-rows.date-pinned tbody th.date-cell");
    expect(cell).toContain("position: sticky");
    expect(cell).toContain("left: 0");
    expect(cell).toContain("z-index: 2");
    const head = rule(".app-shell .day-rows.date-pinned thead th.date-col");
    expect(head).toContain("left: 0");
    expect(head).toContain("z-index: 4");
    expect(rule(".app-shell .day-rows.date-pinned thead th")).toContain("z-index: 3");
  });

  it("gives the dated cell the row's tint, so nothing shows through behind it", () => {
    expect(rule(".app-shell .day-rows.date-pinned tbody th.date-cell")).toContain(
      "background-color: var(--surface)",
    );
    expect(rule(".app-shell .day-rows.date-pinned tbody tr.closed > th.date-cell")).toContain(
      "background-color: var(--closed-bg)",
    );
    expect(rule(".app-shell .day-rows.date-pinned tbody tr.kind-sat > th.date-cell")).toContain(
      "background-color: var(--sat-bg)",
    );
    expect(rule(".app-shell .day-rows.date-pinned tbody tr.kind-holiday > th.date-cell")).toContain(
      "background-color: var(--sun-bg)",
    );
    expect(rule(".app-shell .day-rows.date-pinned tbody tr.is-today > th.date-cell")).toContain(
      "background-color: var(--today-bg)",
    );
    // The tints stand in the rows' own order: closed, then the
    // weekend kinds over it, today last.
    const order = [
      "tr.closed > th.date-cell",
      "tr.kind-sat > th.date-cell",
      "tr.kind-holiday > th.date-cell",
      "tr.is-today > th.date-cell",
    ].map((s) => block.indexOf(s));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("draws the stuck cells' right line on the collapsed border's own place (Issue #352)", () => {
    const line = rule(
      ".app-shell .day-rows.date-pinned thead th.date-col::after,\n" +
        "  .app-shell .day-rows.date-pinned tbody th.date-cell::after",
    );
    expect(line).toContain("position: absolute");
    expect(line).toContain("left: 100%");
    expect(line).toContain("border-left: 1px solid var(--table-line-soft)");
    // The heading's resize edge stays grabbable under the line.
    expect(line).toContain("pointer-events: none");
    expect(rule(".app-shell .day-rows.date-pinned thead th.date-col::after")).toContain(
      "border-left-color: var(--head-line)",
    );
  });

  it("draws no shadow line beside the cells' borders, which doubled them (Issue #352)", () => {
    // The shared rules' shadows stay: the stuck heads' bottom
    // line and today's accent bar, which these rules leave alone.
    expect(block.slice(block.indexOf(".app-shell .day-rows.date-pinned"))).not.toContain(
      "box-shadow",
    );
    expect(css).toContain(
      ".rows-table tbody tr.is-today > .date-cell {\n    box-shadow: inset 3px 0 0 var(--accent);",
    );
  });

  it("stands the dated column at its set width in the automatic layout too", () => {
    const sized = css.indexOf(
      "\n.rows-table.date-sized th.date-col,\n.rows-table.date-sized th.date-cell {",
    );
    expect(sized).toBeGreaterThan(-1);
    const open = css.indexOf("{", sized);
    const body = css.slice(open + 1, css.indexOf("}", open));
    expect(body).toContain("box-sizing: border-box");
    expect(body).toContain("width: var(--date-col-width)");
  });
});

describe("the settings screen's dated column (Issue #315)", () => {
  async function openView(name: string) {
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name }));
    return inPage;
  }

  function recordingApi() {
    const base = createDevApi();
    const saved: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      upsertViewDefinition: async (input) => {
        saved.push(input as Record<string, unknown>);
        return base.upsertViewDefinition(input);
      },
    };
    return { api, saved };
  }

  it("sets the dated column's width by number, clamped, and takes it back to the default", async () => {
    const { api, saved } = recordingApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openView("職員用月表");

    const width = inPage.getByLabelText("日付の列の幅（px）") as HTMLInputElement;
    expect(width.value).toBe("");
    expect(width.placeholder).toBe("初期値 100");
    fireEvent.change(width, { target: { value: "60" } });
    fireEvent.blur(width);
    expect(width.value).toBe("80");
    fireEvent.change(width, { target: { value: "136" } });
    // The preview's dated column follows the form.
    const previewCol = document.querySelector(".settings-preview colgroup col");
    if (previewCol) expect((previewCol as HTMLElement).style.width).toBe("136px");
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.["layoutParams"]).toMatchObject({ dateColumnWidth: 136 });
    await waitFor(() =>
      expect((inPage.getByLabelText("日付の列の幅（px）") as HTMLInputElement).value).toBe("136"),
    );

    fireEvent.click(inPage.getByRole("button", { name: "初期値に戻す" }));
    expect((inPage.getByLabelText("日付の列の幅（px）") as HTMLInputElement).value).toBe("");
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]?.["layoutParams"]).not.toHaveProperty("dateColumnWidth");
  }, 20000);

  it("names the week rows' default, and offers no dated width where there is no dated column", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openView("職員用週表（2週間）");
    expect((inPage.getByLabelText("日付の列の幅（px）") as HTMLInputElement).placeholder).toBe(
      "初期値 120",
    );
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用年間表" }));
    expect(inPage.getByLabelText("日付の列の幅（px）")).toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    for (const name of ["職員用カレンダー", "職員用タイムライン"]) {
      fireEvent.click(inPage.getByRole("button", { name }));
      expect(inPage.queryByLabelText("日付の列の幅（px）")).not.toBeInTheDocument();
      fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    }
  }, 20000);

  it("offers 日付列を固定する on, and saves it off", async () => {
    const { api, saved } = recordingApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openView("職員用月表");
    const toggle = inPage.getByRole("switch", { name: "日付列を固定する" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.["layoutParams"]).toMatchObject({ pinDateColumn: false });
  }, 20000);

  it("offers the pin switch on the month and week rows and the two-column table, not the year table", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openView("職員用週表（2週間）");
    expect(inPage.getByRole("switch", { name: "日付列を固定する" })).toBeInTheDocument();
    fireEvent.change(inPage.getByLabelText("形"), { target: { value: "two_column" } });
    expect(inPage.getByRole("switch", { name: "日付列を固定する" })).toBeInTheDocument();
    for (const layout of ["year_columns", "calendar_grid", "week_timeline", "transposed"]) {
      fireEvent.change(inPage.getByLabelText("形"), { target: { value: layout } });
      expect(inPage.queryByRole("switch", { name: "日付列を固定する" })).not.toBeInTheDocument();
    }
  }, 20000);
});

describe("the dated heading's drag and the settings screen together (Issue #315, #332)", () => {
  it("a dated width dragged on the table stays personal: the view's layout params and the settings form keep theirs", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const handle = (await waitFor(() => {
      const found = document.querySelector(".date-resize-handle");
      if (!found) throw new Error("no dated edge yet");
      return found;
    })) as HTMLElement;
    const table = handle.closest(".rows-table") as HTMLElement;
    expect(table).toHaveClass("date-pinned");
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 130, clientY: 10 });
    fireEvent.pointerUp(window);
    // The table stands at the dragged width, a personal one…
    await waitFor(() =>
      expect(
        (
          document.querySelector(".date-resize-handle")?.closest(".rows-table") as HTMLElement
        ).style.getPropertyValue("--date-col-width"),
      ).toBe("130px"),
    );
    // …which never reaches the school's view (Issue #332).
    const boot = await api.getBootstrap();
    const view = boot.views.find((v) => v.id === "view-month-staff");
    expect(view?.layoutParams?.["dateColumnWidth"]).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    // The settings form shows the school's width, still unset.
    expect((inPage.getByLabelText("日付の列の幅（px）") as HTMLInputElement).value).toBe("");
  }, 20000);

  it("the adapter clears the width back to the default with null, the other params kept", async () => {
    const api = createDevApi();
    const set = await api.updateViewDateColumnWidth({
      viewId: "view-month-staff",
      dateColumnWidth: 140,
    });
    expect(set.layoutParams?.["dateColumnWidth"]).toBe(140);
    const before = { ...set.layoutParams };
    delete before["dateColumnWidth"];
    const cleared = await api.updateViewDateColumnWidth({
      viewId: "view-month-staff",
      dateColumnWidth: null,
    });
    expect(cleared.layoutParams).toEqual(before);
    await expect(
      api.updateViewDateColumnWidth({ viewId: "no-such-view", dateColumnWidth: 100 }),
    ).rejects.toThrow(/view definition not found/);
  });
});
