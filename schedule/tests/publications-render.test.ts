import { describe, expect, it } from "vitest";
import type { ViewDefinitionWithColumns } from "../src/db/views.js";
import {
  renderPublicationDocument,
  type RenderPublicationInput,
} from "../src/publications/render.js";
import type { RangeDay, RangeResult } from "../src/range/types.js";

// The issued document's date column (Issue #196): the day number
// and the weekday stand side by side with one space and no
// brackets — "16 月", "1 日" — the same writing as the screens, so
// a printed copy reads the same way.

function day(date: string): RangeDay {
  return {
    date,
    day: {},
    holidays: [],
    events: [],
    absences: [],
    entryOrder: [],
    dailyValues: [],
    dutyAssignments: [],
  };
}

function input(layout: string, days: RangeDay[]): RenderPublicationInput {
  const view = {
    id: "view-1",
    name: "職員用月表",
    layout,
    layoutParams: {},
    columns: [],
  } as unknown as ViewDefinitionWithColumns;
  const range: RangeResult = {
    view,
    from: days[0]?.date ?? "2026-11-01",
    to: days[days.length - 1]?.date ?? "2026-11-30",
    days,
    undecided: [],
    eventValues: [],
    conflicts: [],
    monthNotes: [],
  };
  return {
    schoolName: "テスト校",
    viewName: "職員用月表",
    targetMonth: "2026-11",
    versionLabel: "第1版",
    publishedAt: new Date("2026-11-15T00:00:00+09:00"),
    range,
    printSettings: { paper: "A4", orientation: "landscape", marginMm: 10, fontScale: "medium" },
    context: {
      itemDefinitions: [],
      targetGroups: [],
      kindTemplates: [],
      dutyDefinitions: [],
      absenceSubdivisions: [],
      staff: [],
      grades: [],
      dayPatterns: [],
    },
  };
}

describe("renderPublicationDocument: the date column (Issue #196)", () => {
  it("writes the day number and the weekday with no brackets in the rows table", () => {
    const html = renderPublicationDocument(
      input("month_rows", [day("2026-11-01"), day("2026-11-16")]),
    );
    // 2026-11-01 is a Sunday; 2026-11-16 is a Monday.
    expect(html).toContain('<span class="date-num">1</span> <span class="date-weekday">日</span>');
    expect(html).toContain('<span class="date-num">16</span> <span class="date-weekday">月</span>');
    expect(html).not.toContain('date-weekday">（');
  });

  it("writes the same form in the year table", () => {
    const html = renderPublicationDocument(
      input("year_columns", [day("2026-04-01"), day("2026-11-16")]),
    );
    // 2026-04-01 is a Wednesday.
    expect(html).toContain('<span class="date-num">1</span> <span class="date-weekday">水</span>');
    expect(html).toContain('<span class="date-num">16</span> <span class="date-weekday">月</span>');
    expect(html).not.toContain('date-weekday">（');
  });
});
