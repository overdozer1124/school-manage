import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ViewDefinitionWithColumns } from "../src/db/views.js";
import {
  calendarDayText,
  cellText,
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
      badges: [],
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
    badges: [],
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
    expect(calendarDayText(d, [], ctx)).toContain("12:25〜16:40 山田太郎 1h＋年休②③");
    expect(calendarDayText(d, [], { ...ctx, showEventTime: false })).not.toContain("12:25");
    d.absences = [
      { ...leaveBySlots, time: { kind: "clock", startsAt: "08:10", endsAt: "12:55" } } as never,
    ];
    expect(calendarDayText(d, [], ctx)).toContain("08:10〜12:55 山田太郎（年休）");
    expect(calendarDayText(d, [], { ...ctx, showEventTime: false })).not.toContain("08:10");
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
    expect(calendarDayText(d, [], ctx)).toContain("12:25〜16:40 山田太郎 1h＋休暇②③");
    expect(calendarDayText(d, [], ctx)).not.toContain("年休");
  });
});

describe("renderPublicationDocument: the icon (Issue #385)", () => {
  it("carries the site's icon in the document itself", () => {
    const html = renderPublicationDocument(input("month_rows", [day("2026-11-01")]));
    const uri = /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,([^"]*)">/.exec(
      html,
    )?.[1];
    const file = readFileSync(
      path.join(import.meta.dirname, "../../assets/favicon/favicon.svg"),
      "utf8",
    );
    expect(decodeURIComponent(uri ?? "")).toBe(file.trim());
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

describe("renderPublicationDocument: the weekday and weekend colour switches (Issue #249)", () => {
  // 2026-11-14 is a Saturday, 2026-11-15 a Sunday.
  const doc = (flags: { showWeekday?: boolean; weekendColor?: boolean }) => {
    const base = input("month_rows", [day("2026-11-14"), day("2026-11-15"), day("2026-11-16")]);
    Object.assign(base.context, flags);
    return renderPublicationDocument(base);
  };

  it("prints the weekday and colours the weekend when the view never said", () => {
    const html = doc({});
    expect(html).toContain('<span class="date-num">14</span> <span class="date-weekday">土</span>');
    expect(html).toContain('class="date-cell kind-sat"');
    expect(html).toContain('class="date-cell kind-holiday"');
  });

  it("drops the weekday when the view hides it", () => {
    const html = doc({ showWeekday: false });
    expect(html).toContain('<span class="date-num">14</span><');
    expect(html).not.toContain('class="date-weekday"');
  });

  it("leaves plain Saturdays and Sundays uncoloured when the view turns the colour off", () => {
    const html = doc({ weekendColor: false });
    expect(html).not.toContain('class="date-cell kind-sat"');
    expect(html).not.toContain('class="date-cell kind-holiday"');
    // The Sunday is still a day off.
    expect(html).toContain('<tr class="closed">');
  });
});

describe("renderPublicationDocument: the date's sub-line leaves 休業日 out (Issue #315)", () => {
  const typed = (date: string, dayType: string, extra: Record<string, unknown> = {}): RangeDay => ({
    ...day(date),
    day: { date, dayType, ...extra },
  });

  it("prints no 休業日 under a closed day's date, keeping the closed tint", () => {
    // 2026-11-15 is a Sunday, 2026-11-16 a Monday.
    const html = renderPublicationDocument(
      input("month_rows", [typed("2026-11-15", "closed_day"), typed("2026-11-16", "closed_day")]),
    );
    expect(html).not.toContain('<span class="date-sub">休業日</span>');
    expect(html).not.toMatch(/class="date-sub">[^<]*休業日/);
    expect(html).toContain('<tr class="closed">');
  });

  it("keeps the other day types, the holiday name and the school's own label", () => {
    const holiday: RangeDay = {
      ...typed("2026-11-03", "closed_day", { dayTypeLabel: "創立記念日" }),
      holidays: [{ id: "h1", date: "2026-11-03", name: "文化の日" }],
    };
    const html = renderPublicationDocument(
      input("month_rows", [
        holiday,
        typed("2026-11-04", "event_day"),
        typed("2026-11-05", "exam_day"),
        typed("2026-11-06", "long_vacation"),
        typed("2026-11-09", "make_up_day"),
      ]),
    );
    expect(html).toContain('<span class="date-sub">文化の日 創立記念日</span>');
    expect(html).toContain('<span class="date-sub">行事日</span>');
    expect(html).toContain('<span class="date-sub">試験日</span>');
    expect(html).toContain('<span class="date-sub">長期休業</span>');
    expect(html).toContain('<span class="date-sub">振替授業日</span>');
  });

  it("the year table's date cells leave it out too", () => {
    const html = renderPublicationDocument(
      input("year_columns", [typed("2026-04-05", "closed_day"), typed("2026-04-06", "exam_day")]),
    );
    expect(html).not.toMatch(/class="date-sub">[^<]*休業日/);
    expect(html).toContain('<span class="date-sub">試験日</span>');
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

describe("entry lines in the issued document: column separation (Issue #217)", () => {
  const template = (
    key: string,
    name: string,
    subjectKind: "event" | "absence",
    personLabel: string,
    displaySource: "title" | "person" | "person_title",
    sort: number,
  ) => ({
    id: `tpl-${key}`,
    key,
    name,
    subjectKind,
    kindCode: key,
    personLabel,
    displaySource,
    steps: [{ kind: "person" }, { kind: "time" }],
    itemDefinitionIds: [],
    sort,
  });
  const itemDef = (key: string, name: string, sort: number) => ({
    id: `item-${key}`,
    key,
    name,
    valueType: "event_list",
    targetGroupId: null,
    targetPlatformAxis: null,
    granularity: "day",
    defaultVisibility: "staff_only",
    isAggregatable: false,
    sort,
    isActive: true,
    options: [],
  });
  const column = (
    id: string,
    sourceKind: string,
    itemDefinitionId: string | null,
    sort: number,
  ) => ({
    id,
    sourceKind,
    itemDefinitionId,
    dutyDefinitionId: null,
    targetGroupId: null,
    groupSameValues: false,
    widthHint: null,
    sort,
  });

  const mixedDay = () => {
    const d = day("2026-11-16");
    d.events = [
      { id: "ev-plain", kind: "event", kindLabel: null, title: "運動会", time: null },
      { id: "ev-dl", kind: "deadline", kindLabel: null, title: "報告書提出", time: null },
      {
        id: "ev-prov-trip",
        kind: "other",
        kindLabel: "出張",
        title: "生徒指導担当（出張）",
        purpose: null,
        locationId: null,
        locationText: null,
        time: null,
        assignees: [{ kind: "free_text", name: "生徒指導担当", role: "出張者" }],
      },
      {
        id: "ev-prov-leave",
        kind: "other",
        kindLabel: "休暇",
        title: "外部講師（休暇）",
        purpose: null,
        locationId: null,
        locationText: null,
        time: null,
        assignees: [{ kind: "free_text", name: "外部講師", role: "取得者" }],
      },
    ] as never;
    d.absences = [
      {
        id: "ab-trip",
        staffId: "staff-1",
        kind: "business_trip",
        subdivisionKey: null,
        purpose: "県教研大会",
        location: "県庁",
        time: { kind: "all_day" },
      },
      {
        id: "ab-leave",
        staffId: "staff-2",
        kind: "leave",
        subdivisionKey: "annual",
        purpose: null,
        time: { kind: "all_day" },
      },
    ] as never;
    return d;
  };

  const docInput = (columns: ReturnType<typeof column>[]): RenderPublicationInput => {
    const base = input("month_rows", [mixedDay()]);
    base.range.view = {
      ...base.range.view,
      columns,
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...base.context,
      itemDefinitions: [
        itemDef("staff_movement", "職員動静", 1),
        itemDef("leave", "休暇", 2),
        itemDef("deadline", "〆切", 3),
      ],
      kindTemplates: [
        template("event", "行事", "event", "担当者", "title", 1),
        template("business_trip", "出張", "absence", "出張者", "person_title", 2),
        template("deadline", "〆切", "event", "担当者", "title", 3),
        template("leave", "休暇", "absence", "取得者", "person", 4),
      ],
      absenceSubdivisions: [{ code: "leave", key: "annual", label: "年休" }],
      staff: [
        { id: "staff-1", name: "田中一郎" },
        { id: "staff-2", name: "佐藤花" },
      ],
    } as unknown as PrintContext;
    return base;
  };

  const count = (html: string, text: string) => html.split(text).length - 1;

  it("prints each entry in its own column, exactly once", () => {
    const html = renderPublicationDocument(
      docInput([
        column("col-events", "event_category", null, 1),
        column("col-movement", "daily_item", "item-staff_movement", 2),
        column("col-leave", "daily_item", "item-leave", 3),
        column("col-deadline", "daily_item", "item-deadline", 4),
      ]),
    );
    // Every entry stands exactly once in the whole document:
    // nothing is printed in two columns.
    expect(count(html, "運動会")).toBe(1);
    expect(count(html, "田中一郎")).toBe(1);
    expect(count(html, "佐藤花")).toBe(1);
    expect(count(html, "報告書提出")).toBe(1);
    expect(count(html, "生徒指導担当")).toBe(1);
    expect(count(html, "外部講師")).toBe(1);
    // And in the columns' order: events, 職員動静 (trip and its
    // provisional), 休暇 (leave and its provisional), 〆切.
    const at = (text: string) => html.indexOf(text);
    expect(at("運動会")).toBeLessThan(at("田中一郎"));
    expect(at("田中一郎")).toBeLessThan(at("佐藤花"));
    expect(at("佐藤花")).toBeLessThan(at("報告書提出"));
  });

  it("without a leave column, leave prints nowhere — the staff-movement column leaves it out too", () => {
    const html = renderPublicationDocument(
      docInput([
        column("col-events", "event_category", null, 1),
        column("col-movement", "daily_item", "item-staff_movement", 2),
        column("col-deadline", "daily_item", "item-deadline", 3),
      ]),
    );
    expect(count(html, "田中一郎")).toBe(1);
    expect(count(html, "生徒指導担当")).toBe(1);
    // ODN's decision (Issue #217, 論点2): leave leaves the
    // staff-movement column in every view, leave column or not.
    expect(count(html, "佐藤花")).toBe(0);
    expect(count(html, "外部講師")).toBe(0);
  });

  it("in a view of the event column alone, absences and provisionals never print — a deadline still does", () => {
    const html = renderPublicationDocument(
      docInput([column("col-events", "event_category", null, 1)]),
    );
    expect(count(html, "運動会")).toBe(1);
    // 論点1 (b): the event column takes events only, in every view.
    expect(count(html, "田中一郎")).toBe(0);
    expect(count(html, "佐藤花")).toBe(0);
    expect(count(html, "生徒指導担当")).toBe(0);
    expect(count(html, "外部講師")).toBe(0);
    // 論点5: only a view with a 〆切 column of its own leaves
    // deadlines to that column.
    expect(count(html, "報告書提出")).toBe(1);
  });
});

describe("absence lines carry their times (Issue #225)", () => {
  const template = (
    key: string,
    name: string,
    personLabel: string,
    displaySource: "person" | "person_title",
    sort: number,
  ) => ({
    id: `tpl-${key}`,
    key,
    name,
    subjectKind: "absence",
    kindCode: key,
    personLabel,
    displaySource,
    steps: [{ kind: "person" }, { kind: "time" }],
    itemDefinitionIds: [],
    sort,
  });
  const ctx = (over: Record<string, unknown> = {}) =>
    ({
      itemDefinitions: [],
      targetGroups: [],
      kindTemplates: [
        template("business_trip", "出張", "出張者", "person_title", 2),
        template("leave", "休暇", "取得者", "person", 4),
      ],
      dutyDefinitions: [],
      absenceSubdivisions: [{ code: "leave", key: "annual", label: "年休" }],
      leaveSlots: [],
      roles: [],
      roleAssignments: [],
      locations: [],
      badges: [],
      staff: [
        { id: "staff-1", name: "田中一郎" },
        { id: "staff-2", name: "佐藤花" },
      ],
      grades: [],
      dayPatterns: [],
      ...over,
    }) as unknown as PrintContext;

  const trip = (time: Record<string, unknown>) => ({
    id: "ab-trip",
    staffId: "staff-1",
    kind: "business_trip",
    subdivisionKey: null,
    purpose: "県教研大会",
    location: "県庁",
    time,
  });
  const clock = { kind: "clock", startsAt: "09:00", endsAt: "14:00" };

  it("leads a trip's line with its clock range, as the screen does", () => {
    const d = day("2026-11-16");
    d.absences = [trip(clock) as never];
    expect(calendarDayText(d, [], ctx())).toContain("09:00〜14:00 田中一郎 県教研大会（県庁）");
  });

  it("reads a half day as 午前・午後 and a span of periods as 2〜4限", () => {
    const half = day("2026-11-16");
    half.absences = [trip({ kind: "half_day", half: "pm" }) as never];
    expect(calendarDayText(half, [], ctx())).toContain("午後 田中一郎 県教研大会（県庁）");
    const periods = day("2026-11-16");
    periods.absences = [trip({ kind: "periods", from: 2, to: 4 }) as never];
    expect(calendarDayText(periods, [], ctx())).toContain("2〜4限 田中一郎 県教研大会（県庁）");
  });

  it("an all-day absence carries no time, and a leave's line is led too", () => {
    const d = day("2026-11-16");
    d.absences = [
      trip({ kind: "all_day" }) as never,
      {
        id: "ab-leave",
        staffId: "staff-2",
        kind: "leave",
        subdivisionKey: "annual",
        purpose: null,
        time: { kind: "clock", startsAt: "13:25", endsAt: "16:40" },
      } as never,
    ];
    const text = calendarDayText(d, [], ctx());
    expect(text).toContain("田中一郎 県教研大会（県庁）");
    expect(text).toContain("13:25〜16:40 佐藤花（年休）");
  });

  const leave = (time: Record<string, unknown> | null) => ({
    id: "ab-leave",
    staffId: "staff-2",
    kind: "leave",
    subdivisionKey: "annual",
    purpose: null,
    time,
  });

  it("a whole-day leave reads 「名前 年休1日」, times shown or hidden (Issue #345)", () => {
    for (const showEventTime of [true, false]) {
      for (const time of [{ kind: "all_day" }, null]) {
        const d = day("2026-11-16");
        d.absences = [leave(time) as never];
        const text = calendarDayText(d, [], ctx({ showEventTime }));
        expect(text).toContain("佐藤花 年休1日");
        expect(text).not.toContain("（年休）");
      }
    }
  });

  it("a leave of whole hours reads 「名前 年休○h」, times shown or hidden (Issue #348)", () => {
    const d = day("2026-11-16");
    d.absences = [leave({ kind: "clock", startsAt: "14:40", endsAt: "16:40" }) as never];
    expect(calendarDayText(d, [], ctx())).toContain("14:40〜16:40 佐藤花 年休2h");
    // The record's own time decides, not the prefix.
    const hidden = calendarDayText(d, [], ctx({ showEventTime: false }));
    expect(hidden).toContain("佐藤花 年休2h");
    expect(hidden).not.toContain("14:40");
  });

  it("any other timed leave keeps its brackets, times shown or hidden (Issues #345, #348)", () => {
    const timed: [Record<string, unknown>, string][] = [
      [{ kind: "clock", startsAt: "13:25", endsAt: "16:40" }, "13:25〜16:40 "],
      [{ kind: "clock", startsAt: "14:40", endsAt: null }, "14:40〜 "],
      [{ kind: "clock", startsAt: "16:40", endsAt: "14:40" }, "16:40〜14:40 "],
      [{ kind: "half_day", half: "am" }, "午前 "],
      [{ kind: "periods", from: 2, to: 4 }, "2〜4限 "],
    ];
    for (const [time, prefix] of timed) {
      const d = day("2026-11-16");
      d.absences = [leave(time) as never];
      expect(calendarDayText(d, [], ctx())).toContain(`${prefix}佐藤花（年休）`);
      const hidden = calendarDayText(d, [], ctx({ showEventTime: false }));
      expect(hidden).toContain("佐藤花（年休）");
      expect(hidden).not.toContain(prefix);
      expect(hidden).not.toContain("1日");
    }
  });

  it("the view's showEventTime off drops the absence's time with the event's", () => {
    const d = day("2026-11-16");
    d.absences = [trip(clock) as never];
    const text = calendarDayText(d, [], ctx({ showEventTime: false }));
    expect(text).toContain("田中一郎 県教研大会（県庁）");
    expect(text).not.toContain("09:00");
  });

  it("a gathered line shows the time its members share", () => {
    const d = day("2026-11-16");
    const member = (id: string, staffId: string) => ({
      ...trip(clock),
      id,
      staffId,
      roleId: "role-1",
      groupId: "grp-1",
    });
    d.absences = [member("ab-1", "staff-1") as never, member("ab-2", "staff-2") as never];
    const text = calendarDayText(d, [], ctx());
    expect(text).toContain("09:00〜14:00 田中一郎・佐藤花 県教研大会（県庁）");
  });

  it("prints the absence's time in the document's time column, periods as one box", () => {
    const base = input("month_rows", [
      (() => {
        const d = day("2026-11-16");
        d.absences = [
          trip(clock) as never,
          {
            ...trip({ kind: "periods", from: 2, to: 4 }),
            id: "ab-periods",
            staffId: "staff-2",
          } as never,
        ];
        return d;
      })(),
    ]);
    base.range.view = {
      ...base.range.view,
      columns: [
        {
          id: "col-movement",
          sourceKind: "daily_item",
          itemDefinitionId: "item-staff_movement",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: false,
          widthHint: null,
          sort: 1,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...ctx(),
      itemDefinitions: [
        {
          id: "item-staff_movement",
          key: "staff_movement",
          name: "職員動静",
          valueType: "event_list",
          targetGroupId: null,
          targetPlatformAxis: null,
          granularity: "day",
          defaultVisibility: "staff_only",
          isAggregatable: false,
          sort: 1,
          isActive: true,
          options: [],
        },
      ],
    } as unknown as PrintContext;
    const html = renderPublicationDocument(base);
    expect(html).toContain(
      '<span class="entry-time"><span class="entry-time-start">09:00〜</span><span class="entry-time-end">14:00</span></span>',
    );
    expect(html).toContain(
      '<span class="entry-time"><span class="entry-time-start">2〜4限</span></span>',
    );
    expect(html).toContain("田中一郎 県教研大会（県庁）");
  });
});

describe("entry lines in the issued document: grouping by content (Issue #226)", () => {
  const trip = (over: Record<string, unknown> = {}) => ({
    id: "ab-1",
    staffId: "staff-1",
    kind: "business_trip",
    subdivisionKey: null,
    purpose: "KAGA STEAM FES",
    location: "スポーツセンター",
    time: { kind: "clock", startsAt: "10:00", endsAt: "12:00" },
    certainty: "confirmed",
    groupId: null,
    ...over,
  });

  const docInput = (absences: Record<string, unknown>[]): RenderPublicationInput => {
    const d = day("2026-12-06");
    d.absences = absences as never;
    const base = input("month_rows", [d]);
    base.range.view = {
      ...base.range.view,
      columns: [
        {
          id: "col-movement",
          sourceKind: "daily_item",
          itemDefinitionId: "item-staff_movement",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: false,
          widthHint: null,
          sort: 1,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...base.context,
      itemDefinitions: [
        {
          id: "item-staff_movement",
          key: "staff_movement",
          name: "職員動静",
          valueType: "event_list",
          targetGroupId: null,
          targetPlatformAxis: null,
          granularity: "day",
          defaultVisibility: "staff_only",
          isAggregatable: false,
          sort: 1,
          isActive: true,
          options: [],
        },
      ],
      kindTemplates: [
        {
          id: "tpl-business_trip",
          key: "business_trip",
          name: "出張",
          subjectKind: "absence",
          kindCode: "business_trip",
          personLabel: "出張者",
          displaySource: "person_title",
          steps: [{ kind: "person" }, { kind: "purpose" }, { kind: "location" }, { kind: "time" }],
          itemDefinitionIds: [],
          sort: 1,
        },
      ],
      staff: [
        { id: "staff-1", name: "荒木" },
        { id: "staff-2", name: "稲垣" },
        { id: "staff-3", name: "松本" },
      ],
    } as unknown as PrintContext;
    return base;
  };

  const count = (html: string, text: string) => html.split(text).length - 1;

  it("prints groupId-less trips of one content as one joined line, as on screen", () => {
    const html = renderPublicationDocument(
      docInput([
        trip(),
        trip({ id: "ab-2", staffId: "staff-2" }),
        trip({ id: "ab-3", staffId: "staff-3" }),
      ]),
    );
    // The very line the screen's absenceDisplayEntries composes
    // for the same input (client/tests/lib.test.ts).
    expect(html).toContain("荒木・稲垣・松本 KAGA STEAM FES（スポーツセンター）");
    expect(count(html, "KAGA STEAM FES")).toBe(1);
  });

  it("keeps trips of a different time on separate lines", () => {
    const html = renderPublicationDocument(
      docInput([
        trip(),
        trip({
          id: "ab-2",
          staffId: "staff-2",
          time: { kind: "clock", startsAt: "13:00", endsAt: "15:00" },
        }),
      ]),
    );
    expect(count(html, "KAGA STEAM FES")).toBe(2);
    expect(html).not.toContain("荒木・稲垣");
  });

  it("keeps a trip's drawing unbroken when a colleague joins for one day (Issue #267)", () => {
    const long = trip({ fromDate: "2026-12-06", toDate: "2026-12-08" });
    const short = trip({
      id: "ab-2",
      staffId: "staff-2",
      fromDate: "2026-12-07",
      toDate: "2026-12-07",
    });
    const build = (spanStyle: PrintContext["spanStyle"]) => {
      const base = docInput([]);
      base.range.days = ["2026-12-06", "2026-12-07", "2026-12-08"].map((date) => {
        const d = day(date);
        d.absences = ([long, short] as Record<string, unknown>[]).filter(
          (a) => date >= (a["fromDate"] as string) && date <= (a["toDate"] as string),
        ) as never;
        return d;
      });
      if (spanStyle) base.context.spanStyle = spanStyle;
      return renderPublicationDocument(base);
    };
    const rows = build("line")
      .split("\n")
      .filter((line) => line.startsWith("<tr"));
    expect(rows).toHaveLength(3);
    // The trip's line runs over all three days, the joining
    // colleague standing on a line of their own on the 7th,
    // after the trip's.
    for (const row of rows) expect(row).toContain("span-seg span-seg-line");
    const middle = rows[1] as string;
    expect(middle).not.toContain("荒木・稲垣");
    expect(middle).toContain("稲垣 KAGA STEAM FES");
    expect(middle.indexOf("span-label")).toBeLessThan(middle.indexOf("稲垣 KAGA STEAM FES"));
    // Without the drawing the day's lines gather as before (#226).
    expect(build(undefined)).toContain("荒木・稲垣 KAGA STEAM FES");
  });
});

describe("calendarDayText: the entry order (Issue #228)", () => {
  const ctx = {
    itemDefinitions: [],
    targetGroups: [],
    kindTemplates: [],
    dutyDefinitions: [],
    absenceSubdivisions: [],
    leaveSlots: [],
    roles: [],
    roleAssignments: [],
    locations: [],
    badges: [],
    staff: [],
    grades: [],
    dayPatterns: [],
  } as unknown as PrintContext;

  it("prints clock-timed lines in start-time order, the untimed below, as the screens arrange them", () => {
    const d = day("2026-11-16");
    d.events = [
      {
        id: "ev-late",
        title: "午後の行事",
        time: { kind: "clock", startsAt: "15:30", endsAt: "16:30" },
      },
      { id: "ev-plain", title: "時刻なし行事", time: null },
      {
        id: "ev-early",
        title: "朝の行事",
        time: { kind: "clock", startsAt: "08:30", endsAt: "08:50" },
      },
    ] as never[];
    // A saved order against the clock changes nothing: the
    // clock outranks the hand order, in print as on screen.
    d.entryOrder = [
      { kind: "event", id: "ev-plain" },
      { kind: "event", id: "ev-late" },
      { kind: "event", id: "ev-early" },
    ];
    expect(calendarDayText(d, [], ctx).split("\n")).toEqual([
      "08:30〜08:50 朝の行事",
      "15:30〜16:30 午後の行事",
      "時刻なし行事",
    ]);
  });
});

describe("vertical writing in the issued document (Issue #241)", () => {
  const verticalColumn = (
    id: string,
    sourceKind: string,
    extra: Record<string, unknown>,
    sort: number,
  ) => ({
    id,
    sourceKind,
    itemDefinitionId: null,
    dutyDefinitionId: null,
    targetGroupId: null,
    groupSameValues: true,
    verticalWriting: true,
    widthHint: null,
    sort,
    ...extra,
  });

  const docInput = (columns: unknown[]): RenderPublicationInput => {
    const base = input("month_rows", [verticalDay()]);
    base.range.view = {
      ...base.range.view,
      columns,
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...base.context,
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
          options: [{ id: "opt-yes", code: "yes", label: "○", sort: 1 }],
        },
      ],
      dutyDefinitions: [{ id: "duty-day", name: "日番" }],
      staff: [
        { id: "staff-1", name: "山田" },
        { id: "staff-2", name: "松本" },
      ],
    } as unknown as PrintContext;
    return base;
  };

  const verticalDay = (): RangeDay => {
    const d = day("2026-11-16");
    d.dutyAssignments = [
      { dutyDefinitionId: "duty-day", slot: "am", personId: "staff-1", origin: "auto" },
      { dutyDefinitionId: "duty-day", slot: "pm", personId: "staff-2", origin: "auto" },
    ] as never;
    d.dailyValues = [{ itemDefinitionId: "item-lunch", valueOptionId: "opt-yes" }] as never;
    return d;
  };

  it("stands a vertical duty's holders as strips, afternoon left, with no slot labels", () => {
    const html = renderPublicationDocument(
      docInput([
        verticalColumn("col-duty", "duty", { dutyDefinitionId: "duty-day", widthHint: 30 }, 1),
      ]),
    );
    const pm = html.indexOf('<span class="v-strip">松本</span>');
    const am = html.indexOf('<span class="v-strip">山田</span>');
    expect(pm).toBeGreaterThan(-1);
    expect(am).toBeGreaterThan(pm);
    expect(html).not.toContain("午前 山田");
    expect(html).not.toContain("午後 松本");
    // The heading stands upright, at the column's set width.
    expect(html).toContain(
      '<th scope="col" class="col-vertical" style="width:30px"><span class="v-head">日番</span></th>',
    );
  });

  it("never wraps a vertical duty's holders on paper, even at the 24px floor", () => {
    // Issue #241 re-review: the duty strips carry the duty
    // class, whose rule keeps them on one line — wrapped, the
    // afternoon holder would print over the morning one and
    // the places that say which is which would be lost. On
    // paper the column widens to fit the pair, as it does for
    // any wide content. The browser check measures the
    // printed strips at this width.
    const html = renderPublicationDocument(
      docInput([
        verticalColumn("col-duty", "duty", { dutyDefinitionId: "duty-day", widthHint: 24 }, 1),
      ]),
    );
    expect(html).toContain(
      '<span class="cell-vertical cell-vertical-duty"><span class="v-strip">松本</span><span class="v-strip">山田</span></span>',
    );
    expect(html).toMatch(/\.cell-vertical-duty\s*\{[^}]*flex-wrap:\s*nowrap/);
    // The plain vertical stand keeps its wrap for the values
    // whose parts may stack.
    expect(html).toMatch(/\.cell-vertical\s*\{[^}]*flex-wrap:\s*wrap/);
  });

  it("keeps a vertical duty's one holder in one strip on paper", () => {
    const oneHolder = verticalDay();
    oneHolder.dutyAssignments = [
      { dutyDefinitionId: "duty-day", slot: "am", personId: "staff-1", origin: "auto" },
    ] as never;
    const base = input("month_rows", [oneHolder]);
    base.range.view = {
      ...base.range.view,
      columns: [
        verticalColumn("col-duty", "duty", { dutyDefinitionId: "duty-day", widthHint: 24 }, 1),
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...base.context,
      dutyDefinitions: [{ id: "duty-day", name: "日番" }],
      staff: [
        { id: "staff-1", name: "山田" },
        { id: "staff-2", name: "松本" },
      ],
    } as unknown as PrintContext;
    const html = renderPublicationDocument(base);
    expect(html).toContain(
      '<span class="cell-vertical cell-vertical-duty"><span class="v-strip">山田</span></span>',
    );
  });

  it.each([
    [24, true],
    [79, true],
    [80, false],
  ])(
    "turns a duty column not in vertical writing by its width: %ipx (Issue #384)",
    (w, upright) => {
      const html = renderPublicationDocument(
        docInput([
          verticalColumn(
            "col-duty",
            "duty",
            { dutyDefinitionId: "duty-day", verticalWriting: false, widthHint: w },
            1,
          ),
        ]),
      );
      const strips =
        '<td><span class="cell-vertical cell-vertical-duty"><span class="v-strip">松本</span><span class="v-strip">山田</span></span></td>';
      const lines = "<td><div>午前 山田</div><div>午後 松本</div></td>";
      expect(html).toContain(upright ? strips : lines);
      expect(html).not.toContain(upright ? lines : strips);
      expect(html).toContain(
        upright
          ? `<th scope="col" class="col-vertical" style="width:${w}px"><span class="v-head">日番</span></th>`
          : `<th scope="col" style="width:${w}px">日番</th>`,
      );
    },
  );

  it("stands a vertical daily value in a strip, and leaves a plain duty column horizontal", () => {
    const html = renderPublicationDocument(
      docInput([
        verticalColumn("col-lunch", "daily_item", { itemDefinitionId: "item-lunch" }, 1),
        {
          id: "col-duty",
          sourceKind: "duty",
          itemDefinitionId: null,
          dutyDefinitionId: "duty-day",
          targetGroupId: null,
          groupSameValues: true,
          verticalWriting: false,
          widthHint: null,
          sort: 2,
        },
      ]),
    );
    expect(html).toContain('<span class="v-strip">○</span>');
    expect(html).toContain("<div>午前 山田</div>");
    expect(html).toContain("<div>午後 松本</div>");
  });

  it("stands a narrowed short-value column's heading upright, its values horizontal", () => {
    // 論点2 on paper as on screen: the lunch column is only
    // narrowed (30px), not put in vertical writing — its
    // heading stands upright, its marks stay horizontal.
    const html = renderPublicationDocument(
      docInput([
        {
          id: "col-lunch",
          sourceKind: "daily_item",
          itemDefinitionId: "item-lunch",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: true,
          verticalWriting: false,
          widthHint: 30,
          sort: 1,
        },
      ]),
    );
    expect(html).toContain(
      '<th scope="col" class="col-vertical" style="width:30px"><span class="v-head">給食</span></th>',
    );
    // The value stands as a horizontal part (Issue #240's
    // joined form), not as a vertical strip.
    expect(html).toContain('<td><span class="part">○</span></td>');
    expect(html).not.toContain('<span class="v-strip">○</span>');
  });

  it("keeps a free text value's own ／ in one strip in a vertical column", () => {
    const base = docInput([
      verticalColumn("col-note", "daily_item", { itemDefinitionId: "item-note" }, 1),
    ]);
    base.context = {
      ...base.context,
      itemDefinitions: [
        ...base.context.itemDefinitions,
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
      ],
    } as unknown as PrintContext;
    const d = day("2026-11-16");
    d.dailyValues = [{ itemDefinitionId: "item-note", valueText: "保護者／職員" }] as never;
    base.range.days = [d];
    const html = renderPublicationDocument(base);
    // One strip, the prose whole — the ／ is the sentence's
    // own, not a part boundary (Issue #241 review).
    expect(html).toContain('<span class="v-strip">保護者／職員</span>');
    expect(html).not.toContain('<span class="v-strip">保護者</span>');
  });
});

describe("a daily item's parts in the issued document (Issue #240)", () => {
  const grades = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `grade-${n}`, name: `${n}年` }));
  const dismissalItem = {
    id: "item-dismissal",
    key: "dismissal",
    name: "下校時刻",
    valueType: "time",
    targetGroupId: null,
    targetPlatformAxis: "grade",
    granularity: "day",
    defaultVisibility: "staff",
    isAggregatable: false,
    sort: 9,
    isActive: true,
    options: [],
  };
  const value = (grade: number, time: string) => ({
    id: `dv-${grade}`,
    schoolId: "school-1",
    date: "2026-11-02",
    itemDefinitionId: "item-dismissal",
    targetId: null,
    targetRef: { axis: "grade", id: `grade-${grade}` },
    targetKey: `grade-${grade}`,
    slot: "all_day",
    valueText: null,
    valueTime: time,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: null,
    valuePersonId: null,
    valueJson: null,
    createdBy: "user-1",
    updatedBy: "user-1",
    updatedAt: new Date("2026-11-01T00:00:00+09:00"),
  });
  const docInput = (lineBreakParts: boolean): RenderPublicationInput => {
    const d = day("2026-11-02");
    d.dailyValues = [
      ...[1, 2, 3].map((g) => value(g, "14:30")),
      ...[4, 5, 6].map((g) => value(g, "15:20")),
    ] as never;
    const base = input("month_rows", [d]);
    base.range.view = {
      ...base.range.view,
      columns: [
        {
          id: "col-dismissal",
          sourceKind: "daily_item",
          itemDefinitionId: "item-dismissal",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: true,
          lineBreakParts,
          widthHint: null,
          sort: 1,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...base.context,
      itemDefinitions: [dismissalItem],
      grades,
    } as unknown as PrintContext;
    return base;
  };

  const plainValue = (text: string) => ({
    id: `dv-plain-${text}`,
    schoolId: "school-1",
    date: "2026-11-02",
    itemDefinitionId: "item-dismissal",
    targetId: null,
    targetRef: null,
    targetKey: null,
    slot: "all_day",
    valueText: text,
    valueTime: null,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: null,
    valuePersonId: null,
    valueJson: null,
    createdBy: "user-1",
    updatedBy: "user-1",
    updatedAt: new Date("2026-11-01T00:00:00+09:00"),
  });
  const docInputWithPlain = (text: string): RenderPublicationInput => {
    const base = docInput(true);
    const d = base.range.days[0] as RangeDay;
    d.dailyValues = [...d.dailyValues, plainValue(text) as never];
    return base;
  };
  const docInputJoinedWithPlain = (text: string): RenderPublicationInput => {
    const base = docInput(false);
    const d = base.range.days[0] as RangeDay;
    d.dailyValues = [...d.dailyValues, plainValue(text) as never];
    return base;
  };

  it("stands the parts one per line when the column asks for it, with no ／", () => {
    const base = docInput(true);
    const html = renderPublicationDocument(base);
    expect(html).toContain('<div class="part-line">1～3年 14:30</div>');
    expect(html).toContain('<div class="part-line">4～6年 15:20</div>');
    expect(html).not.toContain("14:30／");
    // The document's own stylesheet carries the line's rule:
    // the screen's fixed-table treatment of a .seg-line (Issue
    // #240, re-review) — no one-line stand, so the printed
    // column is never forced wide by a line, and a line wider
    // than the column wraps inside itself.
    expect(html).toContain(".part-line { overflow-wrap: anywhere; }");
    expect(html).not.toContain(".part-line { white-space: nowrap; }");
    // The snapshot's text tells the same story: one part per line.
    const column = base.range.view.columns[0] as NonNullable<
      typeof base.range.view.columns
    >[number];
    expect(
      cellText(base.range.days[0] as RangeDay, column, base.range.view.columns, base.context),
    ).toBe("1～3年 14:30\n4～6年 15:20");
  });

  it("stands a value without a target ahead of the grouped parts, each on its own line", () => {
    const base = docInputWithPlain("臨時 12:50");
    const html = renderPublicationDocument(base);
    expect(html).toContain('<div class="part-line">臨時 12:50</div>');
    expect(html).toContain('<div class="part-line">1～3年 14:30</div>');
    const column = base.range.view.columns[0] as NonNullable<
      typeof base.range.view.columns
    >[number];
    expect(
      cellText(base.range.days[0] as RangeDay, column, base.range.view.columns, base.context),
    ).toBe("臨時 12:50\n1～3年 14:30\n4～6年 15:20");
  });

  it("stands a part over the stand's limit on its own line too, under the same rule", () => {
    const html = renderPublicationDocument(
      docInputWithPlain("スクールバス運休のため全学年いっせい下校 13:00"),
    );
    // A long line carries part-line as the short ones do
    // (Issue #240, re-review): the class no longer turns on
    // the character count, and its overflow-wrap rule is
    // what lets the line break inside itself when it is
    // wider than the printed column.
    expect(html).toContain(
      '<div class="part-line">スクールバス運休のため全学年いっせい下校 13:00</div>',
    );
    expect(html).toContain('<div class="part-line">1～3年 14:30</div>');
  });

  it("escapes a part's characters in the document", () => {
    const html = renderPublicationDocument(docInputWithPlain("A<B便 14:00"));
    expect(html).toContain('<div class="part-line">A&lt;B便 14:00</div>');
    expect(html).not.toContain("A<B便");
  });

  it("keeps the one-line join when the column does not ask for it", () => {
    const base = docInput(false);
    const html = renderPublicationDocument(base);
    expect(html).not.toContain('<div class="part-line">1～3年 14:30</div>');
    // The snapshot's text still joins the parts with "／".
    const column = base.range.view.columns[0] as NonNullable<
      typeof base.range.view.columns
    >[number];
    expect(
      cellText(base.range.days[0] as RangeDay, column, base.range.view.columns, base.context),
    ).toBe("1～3年 14:30／4～6年 15:20");
  });

  it("stands each joined part in its own span, so a part never breaks inside itself", () => {
    const html = renderPublicationDocument(docInput(false));
    // The screen's SegmentedText drawn the same way (Issue
    // #240, decision 5): the "／" stands inside the part before
    // it, a <wbr> before the next part is the one place the
    // printed line may break, and the stylesheet stands each
    // part as its own box, so a part that fits the column
    // moves whole to the next line.
    expect(html).toContain(
      '<span class="part">1～3年 14:30<span class="part-sep">／</span></span><wbr><span class="part">4～6年 15:20</span>',
    );
    expect(html).toContain(
      ".part, .part-long { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; vertical-align: top; }",
    );
  });

  it("lets a joined part over the stand's limit break, without the part class", () => {
    const html = renderPublicationDocument(
      docInputJoinedWithPlain("スクールバス運休のため全学年いっせい下校 13:00"),
    );
    expect(html).toContain(
      '<span class="part-long">スクールバス運休のため全学年いっせい下校 13:00<span class="part-sep">／</span></span>',
    );
    expect(html).toContain(
      '<span class="part">1～3年 14:30<span class="part-sep">／</span></span>',
    );
  });

  it("gives the part class at the stand's limit and part-long above it", () => {
    const base = docInput(false);
    const d = base.range.days[0] as RangeDay;
    d.dailyValues = [
      ...d.dailyValues,
      plainValue("12345678901234567890") as never,
      plainValue("123456789012345678901") as never,
    ];
    const html = renderPublicationDocument(base);
    expect(html).toContain(
      '<span class="part">12345678901234567890<span class="part-sep">／</span></span>',
    );
    expect(html).toContain(
      '<span class="part-long">123456789012345678901<span class="part-sep">／</span></span>',
    );
  });

  it("escapes a joined part's characters in the document", () => {
    const html = renderPublicationDocument(docInputJoinedWithPlain("A<B便 14:00"));
    expect(html).toContain(
      '<span class="part">A&lt;B便 14:00<span class="part-sep">／</span></span>',
    );
    expect(html).not.toContain("A<B便");
  });

  it("stands a joined value of a single part in its span too", () => {
    // A single part takes the part span as one among several
    // does (Issue #240, re-review): the stylesheet's wrap
    // rule is what keeps a long unbroken run in a cell of its
    // own from holding the printed table past the paper's
    // width, and without the span the rule never reaches it.
    const base = docInput(false);
    const d = base.range.days[0] as RangeDay;
    d.dailyValues = [plainValue("臨時 12:50") as never];
    const html = renderPublicationDocument(base);
    expect(html).toContain('<span class="part">臨時 12:50</span>');
  });

  it("lets a single part of a long unbroken run break inside itself", () => {
    // The re-review's case (Issue #240): five printed columns
    // each holding one part of forty digits, line-break off —
    // the part stands as a part-long box, whose overflow-wrap
    // lets it break inside itself instead of forcing the
    // table wide on its least width.
    const base = docInput(false);
    const d = base.range.days[0] as RangeDay;
    d.dailyValues = [plainValue("1234567890123456789012345678901234567890") as never];
    const html = renderPublicationDocument(base);
    expect(html).toContain(
      '<span class="part-long">1234567890123456789012345678901234567890</span>',
    );
    expect(html).toContain(
      ".part, .part-long { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; vertical-align: top; }",
    );
  });

  it("gives a single part the part class at the stand's limit and part-long above it", () => {
    const atLimit = docInput(false);
    const d1 = atLimit.range.days[0] as RangeDay;
    d1.dailyValues = [plainValue("12345678901234567890") as never];
    expect(renderPublicationDocument(atLimit)).toContain(
      '<span class="part">12345678901234567890</span>',
    );
    const overLimit = docInput(false);
    const d2 = overLimit.range.days[0] as RangeDay;
    d2.dailyValues = [plainValue("123456789012345678901") as never];
    expect(renderPublicationDocument(overLimit)).toContain(
      '<span class="part-long">123456789012345678901</span>',
    );
  });

  it("wraps the parts by the printed column's width, not by their length", () => {
    // The re-review's cases (Issue #240): a part over the
    // stand's limit that fits the column on its own line
    // must still move whole to the next line instead of
    // breaking at the leftover width, and a part that
    // cannot fit — a long unbroken run of digits, say —
    // must be able to break inside itself, so the printed
    // table never runs past the paper. The stylesheet
    // therefore gives every part, short or long, joined or
    // one per line, the screen's fixed-table treatment
    // (theme.css: a part stands as its own box, capped at
    // the column's width, wrapping inside only when wider),
    // and no part rule turns on the character count.
    const joined = renderPublicationDocument(
      docInputJoinedWithPlain("1234567890123456789012345678901234567890"),
    );
    expect(joined).toContain(
      '<span class="part-long">1234567890123456789012345678901234567890<span class="part-sep">／</span></span>',
    );
    expect(joined).toContain(
      ".part, .part-long { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; vertical-align: top; }",
    );
    expect(joined).not.toContain(".part { white-space: nowrap; }");

    // Several daily columns, each holding a part of twenty
    // full-width characters on its own line: under the old
    // nowrap rule their least widths summed past the
    // paper's. Every line now stands under the part-line
    // rule, whose overflow-wrap lets a line give way.
    const base = docInput(true);
    const wide = "あいうえおかきくけこさしすせそたちつてと";
    const d = base.range.days[0] as RangeDay;
    d.dailyValues = [plainValue(wide) as never];
    base.range.view = {
      ...base.range.view,
      columns: [0, 1, 2, 3].map((n) => ({
        id: `col-wide-${n}`,
        sourceKind: "daily_item",
        itemDefinitionId: "item-dismissal",
        dutyDefinitionId: null,
        targetGroupId: null,
        groupSameValues: true,
        lineBreakParts: true,
        widthHint: null,
        sort: n + 1,
      })),
    } as unknown as ViewDefinitionWithColumns;
    const lined = renderPublicationDocument(base);
    expect(lined).toContain(`<div class="part-line">${wide}</div>`);
    expect(lined).toContain(".part-line { overflow-wrap: anywhere; }");
    expect(lined).not.toContain(".part-line { white-space: nowrap; }");
  });
});

describe("calendarDayText: a daily item's compact line (Issue #240, review)", () => {
  const lunchItem = {
    id: "item-lunch",
    key: "lunch",
    name: "給食",
    valueType: "symbol",
    targetGroupId: null,
    targetPlatformAxis: "grade",
    granularity: "day",
    defaultVisibility: "staff",
    isAggregatable: false,
    sort: 2,
    isActive: true,
    options: [
      { id: "opt-yes", code: "yes", label: "○", sort: 1 },
      { id: "opt-no", code: "no", label: "×", sort: 2 },
    ],
  };
  const ctx = {
    ...input("calendar_grid", []).context,
    itemDefinitions: [lunchItem],
    grades: [1, 2].map((n) => ({ id: `grade-${n}`, name: `${n}年` })),
  } as unknown as PrintContext;
  const column = {
    id: "col-lunch",
    sourceKind: "daily_item",
    itemDefinitionId: "item-lunch",
    dutyDefinitionId: null,
    targetGroupId: null,
    groupSameValues: true,
    lineBreakParts: true,
    widthHint: null,
    sort: 1,
  };
  const lunchValue = (grade: number, optionId: string) => ({
    id: `dv-lunch-${grade}`,
    schoolId: "school-1",
    date: "2026-11-02",
    itemDefinitionId: "item-lunch",
    targetId: null,
    targetRef: { axis: "grade", id: `grade-${grade}` },
    targetKey: `grade-${grade}`,
    slot: "all_day",
    valueText: null,
    valueTime: null,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: optionId,
    valuePersonId: null,
    valueJson: null,
    createdBy: "user-1",
    updatedBy: "user-1",
    updatedAt: new Date("2026-11-01T00:00:00+09:00"),
  });

  it("prints one lunch symbol unless a grade differs from the default", () => {
    const d = day("2026-11-02");
    const base = { ...lunchValue(0, "opt-yes"), targetKey: "", targetRef: null };
    for (const option of ["opt-yes", "opt-no"]) {
      d.dailyValues = [base, lunchValue(2, option)] as never;
      expect(calendarDayText(d, [column] as never, ctx)).toBe(
        option === "opt-yes" ? "給食：○" : "給食：1年 ○／2年 ×",
      );
    }
  });

  it("joins the parts with ／ on the calendar's one line, even when the column breaks them in the tables", () => {
    const d = day("2026-11-02");
    d.dailyValues = [lunchValue(1, "opt-yes"), lunchValue(2, "opt-no")] as never;
    // The column asks for one part per line in the tables;
    // the calendar's compact line is a one-liner, so the
    // parts join with "／" and none stands as a line of its
    // own without the item's name before it.
    expect(calendarDayText(d, [column] as never, ctx)).toBe("給食：1年 ○／2年 ×");
  });
});

describe("vertical writing with line-break parts in the issued document (Issue #240 × #241)", () => {
  const grades = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `grade-${n}`, name: `${n}年` }));
  const dismissalItem = {
    id: "item-dismissal",
    key: "dismissal",
    name: "下校時刻",
    valueType: "time",
    targetGroupId: null,
    targetPlatformAxis: "grade",
    granularity: "day",
    defaultVisibility: "staff",
    isAggregatable: false,
    sort: 9,
    isActive: true,
    options: [],
  };
  const value = (grade: number, time: string) => ({
    id: `dv-x-${grade}`,
    schoolId: "school-1",
    date: "2026-11-02",
    itemDefinitionId: "item-dismissal",
    targetId: null,
    targetRef: { axis: "grade", id: `grade-${grade}` },
    targetKey: `grade-${grade}`,
    slot: "all_day",
    valueText: null,
    valueTime: time,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: null,
    valuePersonId: null,
    valueJson: null,
    createdBy: "user-1",
    updatedBy: "user-1",
    updatedAt: new Date("2026-11-01T00:00:00+09:00"),
  });
  const docInput = (lineBreakParts: boolean): RenderPublicationInput => {
    const d = day("2026-11-02");
    d.dailyValues = [
      ...[1, 2, 3].map((g) => value(g, "14:30")),
      ...[4, 5, 6].map((g) => value(g, "15:20")),
    ] as never;
    const base = input("month_rows", [d]);
    base.range.view = {
      ...base.range.view,
      columns: [
        {
          id: "col-dismissal",
          sourceKind: "daily_item",
          itemDefinitionId: "item-dismissal",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: true,
          verticalWriting: true,
          lineBreakParts,
          widthHint: null,
          sort: 1,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context = {
      ...base.context,
      itemDefinitions: [dismissalItem],
      grades,
    } as unknown as PrintContext;
    return base;
  };

  it("stands the parts as strips of their own when both settings are on", () => {
    const html = renderPublicationDocument(docInput(true));
    // The parts arrive newline-joined (the line-break join)
    // and stand as strips side by side (Issue #241 論点4) —
    // not as one strip holding both parts and the newline
    // between them.
    expect(html).toContain(
      '<span class="cell-vertical"><span class="v-strip">1～3年 14:30</span><span class="v-strip">4～6年 15:20</span></span>',
    );
    expect(html).not.toContain("14:30\n");
  });

  it("stands the same strips when only vertical writing is on", () => {
    const html = renderPublicationDocument(docInput(false));
    expect(html).toContain(
      '<span class="cell-vertical"><span class="v-strip">1～3年 14:30</span><span class="v-strip">4～6年 15:20</span></span>',
    );
  });
});

describe("entry text styles in the issued document (Issue #250)", () => {
  const styledDay = () => {
    const d = day("2026-11-16");
    d.events = [
      {
        id: "ev-styled",
        kind: "event",
        title: "避難訓練",
        time: { kind: "all_day" },
        textColor: "red",
        bold: true,
      },
      {
        id: "ev-plain",
        kind: "event",
        title: "職員会議",
        time: { kind: "all_day" },
      },
    ] as never;
    d.dailyValues = [
      {
        id: "dv-1",
        date: "2026-11-16",
        itemDefinitionId: "item-note",
        targetId: null,
        targetRef: null,
        slot: "all_day",
        valueText: "午後は体育館",
        valueTime: null,
        valueTimeEnd: null,
        valueNumber: null,
        valueBoolean: null,
        valueOptionId: null,
        valuePersonId: null,
        textColor: "blue",
        bold: false,
      },
    ] as never;
    return d;
  };

  const docInput = (): RenderPublicationInput => {
    const base = input("month_rows", [styledDay()]);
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
          lineBreakParts: false,
          verticalWriting: false,
          widthHint: null,
          sort: 1,
        },
        {
          id: "col-note",
          sourceKind: "daily_item",
          itemDefinitionId: "item-note",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: false,
          lineBreakParts: false,
          verticalWriting: false,
          widthHint: null,
          sort: 2,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context.itemDefinitions = [
      {
        id: "item-note",
        key: "note",
        name: "連絡",
        valueType: "text",
        targetGroupId: null,
        targetPlatformAxis: null,
        options: [],
      },
    ] as never;
    return base;
  };

  it("prints an event's line in its colour and bold, and a plain event plainly", () => {
    const html = renderPublicationDocument(docInput());
    expect(html).toContain('<div class="entry-line entry-color-red entry-bold">');
    expect(html).toContain("避難訓練");
    // The stylesheet carries the palette, so the class has a
    // shade to print in.
    expect(html).toMatch(/\.entry-color-red\s*\{\s*color:\s*#b91c1c/);
    expect(html).toMatch(/\.entry-bold\s*\{\s*font-weight:\s*700/);
  });

  it("prints a daily value in its style, the separator rules unchanged", () => {
    const html = renderPublicationDocument(docInput());
    expect(html).toContain('<span class="part entry-color-blue">午後は体育館</span>');
  });

  it("keeps the snapshot text free of the styles", () => {
    const rendered = docInput();
    const d = rendered.range.days[0] as RangeDay;
    const columns = rendered.range.view.columns as never[];
    expect(cellText(d, columns[0] as never, columns as never, rendered.context)).toBe(
      "避難訓練\n職員会議",
    );
    expect(cellText(d, columns[1] as never, columns as never, rendered.context)).toBe(
      "午後は体育館",
    );
  });
});

describe("entry badges in the issued document (Issue #251)", () => {
  const BADGES = [
    { id: "badge-confirm", label: "確認", color: "blue", sort: 1 },
    { id: "badge-important", label: "重要！", color: "red", sort: 2 },
  ];

  const badgedDay = () => {
    const d = day("2026-11-16");
    d.events = [
      {
        id: "ev-timed",
        kind: "event",
        title: "避難訓練",
        time: { kind: "clock", startsAt: "09:00", endsAt: "10:00" },
        badgeId: "badge-important",
      },
      {
        id: "ev-plain",
        kind: "event",
        title: "職員会議",
        time: { kind: "all_day" },
        badgeId: null,
      },
    ] as never;
    d.dailyValues = [
      {
        id: "dv-1",
        date: "2026-11-16",
        itemDefinitionId: "item-note",
        targetId: null,
        targetRef: null,
        slot: "all_day",
        valueText: "午後は体育館",
        valueTime: null,
        valueTimeEnd: null,
        valueNumber: null,
        valueBoolean: null,
        valueOptionId: null,
        valuePersonId: null,
        textColor: null,
        bold: false,
        badgeId: "badge-confirm",
      },
    ] as never;
    return d;
  };

  const docInput = (): RenderPublicationInput => {
    const base = input("month_rows", [badgedDay()]);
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
          lineBreakParts: false,
          verticalWriting: false,
          widthHint: null,
          sort: 1,
        },
        {
          id: "col-note",
          sourceKind: "daily_item",
          itemDefinitionId: "item-note",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: false,
          lineBreakParts: false,
          verticalWriting: false,
          widthHint: null,
          sort: 2,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context.itemDefinitions = [
      {
        id: "item-note",
        key: "note",
        name: "連絡",
        valueType: "text",
        targetGroupId: null,
        targetPlatformAxis: null,
        options: [],
      },
    ] as never;
    base.context.badges = BADGES as never;
    return base;
  };

  it("freezes movement marks at issue time", () => {
    const data = docInput();
    const event = data.range.days[0]!.events[0]!;
    Object.assign(event, { startsOn: "2026-11-02", movedFrom: "2026-10-31", movementOrigin: true });
    const source = renderPublicationDocument(data);
    delete event["movementOrigin"];
    const destination = renderPublicationDocument(data);
    delete event["movedFrom"];
    expect(renderPublicationDocument(data)).not.toContain("から移動");
    expect(source).toContain("<s>避難訓練</s> <small>→ 11月2日へ移動</small>");
    expect(destination).toContain("<small>10月31日から移動</small>");
  });
  it("freezes cancellation in the issued HTML without striking the time or badge", () => {
    const data = docInput();
    const event = data.range.days[0]!.events[0]!;
    event["cancelled"] = true;
    const issued = renderPublicationDocument(data);
    event["cancelled"] = false;
    expect(renderPublicationDocument(data)).not.toContain(">中止<");
    expect(issued).toContain('<span class="entry-badge">中止</span> <s>避難訓練</s>');
  });

  it("prints an event's badge between its time and its title, in the badge's colour frame", () => {
    const html = renderPublicationDocument(docInput());
    expect(html).toContain(
      '<span class="entry-time"><span class="entry-time-start">09:00〜</span>' +
        '<span class="entry-time-end">10:00</span></span> ' +
        '<span class="entry-badge entry-badge-red">重要！</span> ' +
        '<span class="entry-title">避難訓練</span>',
    );
    // The stylesheet carries the frame, so the badge prints
    // framed even in black and white.
    expect(html).toMatch(/\.entry-badge-red\s*\{[^}]*border-color:\s*#b91c1c/);
    // The plain event carries no badge: exactly two badge
    // spans stand in the document — this event's and the daily
    // value's below (the stylesheet's own colour rules aside).
    expect(html.match(/<span class="entry-badge /g)).toHaveLength(2);
  });

  it("prints a daily value's badge before its text", () => {
    const html = renderPublicationDocument(docInput());
    expect(html).toContain('<span class="entry-badge entry-badge-blue">確認</span> 午後は体育館');
  });

  it("keeps the snapshot text free of the badges", () => {
    const rendered = docInput();
    const d = rendered.range.days[0] as RangeDay;
    const columns = rendered.range.view.columns as never[];
    expect(cellText(d, columns[0] as never, columns as never, rendered.context)).toBe(
      "09:00〜10:00 避難訓練\n職員会議",
    );
    expect(cellText(d, columns[1] as never, columns as never, rendered.context)).toBe(
      "午後は体育館",
    );
  });
});

describe("entries covering several days in the issued document (Issue #267, 論点6)", () => {
  const trip = {
    id: "ev-trip",
    kind: "event",
    title: "修学旅行",
    datePrecision: "range",
    startsOn: "2026-05-13",
    endsOn: "2026-05-15",
    time: null,
  };
  const meeting = {
    id: "ev-meeting",
    kind: "event",
    title: "職員会議",
    datePrecision: "day",
    startsOn: "2026-05-14",
    endsOn: "2026-05-14",
    time: { kind: "clock", startsAt: "09:00" },
  };
  const mayDays = (from: number, to: number): RangeDay[] =>
    Array.from({ length: to - from + 1 }, (_, i) => {
      const d = day(`2026-05-${String(from + i).padStart(2, "0")}`);
      d.events = [trip, meeting].filter((e) => d.date >= e.startsOn && d.date <= e.endsOn) as never;
      return d;
    });
  const docInput = (
    spanStyle: PrintContext["spanStyle"],
    days: RangeDay[] = mayDays(12, 16),
    layout = "month_rows",
  ): RenderPublicationInput => {
    const base = input(layout, days);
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
    if (spanStyle) base.context.spanStyle = spanStyle;
    return base;
  };
  const rowOf = (html: string, dayNum: number): string => {
    const rows = html.split("\n").filter((line) => line.startsWith("<tr"));
    return rows.find((r) => r.includes(`<span class="date-num">${dayNum}</span>`)) ?? "";
  };

  it("keeps the repetition when no school drawing is given", () => {
    const html = renderPublicationDocument(docInput(undefined));
    expect(html).not.toContain('class="span-seg');
    expect(rowOf(html, 14)).toContain("修学旅行");
  });

  it("案C: draws the line down the left edge, the period on the first day, the name quiet after", () => {
    const html = renderPublicationDocument(docInput("line"));
    expect(rowOf(html, 13)).toContain('class="span-cell span-line"');
    expect(rowOf(html, 13)).toContain("span-seg span-seg-line span-head");
    expect(rowOf(html, 13)).toContain("修学旅行 13日〜15日");
    expect(rowOf(html, 14)).toMatch(
      /<div class="span-label span-label-quiet"><span class="span-dot" style="color:#[0-9a-f]{6}"><\/span>修学旅行<\/div>/,
    );
    expect(rowOf(html, 15)).toContain("span-seg-line span-tail");
    expect(rowOf(html, 12)).not.toContain("span-seg");
    expect(rowOf(html, 16)).not.toContain("span-seg");
  });

  it("puts the spanning entry first and the day's other lines under it, right of the drawing", () => {
    const row = rowOf(renderPublicationDocument(docInput("line")), 14);
    // The timed meeting would lead by the time order (#228); the
    // spanning trip stands first now, and the meeting after it.
    expect(row.indexOf("span-label")).toBeLessThan(row.indexOf("職員会議"));
    expect(row).toMatch(/padding-left:12px/);
  });

  it("案A: the name on the first day, an arrow running to the last", () => {
    const html = renderPublicationDocument(docInput("arrow"));
    expect(rowOf(html, 13)).toContain("span-seg-arrow span-head");
    expect(html).not.toContain(".span-seg-arrow.span-head::before");
    expect(html).toContain(".span-seg-arrow.span-tail::after");
    expect(rowOf(html, 13)).toMatch(
      /span-seg-arrow span-head[^>]*color:(#[0-9a-f]+).*--span-color:\1">修学旅行<\/div>/,
    );
    expect(rowOf(html, 14)).not.toContain("span-label");
    expect(rowOf(html, 15)).toContain("span-seg-arrow span-tail");
  });

  it("案B: a frame over the days, one continuous vertical name", () => {
    const html = renderPublicationDocument(docInput("frame"));
    expect(rowOf(html, 13)).toContain('<span class="span-frame-text">修学旅行</span>');
    expect(rowOf(html, 14)).not.toContain("span-frame-text");
    expect(rowOf(html, 13).match(/class="span-frame-text"/g)?.length).toBeGreaterThan(1);
    expect(html).toContain("flex-flow:column wrap");
    expect(html).toMatch(/\.span-seg-frame::before \{[^}]*border-left: [^}]*solid white/);
    expect(rowOf(html, 13)).not.toContain("span-label");
    expect(html).toMatch(/\.span-frame-text\s*\{[^}]*writing-mode:\s*vertical-rl/);
  });

  it("marks a period the issued month cuts", () => {
    const html = renderPublicationDocument(docInput("line", mayDays(14, 20)));
    expect(rowOf(html, 14)).toContain("span-cut-head");
    expect(rowOf(html, 14)).toContain("修学旅行 13日〜15日");
    const early = renderPublicationDocument(docInput("arrow", mayDays(10, 14)));
    expect(rowOf(early, 14)).toContain("span-cut-tail");
    expect(rowOf(early, 14)).toContain("（5月15日まで続く）");
  });

  it("案A anchors a startsBefore span under its label without span-cut-head (Issue #312)", () => {
    const html = renderPublicationDocument(docInput("arrow", mayDays(14, 20)));
    const firstRow = rowOf(html, 14);
    expect(firstRow).toContain("修学旅行（5月13日から）");
    expect(firstRow).toContain("span-seg-arrow span-head");
    expect(firstRow).not.toContain("span-cut-head");
    expect(firstRow).toContain(";top:anchor(--arrow-0 bottom,3px)");

    // Day 2 (shownIndex 1) keeps a full-height shaft without top anchor.
    const secondRow = rowOf(html, 15);
    expect(secondRow).toContain("span-seg-arrow span-tail");
    expect(secondRow).not.toContain("top:anchor(");
    expect(secondRow).not.toContain("span-label");

    // A 1-day slice that starts before and ends after keeps span-cut-tail while using span-head.
    const singleHtml = renderPublicationDocument(docInput("arrow", mayDays(14, 14)));
    const singleRow = rowOf(singleHtml, 14);
    expect(singleRow).toContain("span-seg-arrow span-head span-cut-tail");
    expect(singleRow).not.toContain("span-cut-head");
    expect(singleRow).toContain(";top:anchor(--arrow-0 bottom,3px)");

    // 案B (frame) is unaffected and still uses span-cut-head when cut at the start.
    const frameHtml = renderPublicationDocument(docInput("frame", mayDays(14, 20)));
    expect(rowOf(frameHtml, 14)).toContain("span-seg-frame span-cut-head");
  });

  it("案A starts a timed label's shaft under its first line, the time column (Issue #314)", () => {
    // The trip timed: its label splits into the time column and
    // a title column that may wrap, so the document hands the
    // label's anchor to the time column and the shaft starts
    // under the label's first line instead of under the whole
    // label. An untimed label keeps the anchor on itself.
    const timedTrip = { ...trip, time: { kind: "clock", startsAt: "09:00", endsAt: "16:30" } };
    const days = mayDays(12, 16).map((d) => ({
      ...d,
      events: d.events.map((e) =>
        (e as { id: string }).id === "ev-trip" ? timedTrip : e,
      ) as never,
    }));
    const html = renderPublicationDocument(docInput("arrow", days));
    const start = rowOf(html, 13);
    expect(start).toMatch(
      /<div class="span-label" style="--lane:0;--origin:--arrow-0;[^"]*"><span class="entry-timed"><span class="entry-time">/,
    );
    expect(start).toContain(";top:anchor(--arrow-0 bottom,3px)");
    expect(rowOf(html, 14)).not.toContain("top:anchor(");
    expect(html).toContain(
      ".span-arrow .span-label:not(.v-strip):has(.entry-time) { anchor-name: none; }",
    );
    expect(html).toContain(
      ".span-arrow .span-label:not(.v-strip) .entry-time { anchor-name: var(--origin); }",
    );
    // The whole label stays the anchor of an untimed label.
    expect(html).toMatch(/\.span-arrow \.span-label \{\s*anchor-name: var\(--origin\);/);
  });

  it("leaves the two-column student table repeating, as its screen does", () => {
    const html = renderPublicationDocument(docInput("line", mayDays(12, 16), "two_column"));
    expect(html).not.toContain('class="span-cell');
  });

  it("draws the spans in a column standing in vertical writing, its lines as strips", () => {
    const base = docInput("line");
    (base.range.view.columns[0] as unknown as { verticalWriting: boolean }).verticalWriting = true;
    const row = rowOf(renderPublicationDocument(base), 14);
    expect(row).toContain('class="span-cell span-line"');
    expect(row).toContain("span-seg span-seg-line");
    expect(row).toMatch(
      /<span class="cell-vertical"><span class="v-strip span-label span-label-quiet">.*修学旅行<\/span><span class="v-strip">.*職員会議<\/span><\/span>/,
    );
  });

  it("draws the line and the arrow without backgrounds, so they print with backgrounds off", () => {
    for (const style of ["line", "arrow", "frame"] as const) {
      const html = renderPublicationDocument(docInput(style));
      const rules = html
        .split("\n")
        .filter((line) => /^(td\.)?\.?span-|^\.span-/.test(line.trim()));
      expect(rules.length).toBeGreaterThan(5);
      for (const rule of rules) expect(rule).not.toMatch(/background/);
      expect(html).toMatch(/\.span-seg-line \{[^}]*border-left: 4px solid currentColor/);
      expect(html).toMatch(/\.span-seg-arrow \{[^}]*border-left: 2px solid currentColor/);
    }
  });

  it("keeps the snapshot's cell text the same on every day", () => {
    const base = docInput("line");
    const text = cellText(
      base.range.days[2] as RangeDay,
      base.range.view.columns[0] as never,
      base.range.view.columns as never,
      base.context,
    );
    expect(text).toContain("修学旅行");
  });
});

describe("a title's leading 【名前】 in the issued document (Issue #317)", () => {
  const STAFF = [
    { id: "t1", name: "佐藤" },
    { id: "t2", name: "田中 一郎" },
  ];

  const namedDay = () => {
    const d = day("2026-11-16");
    d.events = [
      {
        id: "ev-named",
        kind: "event",
        title: "【佐藤】出張",
        time: { kind: "clock", startsAt: "09:00", endsAt: "10:00" },
        badgeId: null,
      },
      { id: "ev-class", kind: "event", title: "【中】職員会議", time: null, badgeId: null },
      { id: "ev-spaced", kind: "event", title: "【田中一郎】研修", time: null, badgeId: null },
      { id: "ev-later", kind: "event", title: "研修【佐藤】", time: null, badgeId: null },
    ] as never;
    d.dailyValues = [
      {
        id: "dv-1",
        date: "2026-11-16",
        itemDefinitionId: "item-note",
        targetId: null,
        targetRef: null,
        slot: "all_day",
        valueText: "【佐藤】が担当",
        valueTime: null,
        valueTimeEnd: null,
        valueNumber: null,
        valueBoolean: null,
        valueOptionId: null,
        valuePersonId: null,
        textColor: null,
        bold: false,
        badgeId: null,
      },
    ] as never;
    return d;
  };

  const docInput = (
    layout = "month_rows",
    style: PrintContext["nameMarkStyle"] | null = "rounded",
  ): RenderPublicationInput => {
    const base = input(layout, [namedDay()]);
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
          lineBreakParts: false,
          verticalWriting: false,
          widthHint: null,
          sort: 1,
        },
        {
          id: "col-note",
          sourceKind: "daily_item",
          itemDefinitionId: "item-note",
          dutyDefinitionId: null,
          targetGroupId: null,
          groupSameValues: false,
          lineBreakParts: false,
          verticalWriting: false,
          widthHint: null,
          sort: 2,
        },
      ],
    } as unknown as ViewDefinitionWithColumns;
    base.context.itemDefinitions = [
      {
        id: "item-note",
        key: "note",
        name: "連絡",
        valueType: "text",
        targetGroupId: null,
        targetPlatformAxis: null,
        options: [],
      },
    ] as never;
    base.context.staff = STAFF as never;
    if (style) base.context.nameMarkStyle = style;
    return base;
  };

  it("prints a roster name in the rounded box, after the time column", () => {
    const html = renderPublicationDocument(docInput());
    expect(html).toContain(
      '<span class="entry-time-end">10:00</span></span> ' +
        '<span class="entry-title"><span class="name-mark name-mark-rounded">佐藤</span>出張</span>',
    );
    // Matched as typed names are: blanks do not count.
    expect(html).toContain('<span class="name-mark name-mark-rounded">田中一郎</span>研修');
    // The stylesheet draws the frame.
    expect(html).toMatch(/\.name-mark-rounded\s*\{[^}]*border-radius:\s*5px/);
  });

  it("keeps a name inside its cell, wrapping only one wider than it (Issue #379)", () => {
    const html = renderPublicationDocument(docInput("calendar_grid"));
    // The calendar's columns are fixed, so a nowrap name ran
    // over the next day. break-word leaves the content-sized
    // tables' least widths alone; anywhere would shrink their
    // columns until every name broke.
    const mark = /^\.name-mark \{([^}]*)\}/m.exec(html)?.[1] ?? "";
    expect(mark).toMatch(/box-sizing:\s*border-box/);
    expect(mark).toMatch(/max-width:\s*100%/);
    expect(mark).toMatch(/white-space:\s*normal/);
    expect(mark).toMatch(/word-break:\s*keep-all/);
    expect(mark).toMatch(/overflow-wrap:\s*break-word/);
    // An upright name runs down its strip in one line, as before.
    expect(html).toMatch(
      /\.v-strip \.name-mark, \.span-frame-text \.name-mark \{[^}]*max-width:\s*none;[^}]*white-space:\s*nowrap/,
    );
  });

  it("leaves classification marks, later marks and daily values as written", () => {
    const html = renderPublicationDocument(docInput());
    expect(html).toContain("【中】職員会議");
    expect(html).toContain("研修【佐藤】");
    expect(html).toContain("【佐藤】が担当");
    expect(html.match(/<span class="name-mark /g)).toHaveLength(2);
  });

  it("prints each style's characters or frame", () => {
    const expected: Record<string, string> = {
      corner: '<span class="name-mark name-mark-corner">【佐藤】</span>出張',
      paren: '<span class="name-mark name-mark-paren">（佐藤）</span>出張',
      bracket: '<span class="name-mark name-mark-bracket">［佐藤］</span>出張',
      box: '<span class="name-mark name-mark-box">佐藤</span>出張',
      ellipse: '<span class="name-mark name-mark-ellipse">佐藤</span>出張',
    };
    for (const [style, html] of Object.entries(expected)) {
      expect(renderPublicationDocument(docInput("month_rows", style as never))).toContain(html);
    }
  });

  it("prints titles as written for a caller that names no frame", () => {
    const html = renderPublicationDocument(docInput("month_rows", null));
    expect(html).toContain("【佐藤】出張");
    expect(html).not.toContain('<span class="name-mark ');
  });

  it("frames the calendar's lines too, their time left as text", () => {
    const html = renderPublicationDocument(docInput("calendar_grid"));
    expect(html).toContain(
      '09:00〜10:00 <span class="name-mark name-mark-rounded">佐藤</span>出張',
    );
  });

  it("keeps the snapshot text as stored", () => {
    const rendered = docInput();
    const d = rendered.range.days[0] as RangeDay;
    const columns = rendered.range.view.columns as never[];
    expect(cellText(d, columns[0] as never, columns as never, rendered.context)).toContain(
      "09:00〜10:00 【佐藤】出張",
    );
    expect(calendarDayText(d, columns as never, rendered.context)).toContain("【佐藤】出張");
  });
});

describe("the month table's leaves gathered on paper (Issue #387)", () => {
  const leave = (n: number, extra: Record<string, unknown> = {}) => ({
    id: `leave-${n}`,
    staffId: `s${n}`,
    fromDate: "2026-11-16",
    toDate: "2026-11-16",
    kind: "leave",
    subdivisionKey: "annual",
    time: { kind: "all_day" },
    ...extra,
  });
  const afternoon = { kind: "clock", startsAt: "13:25", endsAt: "16:40" };
  const crowded = [
    leave(1),
    leave(2, { time: afternoon }),
    leave(3, { textColor: "red" }),
    leave(4, { time: afternoon }),
    leave(5),
  ];
  const doc = (
    absences: Record<string, unknown>[],
    layout = "month_rows",
    context: Record<string, unknown> = {},
    columnExtra: Record<string, unknown> = {},
  ) => {
    const d = { ...day("2026-11-16"), absences: absences as never };
    const base = input(layout, [d]);
    const column = {
      id: "col-leave",
      sourceKind: "daily_item",
      itemDefinitionId: "item-leave",
      sort: 1,
      ...columnExtra,
    };
    (base.range.view as unknown as { columns: unknown[] }).columns = [column];
    Object.assign(base.context, {
      itemDefinitions: [{ id: "item-leave", key: "leave", valueType: "event_list", options: [] }],
      kindTemplates: [
        {
          key: "leave",
          name: "休暇",
          subjectKind: "absence",
          kindCode: "leave",
          displaySource: "person",
        },
      ],
      absenceSubdivisions: [{ code: "leave", key: "annual", label: "年休" }],
      staff: ["出藤", "小山", "寺井", "江守", "吉村"].map((name, i) => ({ id: `s${i + 1}`, name })),
      nameMarkStyle: "rounded",
      ...context,
    });
    const html = renderPublicationDocument(base);
    const lines = [...html.matchAll(/<div class="entry-line[^"]*">(.*?)<\/div>/g)].map((m) =>
      (m[1] as string).replace(/<[^>]+>/g, ""),
    );
    return { html, lines, text: cellText(d, column as never, [column] as never, base.context) };
  };

  it("prints one line a time and classification, with or without the span drawing", () => {
    for (const context of [{}, { spanStyle: "line" }]) {
      const { html, lines } = doc(crowded, "month_rows", context);
      expect(lines).toEqual(["13:25〜16:40 小山・江守（年休）", "出藤・寺井・吉村 年休1日"]);
      expect(html.match(/<span class="name-mark name-mark-rounded">/g)).toHaveLength(5);
      // A name keeps its own colour; the shared words stay plain.
      expect(html).toContain('<span class="leave-name entry-color-red">');
      expect(html).not.toContain('leave-gathered entry-color-red"');
    }
  });

  it("keeps the compared text one line a leave", () => {
    expect(doc(crowded).text.split("\n")).toEqual([
      "13:25〜16:40 小山（年休）",
      "13:25〜16:40 江守（年休）",
      "出藤 年休1日",
      "寺井 年休1日",
      "吉村 年休1日",
    ]);
  });

  it("changes neither a day of two leaves nor the other tables", () => {
    expect(doc([leave(1), leave(3)]).lines).toEqual(["出藤 年休1日", "寺井 年休1日"]);
    expect(doc(crowded, "week_rows").lines).toHaveLength(5);
    expect(doc(crowded, "month_rows", {}, { verticalWriting: true }).html).not.toContain(
      '<div class="entry-line leave-gathered',
    );
  });
});
