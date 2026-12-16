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
    dutyWarnings: [],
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

describe("entry lines in the issued document (Issue #191)", () => {
  const timedDay = () => {
    const d = day("2026-11-16");
    d.events = [
      {
        id: "ev-range",
        kind: "event",
        title: "保護者来校",
        time: { kind: "clock", startsAt: "09:00", endsAt: "10:00" },
      },
      {
        id: "ev-start",
        kind: "event",
        title: "職員会議",
        time: { kind: "clock", startsAt: "16:00" },
      },
      {
        id: "ev-half",
        kind: "event",
        title: "午前参観",
        time: { kind: "half_day", half: "am" },
      },
    ] as never;
    return d;
  };

  const docInput = (showEventTime: boolean | undefined): RenderPublicationInput => {
    const base = input("month_rows", [timedDay()]);
    base.range.view = {
      ...base.range.view,
      columns: [
        {
          id: "col-events",
          sourceKind: "event_category",
          itemDefinitionId: null,
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: false,
          widthHint: null,
          sort: 1,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    if (showEventTime !== undefined) {
      (base.context as { showEventTime?: boolean }).showEventTime = showEventTime;
    }
    return base;
  };

  it("writes a start-only time with the wave dash, in the fixed time column", () => {
    const html = renderPublicationDocument(docInput(undefined));
    // A range's time is two boxes — the start with its wave
    // dash, and the end (Issue #212) — with no characters
    // between them, so the printed text is the time as it was.
    expect(html).toContain(
      '<span class="entry-time"><span class="entry-time-start">09:00〜</span><span class="entry-time-end">10:00</span></span>',
    );
    expect(html).toContain(
      '<span class="entry-time"><span class="entry-time-start">16:00〜</span></span>',
    );
    expect(html).toContain(
      '<span class="entry-time"><span class="entry-time-start">午前</span></span>',
    );
    // The column's width is in the document's own stylesheet,
    // so the printed page lines the titles up the same way.
    expect(html).toMatch(/\.entry-time\s*\{[^}]*width\s*:/);
  });

  // Issue #212: the printed page follows the screens — a title
  // never drops under its time. The two-line switch cannot read
  // the cell on paper, so the renderer decides it from the
  // column's width on the page (its widthHint, or its share of
  // the printable width) and marks the line entry-narrow; the
  // document's stylesheet stacks the time inside such a line.
  // A CSS container query was tried first and removed in
  // review: its size containment crushed the column here too.
  it("keeps titles on their time's side, and stacks the time in a narrow column", () => {
    const html = renderPublicationDocument(docInput(undefined));
    expect(html).toContain('<div class="entry-line">');
    expect(html).not.toContain("container-type");
    expect(html).not.toContain("@container");
    expect(html).toMatch(/\.entry-timed\s*\{[^}]*flex-wrap:\s*nowrap/);
    expect(html).toMatch(/\.entry-title\s*\{[^}]*min-width:\s*4em/);
    expect(html).toMatch(/\.entry-title\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(html).toMatch(/\.entry-narrow \.entry-time\s*\{[^}]*width\s*:\s*64px/);
    expect(html).toMatch(/\.entry-narrow \.entry-time-end\s*\{[^}]*display\s*:\s*block/);
    // The one wide event column of this document (A4 landscape,
    // nothing else beside the date) keeps the one-line form.
    expect(html).not.toContain('class="entry-line entry-narrow"');

    // The same column with a narrow widthHint is decided at
    // render time: every line of the column is marked.
    const narrow = docInput(undefined);
    (narrow.range.view.columns[0] as { widthHint: number | null }).widthHint = 120;
    const narrowHtml = renderPublicationDocument(narrow);
    expect(narrowHtml).toContain('<div class="entry-line entry-narrow">');
    expect(narrowHtml).not.toContain('<div class="entry-line">');
  });

  // Issue #214: the printed page carries the same floor as the
  // screens — the title keeps at least four characters of room,
  // so a narrow column on paper never squeezes it to one
  // character per line either.
  it("gives the title the same four-character floor as the screens", () => {
    const html = renderPublicationDocument(docInput(undefined));
    expect(html).toMatch(/\.entry-title\s*\{[^}]*min-width:\s*4em/);
    expect(html).toMatch(/\.entry-title\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("prints no times when the view hides them, and keeps the titles", () => {
    const html = renderPublicationDocument(docInput(false));
    expect(html).toContain("保護者来校");
    expect(html).toContain("職員会議");
    expect(html).not.toContain("09:00");
    expect(html).not.toContain("16:00〜");
    expect(html).not.toContain('<span class="entry-time">');
  });
});
