import { describe, expect, it } from "vitest";
import type { ViewDefinitionWithColumns } from "../src/db/views.js";
import {
  calendarDayText,
  renderPublicationDocument,
  type PrintContext,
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
      leaveSlots: [],
      roles: [],
      roleAssignments: [],
      locations: [],
      staff: [],
      grades: [],
      dayPatterns: [],
    },
  };
}

describe("calendarDayText: a provisional entry's line (Issue #200)", () => {
  const ctx = {
    itemDefinitions: [],
    targetGroups: [],
    kindTemplates: [
      {
        id: "tpl-business-trip",
        schoolId: "school-1",
        key: "business_trip",
        name: "出張",
        subjectKind: "absence",
        kindCode: "business_trip",
        personLabel: "出張者",
        displaySource: "person_title",
        steps: [{ kind: "person" }, { kind: "purpose" }, { kind: "location" }, { kind: "time" }],
        itemDefinitionIds: [],
        sort: 2,
      },
    ],
    dutyDefinitions: [],
    absenceSubdivisions: [],
    locations: [{ id: "loc-hall", name: "市民会館" }],
    staff: [],
    grades: [],
    dayPatterns: [],
  } as unknown as PrintContext;

  const provisional = {
    id: "ev-provisional",
    kind: "other",
    kindLabel: "出張",
    title: "山田太郎（出張）",
    purpose: "県教委研修",
    locationId: null,
    locationText: "県庁",
    time: null,
    assignees: [{ kind: "free_text", name: "山田太郎", role: "出張者" }],
  };

  it("reads name, purpose and place, the way the screen does", () => {
    const d = day("2026-11-16");
    d.events = [provisional as never];
    expect(calendarDayText(d, [], ctx)).toContain("山田太郎 県教委研修（県庁）");
  });

  it("resolves a master location by name, and a purpose-less entry is the name alone", () => {
    const d = day("2026-11-16");
    d.events = [{ ...provisional, locationId: "loc-hall", locationText: null } as never];
    expect(calendarDayText(d, [], ctx)).toContain("山田太郎 県教委研修（市民会館）");
    const bare = day("2026-11-16");
    bare.events = [{ ...provisional, purpose: null, locationText: null } as never];
    expect(calendarDayText(bare, [], ctx)).toContain("山田太郎");
    expect(calendarDayText(bare, [], ctx)).not.toContain("県教委研修");
  });
});

describe("calendarDayText: a leave taken by slots (Issue #202)", () => {
  const ctx = {
    itemDefinitions: [],
    targetGroups: [],
    kindTemplates: [
      {
        id: "tpl-leave",
        key: "leave",
        name: "休暇",
        subjectKind: "absence",
        kindCode: "leave",
        personLabel: "取得者",
        displaySource: "person",
        steps: [{ kind: "person" }, { kind: "subdivision" }, { kind: "time" }],
        itemDefinitionIds: [],
        sort: 1,
      },
    ],
    dutyDefinitions: [],
    absenceSubdivisions: [{ code: "leave", key: "annual", label: "年休" }],
    leaveSlots: [
      { id: "s2", name: "年休②", mark: "②", startsAt: "13:25", endsAt: "16:00", sortOrder: 20 },
      { id: "s3", name: "年休③", mark: "③", startsAt: "16:15", endsAt: "16:40", sortOrder: 30 },
    ],
    locations: [],
    staff: [{ id: "staff-1", name: "山田太郎" }],
    grades: [],
    dayPatterns: [],
  } as unknown as PrintContext;

  const leaveBySlots = {
    id: "abs-1",
    staffId: "staff-1",
    kind: "leave",
    subdivisionKey: "annual",
    purpose: null,
    time: {
      kind: "leave_slots",
      slotIds: ["s2", "s3"],
      hoursBefore: 1,
      hoursAfter: null,
      startsBefore: null,
      startsAfter: null,
    },
  };

  it("reads the name and the composed slots text, without brackets", () => {
    const d = day("2026-11-16");
    d.absences = [leaveBySlots as never];
    expect(calendarDayText(d, [], ctx)).toContain("山田太郎 1h＋年休②③");
  });

  it("a reader who may not see the classification gets the generic word, marks unchanged", () => {
    const d = day("2026-11-16");
    const restricted = {
      id: leaveBySlots.id,
      staffId: leaveBySlots.staffId,
      kind: leaveBySlots.kind,
      purpose: leaveBySlots.purpose,
      time: leaveBySlots.time,
    };
    d.absences = [restricted as never];
    expect(calendarDayText(d, [], ctx)).toContain("山田太郎 1h＋休暇②③");
  });
});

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
