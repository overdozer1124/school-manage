import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CalendarGrid } from "../src/CalendarGrid";
import { PeriodNav, pickerPanelPosition, type PeriodNavContext } from "../src/PeriodNav";
import { RowsTable } from "../src/RowsTable";
import { TwoColumnTable } from "../src/TwoColumnTable";
import type {
  BootstrapData,
  RangeData,
  RangeDayData,
  ViewColumnData,
  ViewDefinitionData,
} from "../src/types";

afterEach(cleanup);

/**
 * The period move in the tables' heads (Issue #242), with
 * the school-year move folded in (Issue #252): 「◀ 2026年度
 * 12月 ▶」 at the head's left end steps by the view's
 * period; the period word opens the school year's twelve
 * months, and the year word opens the school years from the
 * oldest recorded one on. A table without the context (the
 * public screen) keeps the plain 「日」.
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

function viewWith(
  layout: ViewDefinitionData["layout"],
  columns: ViewColumnData[],
): ViewDefinitionData {
  return {
    id: "view-month-staff",
    name: "職員用月表",
    layout,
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
  permissions: ["view.read"],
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

function dayOf(date: string): RangeDayData {
  return {
    date,
    day: {
      date,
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
}

function rangeOf(view: ViewDefinitionData, days: RangeDayData[]): RangeData {
  return {
    view,
    from: days[0]?.date ?? "2026-12-01",
    to: days[days.length - 1]?.date ?? "2026-12-01",
    days,
    undecided: [],
    eventValues: [],
    conflicts: [],
    monthNotes: [],
  };
}

function monthNav(partial: Partial<PeriodNavContext> = {}): PeriodNavContext {
  return {
    label: "12月",
    yearWord: "2026年度",
    stepUnit: "月",
    picker: "months",
    schoolYear: 2026,
    currentMonth: "2026-12",
    years: { from: 2024, to: 2027 },
    onStep: vi.fn(),
    onPickMonth: vi.fn(),
    onPickYear: vi.fn(),
    onToday: vi.fn(),
    ...partial,
  };
}

const monthColumns = [column("col-events", "event_category", 1)];

describe("the rows table's head (Issues #242 / #252)", () => {
  it("carries 「◀ 2026年度 12月 ▶」 in the dated cell, not the plain 「日」", () => {
    const nav = monthNav();
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewWith("month_rows", monthColumns), [dayOf("2026-12-01")])}
        periodNav={nav}
      />,
    );
    const head = document.querySelector("th.date-col") as HTMLElement;
    expect(within(head).getByRole("button", { name: "前の月" })).toBeTruthy();
    expect(within(head).getByRole("button", { name: "次の月" })).toBeTruthy();
    expect(within(head).getByRole("button", { name: "12月、表示する月を選ぶ" })).toHaveTextContent(
      "12月",
    );
    // The school-year word stands as its own button (Issue
    // #252 論点1).
    expect(
      within(head).getByRole("button", { name: "2026年度、表示する年度を選ぶ" }),
    ).toHaveTextContent("2026年度");
    expect(head.textContent).not.toMatch(/^日$/);
    fireEvent.click(within(head).getByRole("button", { name: "次の月" }));
    expect(nav.onStep).toHaveBeenCalledWith(1);
    fireEvent.click(within(head).getByRole("button", { name: "前の月" }));
    expect(nav.onStep).toHaveBeenCalledWith(-1);
  });

  it("keeps the plain 「日」 without the context (the public screen's table)", () => {
    render(
      <RowsTable
        bootstrap={bootstrap}
        range={rangeOf(viewWith("month_rows", monthColumns), [dayOf("2026-12-01")])}
      />,
    );
    const head = document.querySelector("th.date-col") as HTMLElement;
    expect(head).toHaveTextContent("日");
    expect(within(head).queryByRole("button")).toBeNull();
  });
});

describe("the month list (Issue #242 論点2)", () => {
  it("opens a school year's twelve months, April to March, the shown month marked", () => {
    const nav = monthNav();
    render(<PeriodNav nav={nav} />);
    fireEvent.click(screen.getByRole("button", { name: "12月、表示する月を選ぶ" }));
    const list = screen.getByRole("group", { name: "表示する月を選ぶ" });
    const picks = within(list).getAllByRole("button");
    // The twelve months alone, April first: another year's
    // month is reached through the year word, not by stepping
    // inside this list (Issue #252 論点1).
    expect(picks.map((b) => b.textContent)).toEqual([
      "4月",
      "5月",
      "6月",
      "7月",
      "8月",
      "9月",
      "10月",
      "11月",
      "12月",
      "1月",
      "2月",
      "3月",
    ]);
    expect(list).toHaveTextContent("2026年度");
    expect(within(list).getByRole("button", { name: "12月" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // A January pick is the next calendar year's: the school
    // year's own months, not this December's neighbours.
    fireEvent.click(within(list).getByRole("button", { name: "1月" }));
    expect(nav.onPickMonth).toHaveBeenCalledWith(2027, 1);
    expect(screen.queryByRole("group", { name: "表示する月を選ぶ" })).toBeNull();
  });

  it("opens the year list from the year word, over the recorded years' range", () => {
    const nav = monthNav();
    render(<PeriodNav nav={nav} />);
    fireEvent.click(screen.getByRole("button", { name: "2026年度、表示する年度を選ぶ" }));
    const list = screen.getByRole("group", { name: "表示する年度を選ぶ" });
    // The context's range stands as the list: the oldest year
    // with records through the year after the current one
    // (Issue #252 論点3).
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["2024年度", "2025年度", "2026年度", "2027年度"]);
    expect(within(list).getByRole("button", { name: "2026年度" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    fireEvent.click(within(list).getByRole("button", { name: "2025年度" }));
    expect(nav.onPickYear).toHaveBeenCalledWith(2025);
    expect(screen.queryByRole("group", { name: "表示する年度を選ぶ" })).toBeNull();
  });

  it("closes on Escape", () => {
    render(<PeriodNav nav={monthNav()} />);
    fireEvent.click(screen.getByRole("button", { name: "12月、表示する月を選ぶ" }));
    expect(screen.getByRole("group", { name: "表示する月を選ぶ" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "表示する月を選ぶ" })).toBeNull();
  });

  it("gives the focus back to its button on Escape and on a pick", () => {
    render(<PeriodNav nav={monthNav()} />);
    const toggle = screen.getByRole("button", { name: "12月、表示する月を選ぶ" });
    toggle.focus();
    fireEvent.click(toggle);
    const list = screen.getByRole("group", { name: "表示する月を選ぶ" });
    // Escape from inside the list: the list alone closes,
    // and the focus stands on the button that opened it.
    fireEvent.keyDown(within(list).getByRole("button", { name: "4月" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "表示する月を選ぶ" })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    // A pick closes the list the same way: the pressed
    // button unmounts with the panel, so the focus returns
    // to the toggle instead of falling to the page.
    fireEvent.click(toggle);
    fireEvent.click(
      within(screen.getByRole("group", { name: "表示する月を選ぶ" })).getByRole("button", {
        name: "5月",
      }),
    );
    expect(screen.queryByRole("group", { name: "表示する月を選ぶ" })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("moves the focus into the list as it opens, onto the current month", () => {
    render(<PeriodNav nav={monthNav()} />);
    const toggle = screen.getByRole("button", { name: "12月、表示する月を選ぶ" });
    toggle.focus();
    fireEvent.click(toggle);
    const list = screen.getByRole("group", { name: "表示する月を選ぶ" });
    // The panel stands at the document root, past the end of
    // the tab order: without the move, Tab from the toggle
    // walks on down the page and the keyboard never reaches
    // the list (Issue #242 review).
    expect(document.activeElement).toBe(within(list).getByRole("button", { name: "12月" }));
  });
});

describe("the list's place on the screen (Issue #252 review)", () => {
  it("stands where it opened, inside the screen", () => {
    expect(
      pickerPanelPosition(
        { top: 100, left: 40 },
        { width: 242, height: 190 },
        { top: 72 },
        {
          width: 1024,
          height: 768,
        },
      ),
    ).toEqual({ top: 100, left: 40 });
  });

  it("slides left when it would run past the right edge", () => {
    // A 320px screen and a button at left 100: the month
    // list's right end would leave the screen.
    expect(
      pickerPanelPosition(
        { top: 100, left: 100 },
        { width: 242, height: 190 },
        { top: 72 },
        {
          width: 320,
          height: 568,
        },
      ),
    ).toEqual({ top: 100, left: 70 });
  });

  it("opens above its button when the bottom has no room and above does", () => {
    expect(
      pickerPanelPosition(
        { top: 720, left: 40 },
        { width: 242, height: 190 },
        { top: 692 },
        {
          width: 1024,
          height: 768,
        },
      ),
    ).toEqual({ top: 498, left: 40 });
  });

  it("sits against the bottom margin when above has no room either", () => {
    expect(
      pickerPanelPosition(
        { top: 300, left: 40 },
        { width: 242, height: 500 },
        { top: 272 },
        {
          width: 1024,
          height: 400,
        },
      ),
    ).toEqual({ top: 8, left: 40 });
  });
});

describe("the year list (Issues #242 / #252)", () => {
  it("opens the offered school years on a year-shaped table and picks one", () => {
    const nav = monthNav({
      label: "2026年度",
      yearWord: null,
      stepUnit: "年度",
      picker: "years",
      currentMonth: null,
    });
    render(<PeriodNav nav={nav} />);
    expect(screen.getByRole("button", { name: "前の年度" })).toBeTruthy();
    // No second year word: the period word is the year itself.
    expect(screen.getAllByRole("button", { name: "2026年度、表示する年度を選ぶ" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "2026年度、表示する年度を選ぶ" }));
    const list = screen.getByRole("group", { name: "表示する年度を選ぶ" });
    expect(within(list).getByRole("button", { name: "2026年度" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    fireEvent.click(within(list).getByRole("button", { name: "2027年度" }));
    expect(nav.onPickYear).toHaveBeenCalledWith(2027);
  });

  it("carries ［今日］ in the sidebar's form only, and it returns to today", () => {
    const nav = monthNav();
    const { rerender } = render(<PeriodNav nav={nav} />);
    expect(screen.queryByRole("button", { name: "今日" })).toBeNull();
    rerender(<PeriodNav nav={nav} side />);
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(nav.onToday).toHaveBeenCalledTimes(1);
  });
});

describe("the headless tables' bars (Issue #242 論点4)", () => {
  it("stands the calendar grid's move in a bar above the grid", () => {
    const days = [
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ].map(dayOf);
    render(
      <CalendarGrid
        bootstrap={bootstrap}
        range={rangeOf(viewWith("calendar_grid", monthColumns), days)}
        anchor="2026-12-15"
        periodNav={monthNav()}
      />,
    );
    const bar = document.querySelector(".period-head-bar") as HTMLElement;
    expect(bar).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "12月、表示する月を選ぶ" })).toHaveTextContent(
      "12月",
    );
  });

  it("stands the two-column table's move once, above both halves", () => {
    const days = [dayOf("2026-12-01"), dayOf("2026-12-02")];
    render(
      <TwoColumnTable
        bootstrap={bootstrap}
        range={rangeOf(viewWith("two_column", monthColumns), days)}
        periodNav={monthNav()}
      />,
    );
    expect(screen.getAllByRole("button", { name: "12月、表示する月を選ぶ" })).toHaveLength(1);
    // The halves' own heads keep the plain 「日」.
    for (const head of document.querySelectorAll("th.date-col")) {
      expect(head).toHaveTextContent("日");
    }
  });
});
