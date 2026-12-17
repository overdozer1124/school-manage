import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RowsTable } from "../src/RowsTable";
import type {
  BootstrapData,
  RangeData,
  RangeDayData,
  ViewColumnData,
  ViewDefinitionData,
} from "../src/types";

afterEach(cleanup);

// The read-only rows table (Issue #217 review): a table with no
// editor — the public screen, and the day detail the calendar
// opens read-only — draws its event column from the same
// narrowing the entry cells apply (cells' eventColumnEvents):
// the day's plain events only. Provisional entries (a trip or a
// leave typed before its person is settled) and an event whose
// kind a sibling column claims (a deadline, where the view
// carries a 〆切 column) never stand in the event column, in any
// view — before the fix this path printed the day's events
// unfiltered (eventCellLines over day.events as returned).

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

const staffView: ViewDefinitionData = {
  id: "view-month-staff",
  name: "職員用月表",
  layout: "month_rows",
  layoutParams: null,
  audience: "staff",
  periodScope: "month",
  printSettings: null,
  isArchived: false,
  columns: [
    column("col-events", "event_category", 1),
    column("col-movement", "daily_item", 2, { itemDefinitionId: "item-staff-movement" }),
    column("col-leave", "daily_item", 3, { itemDefinitionId: "item-leave" }),
    column("col-deadline", "daily_item", 4, { itemDefinitionId: "item-deadline" }),
  ],
};

function item(id: string, key: string, name: string, sort: number) {
  return {
    id,
    key,
    name,
    valueType: "event_list",
    targetGroupId: null,
    targetPlatformAxis: null,
    granularity: "day",
    defaultVisibility: "staff_only",
    sort,
    options: [],
  };
}

function template(
  id: string,
  key: string,
  name: string,
  subjectKind: "event" | "absence",
  kindCode: string,
  sort: number,
) {
  return {
    id,
    key,
    name,
    subjectKind,
    kindCode,
    personLabel: "担当者",
    displaySource: "title" as const,
    steps: [{ kind: "person" }, { kind: "time" }],
    itemDefinitionIds: [],
    sort,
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
  views: [staffView],
  itemDefinitions: [
    item("item-staff-movement", "staff_movement", "職員動静", 1),
    item("item-leave", "leave", "休暇", 2),
    item("item-deadline", "deadline", "〆切", 3),
  ],
  targetGroups: [],
  kindTemplates: [
    template("tpl-event", "event", "行事", "event", "event", 1),
    template("tpl-deadline", "deadline", "〆切", "event", "deadline", 2),
    template("tpl-trip", "business_trip", "出張", "absence", "business_trip", 3),
    template("tpl-leave", "leave", "休暇", "absence", "leave", 4),
  ],
  dutyDefinitions: [],
  locations: [],
  absenceSubdivisions: [],
  leaveSlots: [],
  inputOpener: "popover",
  masters: { staff: [], grades: [], dayPatterns: [] },
};

function event(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "ev-x",
    kind: "event",
    kindLabel: null,
    title: "",
    datePrecision: "day",
    startsOn: "2026-11-16",
    endsOn: "2026-11-16",
    time: null,
    certainty: "confirmed",
    visibility: "staff_only",
    assignees: [],
    ...extra,
  };
}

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
  events: [
    event({ id: "ev-1", title: "運動会" }),
    event({ id: "ev-2", kind: "deadline", title: "原稿〆切" }),
    event({
      id: "ev-3",
      kind: "other",
      kindLabel: "出張",
      title: "田中先生（出張）",
      certainty: "tentative",
      assignees: [{ kind: "free_text", name: "田中先生", role: "担当者" }],
    }),
    event({
      id: "ev-4",
      kind: "other",
      kindLabel: "休暇",
      title: "佐藤先生（休暇）",
      certainty: "tentative",
      assignees: [{ kind: "free_text", name: "佐藤先生", role: "担当者" }],
    }),
  ],
  absences: [],
  entryOrder: [],
  dailyValues: [],
  dutyAssignments: [],
};

const range: RangeData = {
  view: staffView,
  from: "2026-11-16",
  to: "2026-11-16",
  days: [day],
  undecided: [],
  eventValues: [],
  conflicts: [],
  monthNotes: [],
};

describe("the read-only event column (Issue #217)", () => {
  it("shows the day's plain events only: no provisionals, no claimed deadlines", () => {
    render(<RowsTable bootstrap={bootstrap} range={range} />);
    const row = document.querySelector('tbody tr[data-date="2026-11-16"]');
    expect(row).not.toBeNull();
    // The row's first cell is the date; the second is the event
    // column (the view's first column).
    const eventCell = row?.children[1];
    expect(eventCell).toHaveTextContent("運動会");
    expect(eventCell).not.toHaveTextContent("原稿〆切");
    expect(eventCell).not.toHaveTextContent("田中先生");
    expect(eventCell).not.toHaveTextContent("佐藤先生");
  });
});
