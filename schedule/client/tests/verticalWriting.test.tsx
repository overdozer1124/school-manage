import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import type { CellEditorContext } from "../src/cells";
import { createDevApi } from "../src/devAdapter";
import { DayDetail } from "../src/DayDetail";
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
 * Narrow columns and vertical writing (Issue #241): a
 * short-value column may stand as narrow as 24px, with its
 * cells' padding narrowed to match, and a column put in
 * vertical writing stands its heading and its values upright
 * in strips side by side — a duty's morning and afternoon
 * holders as two strips, the afternoon on the left, with no
 * slot labels. The default stays horizontal, and the
 * transposed table is untouched.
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
    verticalWriting: false,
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
      options: [
        { id: "opt-yes", code: "yes", label: "○", sort: 1 },
        { id: "opt-no", code: "no", label: "×", sort: 2 },
      ],
    },
    {
      id: "item-bus",
      key: "bus",
      name: "スクールバス",
      valueType: "time",
      targetGroupId: "tg-bus",
      targetPlatformAxis: null,
      granularity: "day",
      defaultVisibility: "staff_only",
      sort: 2,
      options: [],
    },
  ],
  targetGroups: [
    {
      id: "tg-bus",
      key: "bus_route",
      name: "バス便",
      sort: 1,
      targets: [
        { id: "t-1", targetGroupId: "tg-bus", name: "①便", sort: 1 },
        { id: "t-2", targetGroupId: "tg-bus", name: "②便", sort: 2 },
      ],
    },
  ],
  kindTemplates: [],
  dutyDefinitions: [
    {
      id: "duty-day",
      name: "日番",
      granularity: "day",
      applicablePeriod: "all_year",
      applicableStartsOn: null,
      applicableEndsOn: null,
      targetGroupId: null,
      sort: 1,
      isActive: true,
      rotation: null,
    },
  ],
  locations: [],
  absenceSubdivisions: [],
  leaveSlots: [],
  inputOpener: "popover",
  masters: {
    staff: [
      { id: "staff-1", name: "山田" },
      { id: "staff-2", name: "松本" },
    ],
    grades: [],
    dayPatterns: [],
  },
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
  dailyValues: [
    {
      id: "dv-lunch",
      date: "2026-11-16",
      itemDefinitionId: "item-lunch",
      targetId: null,
      targetRef: null,
      slot: "day",
      valueText: null,
      valueTime: null,
      valueTimeEnd: null,
      valueNumber: null,
      valueBoolean: null,
      valuePersonId: null,
      textColor: null,
      bold: false,
      valueOptionId: "opt-yes",
    },
    {
      id: "dv-bus-1",
      date: "2026-11-16",
      itemDefinitionId: "item-bus",
      targetId: "t-1",
      targetRef: { axis: "app", id: "t-1" },
      slot: "day",
      valueText: null,
      valueTime: "14:50",
      valueTimeEnd: null,
      valueNumber: null,
      valueBoolean: null,
      valuePersonId: null,
      textColor: null,
      bold: false,
      valueOptionId: null,
    },
    {
      id: "dv-bus-2",
      date: "2026-11-16",
      itemDefinitionId: "item-bus",
      targetId: "t-2",
      targetRef: { axis: "app", id: "t-2" },
      slot: "day",
      valueText: null,
      valueTime: "15:50",
      valueTimeEnd: null,
      valueNumber: null,
      valueBoolean: null,
      valuePersonId: null,
      textColor: null,
      bold: false,
      valueOptionId: null,
    },
  ],
  dutyAssignments: [
    {
      id: "da-am",
      dutyDefinitionId: "duty-day",
      date: "2026-11-16",
      slot: "am",
      personId: "staff-1",
      targetId: null,
      origin: "auto",
      note: null,
    },
    {
      id: "da-pm",
      dutyDefinitionId: "duty-day",
      date: "2026-11-16",
      slot: "pm",
      personId: "staff-2",
      targetId: null,
      origin: "auto",
      note: null,
    },
  ],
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

describe("vertical writing on the rows table (Issue #241)", () => {
  it("stands a duty's two holders as strips, the afternoon on the left, with no slot labels", () => {
    const view = viewWith([
      column("col-duty", "duty", 1, { dutyDefinitionId: "duty-day", verticalWriting: true }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cell = document.querySelector("td.col-vertical") as HTMLElement;
    expect(cell).not.toBeNull();
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    // 山田 holds the morning, 松本 the afternoon: the strips
    // stand afternoon-left, morning-right, and neither slot
    // label is written.
    expect(strips).toEqual(["松本", "山田"]);
    expect(cell.textContent).not.toContain("午前");
    expect(cell.textContent).not.toContain("午後");
    // The heading stands upright too, under its own class.
    const head = document.querySelector("th.col-vertical .v-head") as HTMLElement;
    expect(head.textContent).toBe("日番");
  });

  it("keeps the horizontal duty lines while the column is not vertical", () => {
    const view = viewWith([column("col-duty", "duty", 1, { dutyDefinitionId: "duty-day" })]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cell = document.querySelector("td") as HTMLElement;
    expect(cell.querySelector(".v-strip")).toBeNull();
    expect(cell.textContent).toContain("午前 山田");
    expect(cell.textContent).toContain("午後 松本");
  });

  it("stands a duty's two holders tight at 24px, so they keep their places side by side", () => {
    const view = viewWith([
      column("col-duty", "duty", 1, {
        dutyDefinitionId: "duty-day",
        verticalWriting: true,
        widthHint: 24,
      }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cell = document.querySelector("td.col-vertical") as HTMLElement;
    // The pair stands tight (theme.css's .cell-vertical-tight:
    // the strips draw smaller and never wrap) — wrapped to two
    // rows, the afternoon holder would stand over the morning
    // one and the places would stop saying which is which.
    // jsdom computes no layout, so the class is what is
    // checked here; the browser check measures the strips.
    const box = cell.querySelector(".cell-vertical") as HTMLElement;
    expect(box.classList.contains("cell-vertical-tight")).toBe(true);
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    expect(strips).toEqual(["松本", "山田"]);
  });

  it("keeps a duty's one holder at full size at 24px", () => {
    const oneHolderDay: RangeDayData = {
      ...day,
      dutyAssignments: day.dutyAssignments.filter((a) => a.slot === "am"),
    };
    const view = viewWith([
      column("col-duty", "duty", 1, {
        dutyDefinitionId: "duty-day",
        verticalWriting: true,
        widthHint: 24,
      }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={{ ...rangeOf(view), days: [oneHolderDay] }} />);
    const cell = document.querySelector("td.col-vertical") as HTMLElement;
    const box = cell.querySelector(".cell-vertical") as HTMLElement;
    expect(box.classList.contains("cell-vertical-tight")).toBe(false);
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    expect(strips).toEqual(["山田"]);
  });

  it("stands a duty's two holders at full size once the column fits the pair", () => {
    const view = viewWith([
      column("col-duty", "duty", 1, {
        dutyDefinitionId: "duty-day",
        verticalWriting: true,
        widthHint: 80,
      }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const box = document.querySelector("td.col-vertical .cell-vertical") as HTMLElement;
    expect(box.classList.contains("cell-vertical-tight")).toBe(false);
    const strips = [...box.querySelectorAll(".v-strip")].map((s) => s.textContent);
    expect(strips).toEqual(["松本", "山田"]);
  });

  it("stands a daily value's parts as strips in a vertical column", () => {
    const view = viewWith([
      column("col-bus", "daily_item", 1, {
        itemDefinitionId: "item-bus",
        verticalWriting: true,
      }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cell = document.querySelector("td.col-vertical") as HTMLElement;
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    expect(strips).toEqual(["①便 14:50", "②便 15:50"]);
  });
});

describe("vertical writing with line-break parts (Issue #240 × #241)", () => {
  it("stands the parts as strips of their own when both settings are on", () => {
    const view = viewWith([
      column("col-bus", "daily_item", 1, {
        itemDefinitionId: "item-bus",
        verticalWriting: true,
        lineBreakParts: true,
      }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cell = document.querySelector("td.col-vertical") as HTMLElement;
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    // The parts arrive newline-joined (the line-break join)
    // and stand as strips side by side (Issue #241 論点4) —
    // not as one strip holding both parts and the newline
    // between them.
    expect(strips).toEqual(["①便 14:50", "②便 15:50"]);
  });

  it("stands the parts one per line when only the line break is on", () => {
    const view = viewWith([
      column("col-bus", "daily_item", 1, { itemDefinitionId: "item-bus", lineBreakParts: true }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cell = document.querySelector("tbody td") as HTMLElement;
    const lines = [...cell.querySelectorAll(".seg-line")].map((s) => s.textContent);
    expect(lines).toEqual(["①便 14:50", "②便 15:50"]);
    expect(cell.querySelector(".v-strip")).toBeNull();
  });
});

describe("a narrow short-value column (Issue #241)", () => {
  it("holds a set width of 30px and narrows the heading's and cells' padding class", () => {
    const view = viewWith([
      column("col-events", "event_category", 1, { widthHint: 200 }),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch", widthHint: 30 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const table = document.querySelector(".rows-table") as HTMLElement;
    const cols = table.querySelectorAll("colgroup col");
    expect((cols[2] as HTMLElement).style.width).toBe("30px");
    const heads = table.querySelectorAll("thead th");
    expect(heads[2]?.classList.contains("col-narrow")).toBe(true);
    expect(heads[1]?.classList.contains("col-narrow")).toBe(false);
    const lunchCell = table.querySelectorAll("tbody td")[1] as HTMLElement;
    expect(lunchCell.classList.contains("col-narrow")).toBe(true);
    expect(lunchCell.textContent).toBe("○");
  });
});

describe("a narrowed column's heading (Issue #241 論点2)", () => {
  it("stands a narrowed short-value column's heading upright while its values stay horizontal", () => {
    const view = viewWith([
      column("col-lunch", "daily_item", 1, { itemDefinitionId: "item-lunch", widthHint: 30 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    // The heading stands upright at the narrowed width, with
    // no vertical-writing setting on the column.
    const head = document.querySelector("thead th .v-head") as HTMLElement;
    expect(head).not.toBeNull();
    expect(head.textContent).toBe("給食");
    // The value itself stays horizontal: no strips.
    const cell = document.querySelector("tbody td") as HTMLElement;
    expect(cell.querySelector(".v-strip")).toBeNull();
    expect(cell.textContent).toBe("○");
  });

  it("stands the heading down again once the column is wide", () => {
    const view = viewWith([
      column("col-lunch", "daily_item", 1, { itemDefinitionId: "item-lunch", widthHint: 120 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    expect(document.querySelector("thead th .v-head")).toBeNull();
    expect(document.querySelectorAll("thead th")[1]?.textContent).toContain("給食");
  });

  it("turns the heading at the shared floor itself: upright at 79px, down at 80px", () => {
    // The boundary of headingStandsVertical (Issue #241
    // re-review, optional): a short-value column narrowed to
    // just under the shared floor stands its heading up, and
    // at the floor exactly the heading lies down again — the
    // same boundary a resize crosses in the browser.
    const at79 = viewWith([
      column("col-lunch", "daily_item", 1, { itemDefinitionId: "item-lunch", widthHint: 79 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(at79)} />);
    expect(document.querySelector("thead th .v-head")?.textContent).toBe("給食");
    cleanup();
    const at80 = viewWith([
      column("col-lunch", "daily_item", 1, { itemDefinitionId: "item-lunch", widthHint: 80 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(at80)} />);
    expect(document.querySelector("thead th .v-head")).toBeNull();
    expect(document.querySelectorAll("thead th")[1]?.textContent).toContain("給食");
  });

  it("holds an event column at its floor against a stored narrow width, vertical or not", () => {
    const view = viewWith([
      column("col-events", "event_category", 1, { widthHint: 24, verticalWriting: true }),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch", widthHint: 30 }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const cols = document.querySelectorAll("colgroup col");
    // The event column stands at its 150 floor (the view
    // shows times), not at the stored 24.
    expect((cols[1] as HTMLElement).style.width).toBe("150px");
    expect((cols[2] as HTMLElement).style.width).toBe("30px");
  });
});

describe("free text in vertical writing (Issue #241 review)", () => {
  it("keeps a prose value's own ／ in one strip, unsplit", () => {
    const noteBootstrap: BootstrapData = {
      ...bootstrap,
      itemDefinitions: [
        ...bootstrap.itemDefinitions,
        {
          id: "item-note",
          key: "note",
          name: "連絡",
          valueType: "text",
          targetGroupId: null,
          targetPlatformAxis: null,
          granularity: "day",
          defaultVisibility: "staff_only",
          sort: 3,
          options: [],
        },
      ],
    };
    const noteDay: RangeDayData = {
      ...day,
      dailyValues: [
        {
          id: "dv-note",
          date: "2026-11-16",
          itemDefinitionId: "item-note",
          targetId: null,
          targetRef: null,
          slot: "day",
          valueText: "保護者／職員",
          valueTime: null,
          valueTimeEnd: null,
          valueNumber: null,
          valueBoolean: null,
          valuePersonId: null,
          textColor: null,
          bold: false,
          valueOptionId: null,
        },
      ],
    };
    const view = viewWith([
      column("col-note", "daily_item", 1, { itemDefinitionId: "item-note", verticalWriting: true }),
    ]);
    render(<RowsTable bootstrap={noteBootstrap} range={{ ...rangeOf(view), days: [noteDay] }} />);
    const cell = document.querySelector("td.col-vertical") as HTMLElement;
    expect(cell).not.toBeNull();
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    // One strip, the prose whole: the ／ inside it is the
    // sentence's own, not a part boundary.
    expect(strips).toEqual(["保護者／職員"]);
  });
});

describe("an unsized column the fixed layout narrows (Issue #241 re-review)", () => {
  it("stands the rows table's unsized short-value column's heading upright at its distributed width", () => {
    const view = viewWith([
      column("col-events", "event_category", 1, { widthHint: 200 }),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" }),
    ]);
    render(<RowsTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const table = document.querySelector(".rows-table") as HTMLElement;
    const cols = table.querySelectorAll("colgroup col");
    // The unsized lunch column stands at its 24px floor in
    // this DOM (no measured wrapper width): the distributed
    // width, not the stored null, is what the heading is
    // judged by, so the heading stands upright — a horizontal
    // heading under its nowrap could not fit the column.
    expect((cols[2] as HTMLElement).style.width).toBe("24px");
    const heads = table.querySelectorAll("thead th");
    expect(heads[2]?.querySelector(".v-head")?.textContent).toBe("給食");
    expect(heads[1]?.querySelector(".v-head")).toBeNull();
    // The value itself stays horizontal.
    const lunchCell = table.querySelectorAll("tbody td")[1] as HTMLElement;
    expect(lunchCell.querySelector(".v-strip")).toBeNull();
    expect(lunchCell.textContent).toBe("○");
  });

  it("stands the year table's unsized short-value column's heading upright too", () => {
    const view = viewWith([
      column("col-events", "event_category", 1, { widthHint: 200 }),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" }),
      column("col-duty", "duty", 3, { dutyDefinitionId: "duty-day" }),
    ]);
    render(<YearTable bootstrap={bootstrap} range={rangeOf(view)} />);
    const vHeads = [...document.querySelectorAll("thead th .v-head")].map((h) => h.textContent);
    // Twelve blocks, one lunch heading each, all upright at
    // the distributed 24px; the duty column stands at the
    // shared floor of 80, so its heading stays horizontal.
    expect(vHeads).toEqual(Array.from({ length: 12 }, () => "給食"));
  });

  it("stands the day detail's unsized short-value column's heading upright too", () => {
    const view = viewWith([
      column("col-events", "event_category", 1, { widthHint: 200 }),
      column("col-lunch", "daily_item", 2, { itemDefinitionId: "item-lunch" }),
    ]);
    render(<DayDetail bootstrap={bootstrap} range={rangeOf(view)} day={day} onClose={() => {}} />);
    const head = document.querySelector("thead th .v-head") as HTMLElement;
    expect(head).not.toBeNull();
    expect(head.textContent).toBe("給食");
  });
});

describe("editing a narrow column (Issue #241 re-review)", () => {
  const editableBootstrap: BootstrapData = {
    ...bootstrap,
    permissions: [...bootstrap.permissions, "daily.write"],
  };

  function narrowEditor() {
    const setDailyValue = vi.fn(async () => ({}));
    const deleteDailyValue = vi.fn(async () => ({ deleted: true as const }));
    const api = { ...createDevApi(), setDailyValue, deleteDailyValue } as unknown as ScheduleApi;
    const onSaved = vi.fn();
    const editor: CellEditorContext = { api, onSaved, onUnauthorizedError: () => undefined };
    return { editor, onSaved, setDailyValue };
  }

  it("opens a 24px choice column's editor in its cell, the chosen button holding the value, and saves a change", async () => {
    const { editor, onSaved, setDailyValue } = narrowEditor();
    const view = viewWith([
      column("col-lunch", "daily_item", 1, { itemDefinitionId: "item-lunch", widthHint: 24 }),
    ]);
    render(<RowsTable bootstrap={editableBootstrap} range={rangeOf(view)} editor={editor} />);
    fireEvent.click(document.querySelector("tbody td") as HTMLElement);
    const active = document.querySelector("td.col-narrow.cell-active") as HTMLElement;
    expect(active).not.toBeNull();
    // The editor stands in the cell under the class the theme
    // floats as a card; 給食's few choices are buttons there
    // (Issue #319), the day's value the pressed one.
    const buttons = active.querySelector(".daily-cell .daily-choice-buttons") as HTMLElement;
    expect(buttons).not.toBeNull();
    expect(active.querySelector(".daily-cell select")).toBeNull();
    expect(
      [...buttons.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent),
    ).toEqual(["○"]);
    fireEvent.click(
      [...buttons.querySelectorAll("button")].find((b) => b.textContent === "×") as HTMLElement,
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(setDailyValue).toHaveBeenCalledWith(
      expect.objectContaining({ itemDefinitionId: "item-lunch", value: "no" }),
    );
  });

  it("opens a vertical target column's editor with the target names beside their controls", () => {
    const { editor } = narrowEditor();
    const view = viewWith([
      column("col-bus", "daily_item", 1, {
        itemDefinitionId: "item-bus",
        verticalWriting: true,
        widthHint: 24,
      }),
    ]);
    render(<RowsTable bootstrap={editableBootstrap} range={rangeOf(view)} editor={editor} />);
    fireEvent.click(document.querySelector("tbody td") as HTMLElement);
    const active = document.querySelector("td.col-narrow.cell-active") as HTMLElement;
    expect(active).not.toBeNull();
    // Both targets' names stand inside the editor card, each
    // beside its own control — not spilling over the next
    // cell, as the unwrapped name did at 24px.
    const names = [...active.querySelectorAll(".daily-cell .daily-target-name")].map(
      (n) => n.textContent,
    );
    expect(names).toEqual(["基本（全校一律）", "①便", "②便"]);
    const rows = active.querySelectorAll(".daily-editor-row");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(1);
      expect(row.querySelector(".daily-style-toggle")).toHaveAttribute("aria-expanded", "false");
    }
  });
});

describe("a duty column narrowed without vertical writing (Issue #384)", () => {
  const rangeAt = (widthHint: number) =>
    rangeOf(viewWith([column("col-duty", "duty", 1, { dutyDefinitionId: "duty-day", widthHint })]));
  const draws: [string, (range: RangeData) => void][] = [
    ["rows table", (range) => void render(<RowsTable bootstrap={bootstrap} range={range} />)],
    [
      "year table",
      (range) => void render(<YearTable bootstrap={bootstrap} range={{ ...range, days: [day] }} />),
    ],
    [
      "day detail",
      (range) =>
        void render(<DayDetail bootstrap={bootstrap} range={range} day={day} onClose={() => {}} />),
    ],
  ];

  it.each(draws)("stands the names and the heading upright under 80px: %s", (_, draw) => {
    draw(rangeAt(79));
    const cell = document.querySelector("td.col-vertical.col-narrow") as HTMLElement;
    const strips = [...cell.querySelectorAll(".v-strip")].map((s) => s.textContent);
    expect(strips).toEqual(["松本", "山田"]);
    expect(document.querySelector("th.col-vertical.col-narrow .v-head")?.textContent).toBe("日番");
  });

  it.each(draws)("keeps the horizontal lines and the usual padding at 80px: %s", (_, draw) => {
    draw(rangeAt(80));
    expect(document.querySelector(".v-strip, .v-head, .col-vertical, .col-narrow")).toBeNull();
    const lines = [...document.querySelectorAll(".duty-line")].map((l) => l.textContent);
    expect(lines).toEqual(["午前 山田", "午後 松本"]);
  });

  it("keeps the overlap warning in its holder's strip, the pair tight at 24px", () => {
    const range = rangeAt(24);
    range.conflicts = [
      {
        kind: "absence",
        date: "2026-11-16",
        slot: "pm",
        dutyDefinitionId: "duty-day",
        assignmentId: "da-pm",
        absenceKind: "business_trip",
        certainty: "confirmed",
      },
    ] as unknown as RangeData["conflicts"];
    render(<RowsTable bootstrap={bootstrap} range={range} />);
    expect(document.querySelector("td .cell-vertical-tight")).not.toBeNull();
    const strips = [...document.querySelectorAll("td .v-strip")].map((s) => s.textContent);
    expect(strips[0]).toMatch(/^松本 ⚠ .*と重なっています$/);
    expect(strips[1]).toBe("山田");
  });
});

describe("the settings screen's vertical toggle (Issue #241)", () => {
  it("turns a column's vertical writing on and saves it with the view", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));

    const toggle = inPage.getByLabelText("日番を縦書きで表示する") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(async () => {
      const boot = await api.getBootstrap();
      const view = boot.views.find((v) => v.id === "view-month-staff");
      const duty = view?.columns.find((c) => c.sourceKind === "duty");
      expect(duty?.verticalWriting).toBe(true);
    });
  }, 20000);
});
