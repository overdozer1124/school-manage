import { describe, expect, it } from "vitest";
import { DEV_BOOTSTRAP, createDevApi } from "../src/devAdapter";
import { periodChoicesOf } from "../src/detail/TimeEditor";
import {
  absenceDisplayEntries,
  absenceLineText,
  absenceTimeText,
  anchorForPickedMonth,
  anchorForPickedYear,
  anchorForYearSwitch,
  dailyCellParts,
  dailyCellStyledParts,
  dailyCellText,
  dayAttributeText,
  dayMark,
  dayPeriodBands,
  entryClockSpan,
  entryPeriod,
  entryStyleClassName,
  entryStyleOf,
  eventCellLines,
  eventTimeText,
  formatIssuedAt,
  localToday,
  matchRoleByName,
  monthEndOf,
  monthNavLabel,
  participantCandidates,
  periodFormOf,
  provisionalLineText,
  rangeFor,
  roleHoldersOn,
  schoolYearListRange,
  schoolYearOf,
  showEventTimeOf,
  showWeekdayOf,
  truncateEntriesOf,
  weekendColorOf,
  stepAnchor,
  timelineNavLabel,
  timelineRange,
  undecidedForMonth,
  weekNavLabel,
  weekSpanOf,
} from "../src/lib";
import type { RangeDayData, ViewDefinitionData } from "../src/types";

// Pure rendering helpers (Issue #34): the date order of the periods,
// the day marks, the same-value grouping through Issue #32's pure
// function, and the undecided section's month filter.
const monthView = DEV_BOOTSTRAP.views[0] as ViewDefinitionData;
const weekView = DEV_BOOTSTRAP.views[1] as ViewDefinitionData;

describe("period ranges", () => {
  it("a month view spans the whole month, in ascending date order", () => {
    expect(rangeFor(monthView, "2026-11-15")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthEndOf("2027-02-10")).toBe("2027-02-28");
    expect(monthEndOf("2028-02-10")).toBe("2028-02-29");
  });

  it("a two-week view starts on Monday and spans 14 days", () => {
    // 2026-11-15 is a Sunday; its week starts Monday 2026-11-09.
    expect(weekSpanOf(weekView)).toBe(14);
    expect(rangeFor(weekView, "2026-11-15")).toEqual({ from: "2026-11-09", to: "2026-11-22" });
  });

  it("stepping moves by one month or by the week's span", () => {
    expect(stepAnchor(monthView, "2026-11-01", 1)).toBe("2026-12-01");
    expect(stepAnchor(monthView, "2026-11-01", -1)).toBe("2026-10-01");
    expect(stepAnchor(weekView, "2026-11-09", 1)).toBe("2026-11-23");
    expect(stepAnchor(weekView, "2026-11-09", -1)).toBe("2026-10-26");
  });
});

describe("the head's period move (Issue #242)", () => {
  // The reader stands in December 2026 — school year 2026,
  // which runs to March 2027.
  const today = "2026-12-17";

  it("names a month of the current school year by the month alone, January to March included", () => {
    expect(monthNavLabel("2026-12-01", today)).toBe("12月");
    expect(monthNavLabel("2027-01-01", today)).toBe("1月");
    expect(monthNavLabel("2027-03-01", today)).toBe("3月");
    expect(monthNavLabel("2026-04-01", today)).toBe("4月");
  });

  it("names a month of another school year with its calendar year", () => {
    expect(monthNavLabel("2027-04-01", today)).toBe("2027年4月");
    expect(monthNavLabel("2025-12-01", today)).toBe("2025年12月");
    expect(monthNavLabel("2028-01-01", today)).toBe("2028年1月");
  });

  it("names the week forms by their spans' ends", () => {
    expect(weekNavLabel("2026-12-14", "2026-12-20")).toBe("12/14〜12/20");
    expect(weekNavLabel("2026-12-28", "2027-01-10")).toBe("12/28〜1/10");
    expect(timelineNavLabel("2026-12-14")).toBe("12/14〜");
  });

  it("lands a picked month on its first day: the month table shows that month", () => {
    const anchor = anchorForPickedMonth(2027, 1);
    expect(anchor).toBe("2027-01-01");
    expect(rangeFor(monthView, anchor)).toEqual({ from: "2027-01-01", to: "2027-01-31" });
  });

  it("lands a picked month on its first day: the week table shows the month's first week", () => {
    // January 2027 starts on a Friday; its first week is the
    // week holding the 1st, from Monday 2026-12-28.
    const anchor = anchorForPickedMonth(2027, 1);
    expect(rangeFor(weekView, anchor)).toEqual({ from: "2026-12-28", to: "2027-01-10" });
  });

  it("lands a picked school year on its April 1", () => {
    expect(anchorForPickedYear(2027)).toBe("2027-04-01");
  });
});

describe("the head's school-year move (Issue #252)", () => {
  const yearView = DEV_BOOTSTRAP.views.find(
    (v) => v.layout === "year_columns",
  ) as ViewDefinitionData;

  it("keeps the month and changes only the year, on the month tables (論点4)", () => {
    expect(anchorForYearSwitch(monthView, "2026-12-15", 2025)).toBe("2025-12-01");
    expect(anchorForYearSwitch(monthView, "2026-12-15", 2027)).toBe("2027-12-01");
    // January stands in the next calendar year of its school
    // year: 2026年度's January is January 2027, 2025年度's is
    // January 2026.
    expect(anchorForYearSwitch(monthView, "2027-01-15", 2025)).toBe("2026-01-01");
    // A month-end anchor never rolls the month over: the
    // month tables land on the picked month's 1st, from a
    // January 31st and from a leap year's February 29th alike.
    expect(anchorForYearSwitch(monthView, "2027-01-31", 2025)).toBe("2026-01-01");
    expect(anchorForYearSwitch(monthView, "2028-02-29", 2026)).toBe("2027-02-01");
  });

  it("keeps the week's place in the month, on the week tables (論点4)", () => {
    // The week from Monday 2026-12-14 is the third week counted
    // from the week holding December's 1st (which starts Monday
    // 11/30). December 2025's 1st is itself a Monday, so the
    // third such week starts Monday 2025-12-15.
    expect(anchorForYearSwitch(weekView, "2026-12-14", 2025)).toBe("2025-12-15");
    expect(rangeFor(weekView, "2025-12-15")).toEqual({ from: "2025-12-15", to: "2025-12-28" });
  });

  it("keeps the anchor inside the picked month, at April's first week and March's end", () => {
    // April 2027's first week starts on Monday 2027-03-29, in
    // the previous month: the anchor lands on the 1st instead,
    // so the shown school year and month are the picked ones,
    // and the range still opens on that first week.
    const april = anchorForYearSwitch(weekView, "2026-04-01", 2027);
    expect(april).toBe("2027-04-01");
    expect(schoolYearOf(april)).toBe(2027);
    expect(rangeFor(weekView, april)).toEqual({ from: "2027-03-29", to: "2027-04-11" });
    // March 2026's anchor week is its sixth; March 2027 has
    // five, so the anchor lands on its last day — a day of its
    // final week — instead of running on into April.
    const march = anchorForYearSwitch(weekView, "2026-03-31", 2026);
    expect(march).toBe("2027-03-31");
    expect(schoolYearOf(march)).toBe(2026);
    expect(rangeFor(weekView, march)).toEqual({ from: "2027-03-29", to: "2027-04-11" });
  });

  it("counts the timeline's weeks from its own week-start weekday", () => {
    const timeline = DEV_BOOTSTRAP.views.find((v) => v.layout === "week_timeline");
    if (!timeline) throw new Error("the fixture has no timeline view");
    const sundayTimeline: ViewDefinitionData = {
      ...timeline,
      layoutParams: { weekStart: "sun" },
    };
    // Sunday-start weeks: the week of Sunday 2026-04-05 is
    // April's second (its first starts Sunday 2026-03-29), so
    // the switch lands on Sunday 2027-04-04 — where the Monday
    // reckoning would have put the anchor in March.
    const switched = anchorForYearSwitch(sundayTimeline, "2026-04-05", 2027);
    expect(switched).toBe("2027-04-04");
    expect(timelineRange(sundayTimeline, switched)).toEqual({
      from: "2027-04-04",
      to: "2027-04-10",
    });
    // And a December switch under the same start: the third
    // Sunday-week of December 2026 lands on Sunday 2025-12-14
    // a year back, not on the Monday the rows would name.
    expect(anchorForYearSwitch(sundayTimeline, "2026-12-14", 2025)).toBe("2025-12-14");
  });

  it("opens the picked year from its April, on the year tables", () => {
    expect(anchorForYearSwitch(yearView, "2026-12-15", 2027)).toBe("2027-04-01");
  });

  it("ranges the year list from the oldest recorded year to the year after the current one (論点3)", () => {
    expect(schoolYearListRange(2024, "2026-12-17")).toEqual({ from: 2024, to: 2027 });
    expect(schoolYearListRange(null, "2026-12-17")).toEqual({ from: 2026, to: 2027 });
    expect(schoolYearListRange(2026, "2026-12-17")).toEqual({ from: 2026, to: 2027 });
    // January 2027 stands in school year 2026, whose next year
    // is 2027.
    expect(schoolYearListRange(2025, "2027-01-10")).toEqual({ from: 2025, to: 2027 });
  });

  it("reads each view's period form from its layout", () => {
    expect(periodFormOf(monthView)).toBe("month");
    expect(periodFormOf(weekView)).toBe("week");
    expect(periodFormOf(yearView)).toBe("year");
  });
});

describe("provisional lines (Issue #200)", () => {
  const named = {
    kind: "other",
    kindLabel: "出張",
    title: "山田太郎（出張）",
    purpose: null as string | null,
    locationId: null as string | null,
    locationText: null as string | null,
    assignees: [{ kind: "free_text", name: "山田太郎", role: "出張者" }],
  };

  it("a name with nothing else reads as the name alone", () => {
    expect(provisionalLineText(named, DEV_BOOTSTRAP)).toBe("山田太郎");
  });

  it("a purpose joins the name, and a place follows in brackets", () => {
    expect(provisionalLineText({ ...named, purpose: "県教委研修" }, DEV_BOOTSTRAP)).toBe(
      "山田太郎 県教委研修",
    );
    expect(
      provisionalLineText({ ...named, purpose: "県教委研修", locationText: "県庁" }, DEV_BOOTSTRAP),
    ).toBe("山田太郎 県教委研修（県庁）");
    expect(provisionalLineText({ ...named, locationText: "県庁" }, DEV_BOOTSTRAP)).toBe(
      "山田太郎（県庁）",
    );
  });

  it("a master location is read by its name", () => {
    const gym = DEV_BOOTSTRAP.locations.find((l) => l.name === "体育館");
    expect(gym).toBeDefined();
    expect(provisionalLineText({ ...named, locationId: gym?.id ?? null }, DEV_BOOTSTRAP)).toBe(
      "山田太郎（体育館）",
    );
  });

  it("a title-only entry reads as its title, purpose or not", () => {
    expect(
      provisionalLineText(
        { ...named, title: "生徒指導担当者部会", assignees: [], purpose: "県教委研修" },
        DEV_BOOTSTRAP,
      ),
    ).toBe("生徒指導担当者部会");
  });
});

function day(partial: Partial<RangeDayData> & { date: string }): RangeDayData {
  return {
    day: {
      date: partial.date,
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
    ...partial,
  };
}

describe("day marks (colour plus text, DESIGN 9.1)", () => {
  it("a Saturday is marked sat, a Sunday holiday-kind, a weekday plain", () => {
    expect(dayMark(day({ date: "2026-11-14" }), []).kind).toBe("sat"); // Saturday
    expect(dayMark(day({ date: "2026-11-15" }), []).kind).toBe("holiday"); // Sunday
    expect(dayMark(day({ date: "2026-11-16" }), []).kind).toBe(""); // Monday
  });

  it("a view that turns the weekend colour off leaves plain weekends uncoloured, holidays red (Issue #249)", () => {
    const off = { weekendColor: false };
    expect(dayMark(day({ date: "2026-11-14" }), [], off).kind).toBe("");
    expect(dayMark(day({ date: "2026-11-15" }), [], off).kind).toBe("");
    // A Sunday is still a day off: closed is its meaning, not its colour.
    expect(dayMark(day({ date: "2026-11-15" }), [], off).closed).toBe(true);
    const holiday = day({
      date: "2026-11-03",
      holidays: [{ id: "h1", date: "2026-11-03", name: "文化の日", kind: "national_holiday" }],
    });
    expect(dayMark(holiday, [], off).kind).toBe("holiday");
  });

  it("a weekday holiday is marked by name as well as by kind", () => {
    const mark = dayMark(
      day({
        date: "2026-11-03", // Tuesday, 文化の日
        holidays: [{ id: "h1", date: "2026-11-03", name: "文化の日", kind: "national_holiday" }],
        day: {
          date: "2026-11-03",
          dayType: "closed_day",
          dayTypeLabel: null,
          dayScheduleId: null,
          weekdaySwap: null,
          note: null,
          source: "default",
        },
      }),
      [],
    );
    expect(mark.kind).toBe("holiday");
    expect(mark.sub).toContain("文化の日");
    expect(mark.closed).toBe(true);
  });

  it("a recorded day type and pattern code appear in the sub-line", () => {
    const mark = dayMark(
      day({
        date: "2026-11-16",
        day: {
          date: "2026-11-16",
          dayType: "event_day",
          dayTypeLabel: null,
          dayScheduleId: "pattern-a",
          weekdaySwap: null,
          note: null,
          source: "recorded",
        },
      }),
      [{ id: "pattern-a", code: "A", name: "A日課" }],
    );
    expect(mark.sub).toContain("行事日");
    expect(mark.sub).toContain("A日課");
  });

  // Issue #315: the sub-line leaves 休業日 out — and only 休業日.
  const typed = (date: string, dayType: string, extra: Record<string, unknown> = {}) =>
    day({
      date,
      day: {
        date,
        dayType,
        dayTypeLabel: null,
        dayScheduleId: null,
        weekdaySwap: null,
        note: null,
        source: "recorded",
        ...extra,
      },
    });

  it("a closed day's sub-line does not name 休業日, while the tint's closed flag stays (Issue #315)", () => {
    const sunday = dayMark(typed("2026-11-15", "closed_day"), []);
    expect(sunday.sub).toBe("");
    expect(sunday.closed).toBe(true);
    expect(sunday.kind).toBe("holiday");
    const saturday = dayMark(typed("2026-11-14", "closed_day"), []);
    expect(saturday.sub).not.toContain("休業日");
    expect(saturday.kind).toBe("sat");
    expect(saturday.closed).toBe(true);
    // A weekday closed day keeps its closed tint without the word.
    const weekday = dayMark(typed("2026-11-16", "closed_day"), []);
    expect(weekday.sub).toBe("");
    expect(weekday.closed).toBe(true);
  });

  it("a closed day keeps the holiday name, the school's own label and the pattern code (Issue #315)", () => {
    const mark = dayMark(
      {
        ...typed("2026-11-03", "closed_day", {
          dayTypeLabel: "創立記念日",
          dayScheduleId: "pattern-a",
        }),
        holidays: [{ id: "h1", date: "2026-11-03", name: "文化の日", kind: "national_holiday" }],
      },
      [{ id: "pattern-a", code: "A", name: "A日課" }],
    );
    expect(mark.sub).toBe("文化の日 創立記念日 A日課");
  });

  it("the other day types still stand in the sub-line (Issue #315)", () => {
    expect(dayMark(typed("2026-11-16", "event_day"), []).sub).toBe("行事日");
    expect(dayMark(typed("2026-11-16", "exam_day"), []).sub).toBe("試験日");
    expect(dayMark(typed("2026-11-16", "long_vacation"), []).sub).toBe("長期休業");
    expect(dayMark(typed("2026-11-16", "make_up_day"), []).sub).toBe("振替授業日");
  });

  it("the 日の種別 column still names 休業日 (Issue #315 changes the date's sub-line only)", () => {
    expect(dayAttributeText(typed("2026-11-16", "closed_day"))).toBe("休業日");
  });
});

describe("same-value grouping in a cell (Issue #32's pure function)", () => {
  it("groups inherited lunch grades, respects line breaks and restores the default", async () => {
    const api = createDevApi();
    const date = "2026-11-02";
    const itemDefinitionId = "item-lunch";
    const column = monthView.columns.find((c) => c.itemDefinitionId === itemDefinitionId)!;
    const read = async (lineBreakParts = false) => {
      const range = await api.getRange({ from: date, to: date, viewId: monthView.id });
      return dailyCellText(range.days[0]!, { ...column, lineBreakParts }, DEV_BOOTSTRAP);
    };
    const input = { date, itemDefinitionId, target: { axis: "grade" as const, id: "grade-6" } };
    expect(await read()).toBe("○");
    await api.setDailyValue({ ...input, value: "no" });
    expect(await read()).toBe("1～5年 ○／6年 ×");
    expect(await read(true)).toBe("1～5年 ○\n6年 ×");
    await api.deleteDailyValue(input);
    expect(await read()).toBe("○");
  });

  it("groups consecutive grades sharing a dismissal time, and splits the rest", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-02",
      to: "2026-11-02",
      viewId: "view-month-staff",
    });
    const monday = range.days[0] as RangeDayData; // 2026-11-02 is a Monday (split day)
    const dismissal = DEV_BOOTSTRAP.views[0]?.columns.find(
      (c) => c.itemDefinitionId === "item-dismissal",
    );
    expect(dismissal).toBeDefined();
    expect(dailyCellText(monday, dismissal as NonNullable<typeof dismissal>, DEV_BOOTSTRAP)).toBe(
      "1～3年 14:30／4～6年 15:20",
    );
  });

  it("shows one range when every grade shares the value", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-03",
      to: "2026-11-05",
      viewId: "view-month-staff",
    });
    const thursday = range.days[2] as RangeDayData; // 2026-11-05, a Thursday (single time)
    const dismissal = DEV_BOOTSTRAP.views[0]?.columns.find(
      (c) => c.itemDefinitionId === "item-dismissal",
    );
    expect(dailyCellText(thursday, dismissal as NonNullable<typeof dismissal>, DEV_BOOTSTRAP)).toBe(
      "1～6年 14:30",
    );
  });

  it("does not group when the column switches grouping off", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-02",
      to: "2026-11-02",
      viewId: "view-month-staff",
    });
    const monday = range.days[0] as RangeDayData;
    const dismissal = DEV_BOOTSTRAP.views[0]?.columns.find(
      (c) => c.itemDefinitionId === "item-dismissal",
    );
    const off = { ...(dismissal as NonNullable<typeof dismissal>), groupSameValues: false };
    expect(dailyCellText(monday, off, DEV_BOOTSTRAP)).toBe(
      "1年 14:30／2年 14:30／3年 14:30／4年 15:20／5年 15:20／6年 15:20",
    );
  });

  it("stands the parts one per line when the column asks for it (Issue #240)", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-02",
      to: "2026-11-02",
      viewId: "view-month-staff",
    });
    const monday = range.days[0] as RangeDayData;
    const dismissal = DEV_BOOTSTRAP.views[0]?.columns.find(
      (c) => c.itemDefinitionId === "item-dismissal",
    );
    const breaking = {
      ...(dismissal as NonNullable<typeof dismissal>),
      lineBreakParts: true,
    };
    // One grouped part per line, and no "／" anywhere.
    expect(dailyCellText(monday, breaking, DEV_BOOTSTRAP)).toBe("1～3年 14:30\n4～6年 15:20");
    expect(dailyCellParts(monday, breaking, DEV_BOOTSTRAP)).toEqual([
      "1～3年 14:30",
      "4～6年 15:20",
    ]);
  });

  it("stands every target on its own line when grouping is off and lines break (Issue #240)", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-02",
      to: "2026-11-02",
      viewId: "view-month-staff",
    });
    const monday = range.days[0] as RangeDayData;
    const dismissal = DEV_BOOTSTRAP.views[0]?.columns.find(
      (c) => c.itemDefinitionId === "item-dismissal",
    );
    const both = {
      ...(dismissal as NonNullable<typeof dismissal>),
      groupSameValues: false,
      lineBreakParts: true,
    };
    expect(dailyCellText(monday, both, DEV_BOOTSTRAP)).toBe(
      "1年 14:30\n2年 14:30\n3年 14:30\n4年 15:20\n5年 15:20\n6年 15:20",
    );
  });
});

describe("issued-at formatting (Issue #41 review)", () => {
  it("converts the recorded UTC instant into the reader's zone", () => {
    // 2026-11-16 21:51 UTC is 2026-11-17 06:51 in Japan: the
    // date rolls over, which is exactly what slicing the string
    // got wrong. The zone is pinned, so the answer is the same
    // on any machine.
    expect(formatIssuedAt("2026-11-16T21:51:00.000Z", "Asia/Tokyo")).toBe("2026-11-17 06:51");
    expect(formatIssuedAt("2026-11-16T21:51:00.000Z", "UTC")).toBe("2026-11-16 21:51");
  });

  it("an unparseable value is shown as it came", () => {
    expect(formatIssuedAt("not-a-date", "Asia/Tokyo")).toBe("not-a-date");
  });
});

describe("a day pattern with no periods (Issue #104)", () => {
  it("offers no period choices and still marks the day, without throwing", () => {
    // A stored pattern whose period rows are gone reaches the
    // screen with an empty periods list; the helpers that read
    // times and ranges out of the periods must take the empty
    // array in stride.
    const bootstrap = {
      ...DEV_BOOTSTRAP,
      masters: {
        ...DEV_BOOTSTRAP.masters,
        dayPatterns: [{ id: "pattern-empty", code: "Z", name: "時限のない日課", periods: [] }],
      },
    };
    expect(periodChoicesOf(bootstrap, "pattern-empty")).toEqual([]);
    const mark = dayMark(
      day({
        date: "2026-11-16",
        day: {
          date: "2026-11-16",
          dayType: "class_day",
          dayTypeLabel: null,
          dayScheduleId: "pattern-empty",
          weekdaySwap: null,
          note: null,
          source: "recorded",
        },
      }),
      bootstrap.masters.dayPatterns,
    );
    expect(mark.sub).toContain("Z日課");
  });
});

describe("undecided section", () => {
  it("shows the anchor month's group and the fully undecided group, not other months'", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    const titles = undecidedForMonth(range, "2026-11-15").map((e) => e["title"]);
    expect(titles).toEqual(["作品展", "研究発表会"]);
    // December shows only the fully undecided group.
    const december = undecidedForMonth(range, "2026-12-01").map((e) => e["title"]);
    expect(december).toEqual(["研究発表会"]);
  });
});

describe("today on this device", () => {
  it("is the local calendar date, zero-padded", () => {
    expect(localToday(new Date(2026, 0, 5, 0, 0))).toBe("2026-01-05");
    expect(localToday(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });
});

describe("leave slots lines (Issue #202)", () => {
  const leaveBySlots = {
    staffId: "teacher-1",
    kind: "leave",
    subdivisionKey: "annual",
    purpose: null,
    time: {
      kind: "leave_slots",
      slotIds: ["slot-3", "slot-2"],
      hoursBefore: 1,
      hoursAfter: null,
      startsBefore: null,
      startsAfter: null,
    },
  };

  it("reads the name and the composed slots text, without brackets", () => {
    expect(absenceLineText(leaveBySlots, DEV_BOOTSTRAP)).toBe("12:25〜16:40 田中先生 1h＋年休②③");
  });

  it("a restricted record (no subdivisionKey) names the generic word, marks unchanged", () => {
    const restricted = {
      staffId: leaveBySlots.staffId,
      kind: leaveBySlots.kind,
      purpose: leaveBySlots.purpose,
      time: leaveBySlots.time,
    };
    expect(absenceLineText(restricted, DEV_BOOTSTRAP)).toBe("12:25〜16:40 田中先生 1h＋休暇②③");
  });

  it("a whole-day leave reads its classification as 1日, without brackets (Issue #345)", () => {
    expect(absenceLineText({ ...leaveBySlots, time: { kind: "all_day" } }, DEV_BOOTSTRAP)).toBe(
      "田中先生 年休1日",
    );
  });

  it("places the entry on the timeline by its slots' span", () => {
    const day = {
      date: "2026-11-10",
      day: { dayScheduleId: "pattern-a" },
      holidays: [],
      events: [],
      absences: [],
      entryOrder: [],
      dailyValues: [],
      dutyAssignments: [],
    } as RangeDayData;
    const bands = dayPeriodBands(DEV_BOOTSTRAP, day);
    // ②③ with an hour before widening to the pattern's start:
    // the block runs 08:50 (the fixture pattern's first band)
    // to 16:40 (③'s end).
    expect(entryClockSpan(leaveBySlots, bands, DEV_BOOTSTRAP.leaveSlots)).toEqual({
      start: 8 * 60 + 50,
      end: 16 * 60 + 40,
    });
    expect(entryPeriod(leaveBySlots, bands, DEV_BOOTSTRAP.leaveSlots)).toBe(1);
    // Without the slots master handed over, there is no placement.
    expect(entryClockSpan(leaveBySlots, bands)).toBeNull();
  });
});

describe("absence line times (Issue #225)", () => {
  const trip = (time: Record<string, unknown>) => ({
    staffId: "teacher-1",
    kind: "business_trip",
    subdivisionKey: null,
    purpose: "県教研大会",
    location: "県庁",
    time,
  });
  const leave = (time: Record<string, unknown>) => ({
    staffId: "teacher-1",
    kind: "leave",
    subdivisionKey: "annual",
    purpose: null,
    time,
  });
  const clock = { kind: "clock", startsAt: "09:00", endsAt: "14:00" };

  it("leads a trip's line with its clock range, as an event's line is led", () => {
    expect(absenceLineText(trip(clock), DEV_BOOTSTRAP)).toBe(
      "09:00〜14:00 田中先生 県教研大会（県庁）",
    );
  });

  it("a start-only clock time ends in the wave dash alone", () => {
    expect(
      absenceLineText(trip({ kind: "clock", startsAt: "09:00", endsAt: null }), DEV_BOOTSTRAP),
    ).toBe("09:00〜 田中先生 県教研大会（県庁）");
  });

  it("a half day reads 午前・午後, an all-day absence carries no time", () => {
    expect(absenceLineText(trip({ kind: "half_day", half: "pm" }), DEV_BOOTSTRAP)).toBe(
      "午後 田中先生 県教研大会（県庁）",
    );
    expect(absenceLineText(trip({ kind: "all_day" }), DEV_BOOTSTRAP)).toBe(
      "田中先生 県教研大会（県庁）",
    );
  });

  it("a span of periods reads in the time column's words, a single period too", () => {
    expect(absenceLineText(trip({ kind: "periods", from: 2, to: 4 }), DEV_BOOTSTRAP)).toBe(
      "2〜4限 田中先生 県教研大会（県庁）",
    );
    expect(absenceTimeText(trip({ kind: "periods", from: 3, to: 3 }))).toBe("3限 ");
  });

  it("leads a leave's line too, before the name and its classification", () => {
    expect(
      absenceLineText(leave({ kind: "clock", startsAt: "13:25", endsAt: "16:40" }), DEV_BOOTSTRAP),
    ).toBe("13:25〜16:40 田中先生（年休）");
  });

  it("a whole-day leave reads 「名前 年休1日」, times shown or hidden (Issue #345)", () => {
    for (const showTime of [true, false]) {
      expect(absenceLineText(leave({ kind: "all_day" }), DEV_BOOTSTRAP, showTime)).toBe(
        "田中先生 年休1日",
      );
      // A record without a time is a whole day too.
      expect(absenceLineText({ ...leave({}), time: null }, DEV_BOOTSTRAP, showTime)).toBe(
        "田中先生 年休1日",
      );
    }
    // Without a classification there is nothing to count.
    expect(
      absenceLineText({ ...leave({ kind: "all_day" }), subdivisionKey: null }, DEV_BOOTSTRAP),
    ).toBe("田中先生");
  });

  it("a leave of whole hours reads 「名前 年休○h」, times shown or hidden (Issue #348)", () => {
    expect(absenceLineText(leave(clock), DEV_BOOTSTRAP)).toBe("09:00〜14:00 田中先生 年休5h");
    // The record's own time decides, not the prefix.
    expect(absenceLineText(leave(clock), DEV_BOOTSTRAP, false)).toBe("田中先生 年休5h");
    expect(
      absenceLineText(leave({ kind: "clock", startsAt: "14:40", endsAt: "16:40" }), DEV_BOOTSTRAP),
    ).toBe("14:40〜16:40 田中先生 年休2h");
    // Without a classification there is nothing to count.
    expect(absenceLineText({ ...leave(clock), subdivisionKey: null }, DEV_BOOTSTRAP)).toBe(
      "09:00〜14:00 田中先生",
    );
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
      expect(absenceLineText(leave(time), DEV_BOOTSTRAP)).toBe(`${prefix}田中先生（年休）`);
      expect(absenceLineText(leave(time), DEV_BOOTSTRAP, false)).toBe("田中先生（年休）");
    }
  });

  it("an absence kind without a template is led the same way", () => {
    const other = {
      staffId: "teacher-1",
      kind: "training",
      subdivisionKey: null,
      purpose: "研修",
      time: { kind: "clock", startsAt: "10:00", endsAt: "12:00" },
    };
    expect(absenceLineText(other, DEV_BOOTSTRAP)).toBe("10:00〜12:00 研修");
  });

  it("a leave taken by slots keeps its marks when times are hidden", () => {
    const bySlots = {
      staffId: "teacher-1",
      kind: "leave",
      subdivisionKey: "annual",
      purpose: null,
      time: {
        kind: "leave_slots",
        slotIds: ["slot-3", "slot-2"],
        hoursBefore: 1,
        hoursAfter: null,
        startsBefore: null,
        startsAfter: null,
      },
    };
    expect(absenceTimeText(bySlots)).toBe("");
    expect(absenceLineText(bySlots, DEV_BOOTSTRAP, false)).toBe("田中先生 1h＋年休②③");
  });

  it("the view's 時刻を表示する off drops the absence's time with the event's", () => {
    expect(absenceLineText(trip(clock), DEV_BOOTSTRAP, false)).toBe("田中先生 県教研大会（県庁）");
    expect(absenceTimeText(trip(clock), false)).toBe("");
    const entries = absenceDisplayEntries(
      [{ id: "abs-t", fromDate: "2026-11-16", toDate: "2026-11-16", ...trip(clock) }],
      DEV_BOOTSTRAP,
      "2026-11-16",
      false,
    );
    expect(entries[0]?.text).toBe("田中先生 県教研大会（県庁）");
  });

  it("a gathered line shows the time its members share", () => {
    const grouped = (id: string, staffId: string) => ({
      id,
      staffId,
      fromDate: "2026-11-16",
      toDate: "2026-11-16",
      kind: "business_trip",
      subdivisionKey: null,
      purpose: "県教研大会",
      location: "県庁",
      roleId: "role-1",
      groupId: "grp-1",
      time: clock,
    });
    const entries = absenceDisplayEntries(
      [grouped("abs-1", "teacher-1"), grouped("abs-2", "teacher-2")],
      DEV_BOOTSTRAP,
      "2026-11-16",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.text).toBe("09:00〜14:00 田中先生・佐藤先生 県教研大会（県庁）");
  });
});

describe("roles (Issue #204)", () => {
  const boot = DEV_BOOTSTRAP;

  it("matches a role by its name or its short form", () => {
    expect(matchRoleByName("教務主任", boot)?.id).toBe("role-1");
    expect(matchRoleByName("教務", boot)?.id).toBe("role-1");
    expect(matchRoleByName("校長", boot)).toBeNull();
    expect(matchRoleByName("", boot)).toBeNull();
  });

  it("reads the day's holders from the assignments' periods", () => {
    expect(roleHoldersOn(boot, "role-1", "2026-11-16")).toEqual(["teacher-1"]);
    expect(roleHoldersOn(boot, "role-2", "2026-11-16")).toEqual(["teacher-2", "teacher-3"]);
    expect(roleHoldersOn(boot, "role-1", "2026-03-31")).toEqual([]);
  });

  it("orders the participant candidates holders-first, pre-checking a single holder only (decision E)", () => {
    const one = participantCandidates(boot, "role-1", "2026-11-16");
    expect(one.map((c) => c.staffId)).toEqual(["teacher-1", "teacher-2", "teacher-3"]);
    expect(one[0]).toMatchObject({ isHolder: true, checked: true });
    expect(one[1]).toMatchObject({ isHolder: false, checked: false });

    const two = participantCandidates(boot, "role-2", "2026-11-16");
    expect(two.map((c) => c.staffId)).toEqual(["teacher-2", "teacher-3", "teacher-1"]);
    expect(two.every((c) => !c.checked)).toBe(true);
    expect(two[0]?.isHolder).toBe(true);
  });

  const trip = (over: Record<string, unknown> = {}) => ({
    id: "abs-x",
    staffId: "teacher-1",
    fromDate: "2026-11-16",
    toDate: "2026-11-16",
    time: { kind: "all_day" },
    kind: "business_trip",
    subdivisionKey: null,
    purpose: "県教研大会",
    location: "県庁",
    note: null,
    roleId: "role-1",
    groupId: "grp-1",
    ...over,
  });

  it("gathers a group entered together into one line, names joined (decision F)", () => {
    const entries = absenceDisplayEntries(
      [trip(), trip({ id: "abs-y", staffId: "teacher-2" })],
      boot,
      "2026-11-16",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.text).toBe("田中先生・佐藤先生 県教研大会（県庁）");
    expect(entries[0]?.members).toHaveLength(2);
  });

  it("a member edited apart leaves the group line and stands alone", () => {
    const entries = absenceDisplayEntries(
      [trip(), trip({ id: "abs-y", staffId: "teacher-2", purpose: "別の用務" })],
      boot,
      "2026-11-16",
    );
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.text)).toEqual([
      "田中先生 県教研大会（県庁）",
      "佐藤先生 別の用務（県庁）",
    ]);
  });

  it("an undecided role entry reads by the role's name", () => {
    const event = {
      kind: "other",
      kindLabel: "出張",
      title: "教務主任",
      purpose: "県教研大会",
      locationId: null,
      locationText: "県庁",
      assignees: [{ kind: "role", roleId: "role-1", role: "出張者" }],
    };
    expect(provisionalLineText(event, boot)).toBe("教務主任 県教研大会（県庁）");
    expect(provisionalLineText({ ...event, purpose: null, locationText: null }, boot)).toBe(
      "教務主任",
    );
  });
});

describe("absence grouping by content (Issue #226)", () => {
  const boot = DEV_BOOTSTRAP;

  // The production shape that raised the Issue: three trips to
  // one event, imported one by one, so no groupId anywhere.
  const fes = (over: Record<string, unknown> = {}) => ({
    id: "abs-1",
    staffId: "teacher-1",
    fromDate: "2026-12-06",
    toDate: "2026-12-06",
    time: { kind: "clock", startsAt: "10:00", endsAt: "12:00" },
    kind: "business_trip",
    subdivisionKey: null,
    purpose: "KAGA STEAM FES",
    location: "スポーツセンター",
    note: null,
    roleId: null,
    groupId: null,
    certainty: "confirmed",
    ...over,
  });

  it("gathers groupId-less absences of one content into one line, names joined", () => {
    const entries = absenceDisplayEntries(
      [
        fes({ id: "abs-3", staffId: "teacher-3" }),
        fes(),
        fes({ id: "abs-2", staffId: "teacher-2" }),
      ],
      boot,
      "2026-12-06",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.members).toHaveLength(3);
    expect(entries[0]?.text).toBe(
      "10:00〜12:00 田中先生・佐藤先生・鈴木先生 KAGA STEAM FES（スポーツセンター）",
    );
  });

  it("compares the text fields with the surrounding blanks trimmed", () => {
    const entries = absenceDisplayEntries(
      [fes(), fes({ id: "abs-2", staffId: "teacher-2", purpose: " KAGA STEAM FES " })],
      boot,
      "2026-12-06",
    );
    expect(entries).toHaveLength(1);
  });

  it("any one content field differing keeps the lines apart", () => {
    const differing: Record<string, unknown>[] = [
      { purpose: "別の用務" },
      { location: "市民会館" },
      { time: { kind: "clock", startsAt: "10:00", endsAt: "13:00" } },
      { time: { kind: "all_day" } },
      { kind: "training" },
      { subdivisionKey: "official" },
      { certainty: "tentative" },
    ];
    for (const over of differing) {
      const entries = absenceDisplayEntries(
        [fes(), fes({ id: "abs-2", staffId: "teacher-2", ...over })],
        boot,
        "2026-12-06",
      );
      expect(entries).toHaveLength(2);
    }
  });

  it("never gathers absences without a purpose", () => {
    for (const purpose of [null, "", "  "]) {
      const entries = absenceDisplayEntries(
        [fes({ purpose }), fes({ id: "abs-2", staffId: "teacher-2", purpose })],
        boot,
        "2026-12-06",
      );
      expect(entries).toHaveLength(2);
      expect(entries.every((e) => e.members.length === 1)).toBe(true);
    }
  });

  it("never gathers a leave, even when a purpose stands on it", () => {
    const leave = (over: Record<string, unknown> = {}) =>
      fes({
        kind: "leave",
        subdivisionKey: "annual",
        purpose: "私用",
        location: null,
        time: { kind: "all_day" },
        ...over,
      });
    const entries = absenceDisplayEntries(
      [leave(), leave({ id: "abs-2", staffId: "teacher-2" })],
      boot,
      "2026-12-06",
    );
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.members.length === 1)).toBe(true);
  });

  it("orders a content group's names holders-first, then by the roster", () => {
    // On 2026-11-16 teacher-2 and teacher-3 hold role-2; the
    // holder stands first even in a group nobody entered
    // together, as with a group entered under the role.
    const entries = absenceDisplayEntries(
      [
        fes({ fromDate: "2026-11-16", toDate: "2026-11-16" }),
        fes({
          id: "abs-3",
          staffId: "teacher-3",
          roleId: "role-2",
          fromDate: "2026-11-16",
          toDate: "2026-11-16",
        }),
      ],
      boot,
      "2026-11-16",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.text).toBe(
      "10:00〜12:00 鈴木先生・田中先生 KAGA STEAM FES（スポーツセンター）",
    );
  });

  it("judges day by day: a multi-day absence joins only where a colleague shares the day", () => {
    const multi = fes({ toDate: "2026-12-07" });
    const single = fes({ id: "abs-2", staffId: "teacher-2" });
    const dayOne = absenceDisplayEntries([multi, single], boot, "2026-12-06");
    expect(dayOne).toHaveLength(1);
    expect(dayOne[0]?.members).toHaveLength(2);
    const dayTwo = absenceDisplayEntries([multi], boot, "2026-12-07");
    expect(dayTwo).toHaveLength(1);
    expect(dayTwo[0]?.members).toHaveLength(1);
    expect(dayTwo[0]?.text).toBe("10:00〜12:00 田中先生 KAGA STEAM FES（スポーツセンター）");
  });
});

describe("event time text (Issue #191)", () => {
  const range = { time: { kind: "clock", startsAt: "09:00", endsAt: "10:00" } };
  const startOnly = { time: { kind: "clock", startsAt: "16:00" } };
  const am = { time: { kind: "half_day", half: "am" } };
  const pm = { time: { kind: "half_day", half: "pm" } };
  const allDay = { time: { kind: "all_day" } };
  const noTime = { time: null };

  it("writes a start-only clock time with the wave dash, like a range", () => {
    expect(eventTimeText(startOnly)).toBe("16:00〜 ");
    expect(eventTimeText(range)).toBe("09:00〜10:00 ");
  });

  it("writes a half day as its word, and an all-day or timeless event as nothing", () => {
    expect(eventTimeText(am)).toBe("午前 ");
    expect(eventTimeText(pm)).toBe("午後 ");
    expect(eventTimeText(allDay)).toBe("");
    expect(eventTimeText(noTime)).toBe("");
    expect(eventTimeText({})).toBe("");
  });

  it("drops the prefix entirely when the view hides event times", () => {
    for (const event of [range, startOnly, am, pm]) {
      expect(eventTimeText(event, false)).toBe("");
    }
    const d = day({
      date: "2026-11-18",
      events: [
        { title: "保護者来校", ...range },
        { title: "職員会議", ...startOnly },
      ] as RangeDayData["events"],
    });
    expect(eventCellLines(d)).toEqual(["09:00〜10:00 保護者来校", "16:00〜 職員会議"]);
    expect(eventCellLines(d, false)).toEqual(["保護者来校", "職員会議"]);
  });

  it("reads showEventTime from the view's layout params, defaulting to shown", () => {
    expect(showEventTimeOf(monthView)).toBe(true);
    expect(showEventTimeOf({ ...monthView, layoutParams: null })).toBe(true);
    expect(showEventTimeOf({ ...monthView, layoutParams: {} })).toBe(true);
    expect(showEventTimeOf({ ...monthView, layoutParams: { showEventTime: true } })).toBe(true);
    expect(showEventTimeOf({ ...monthView, layoutParams: { showEventTime: false } })).toBe(false);
  });

  it("reads showWeekday and weekendColor from the layout params, defaulting to on (Issue #249)", () => {
    expect(showWeekdayOf(monthView)).toBe(true);
    expect(weekendColorOf({ ...monthView, layoutParams: null })).toBe(true);
    expect(showWeekdayOf({ ...monthView, layoutParams: { showWeekday: false } })).toBe(false);
    expect(weekendColorOf({ ...monthView, layoutParams: { weekendColor: false } })).toBe(false);
  });

  it("reads truncateEntries from the layout params, defaulting to off (Issue #310)", () => {
    expect(truncateEntriesOf(monthView)).toBe(false);
    expect(truncateEntriesOf({ ...monthView, layoutParams: null })).toBe(false);
    expect(truncateEntriesOf({ ...monthView, layoutParams: {} })).toBe(false);
    expect(truncateEntriesOf({ ...monthView, layoutParams: { truncateEntries: false } })).toBe(
      false,
    );
    expect(truncateEntriesOf({ ...monthView, layoutParams: { truncateEntries: true } })).toBe(true);
    expect(truncateEntriesOf({ ...monthView, layoutParams: { truncateEntries: "true" } })).toBe(
      false,
    );
  });
});

describe("entry text styles (Issue #250)", () => {
  it("reads a record's style, plain for a record without one", () => {
    expect(entryStyleOf({ textColor: "blue", bold: true })).toEqual({
      textColor: "blue",
      bold: true,
    });
    expect(entryStyleOf({})).toEqual({ textColor: null, bold: false });
    expect(entryStyleOf({ textColor: "magenta", bold: "yes" })).toEqual({
      textColor: null,
      bold: false,
    });
    expect(entryStyleClassName({ textColor: "blue", bold: true })).toBe(
      "entry-color-blue entry-bold",
    );
    expect(entryStyleClassName({ textColor: null, bold: false })).toBe("");
  });

  it("keeps absences of one content apart when their styles differ, and gathers them when they match", () => {
    const boot = DEV_BOOTSTRAP;
    const trip = (over: Record<string, unknown> = {}) => ({
      id: "abs-1",
      staffId: "teacher-1",
      fromDate: "2026-12-06",
      toDate: "2026-12-06",
      time: { kind: "clock", startsAt: "10:00", endsAt: "12:00" },
      kind: "business_trip",
      subdivisionKey: null,
      purpose: "KAGA STEAM FES",
      location: "スポーツセンター",
      note: null,
      roleId: null,
      groupId: null,
      certainty: "confirmed",
      ...over,
    });
    const differing = absenceDisplayEntries(
      [
        trip({ textColor: "red", bold: true }),
        trip({ id: "abs-2", staffId: "teacher-2", textColor: "blue" }),
      ],
      boot,
      "2026-12-06",
    );
    expect(differing).toHaveLength(2);
    expect(differing[0]?.style).toEqual({ textColor: "red", bold: true });
    expect(differing[1]?.style).toEqual({ textColor: "blue", bold: false });

    const matching = absenceDisplayEntries(
      [
        trip({ textColor: "red", bold: true }),
        trip({ id: "abs-2", staffId: "teacher-2", textColor: "red", bold: true }),
      ],
      boot,
      "2026-12-06",
    );
    expect(matching).toHaveLength(1);
    expect(matching[0]?.members).toHaveLength(2);
    expect(matching[0]?.style).toEqual({ textColor: "red", bold: true });
  });

  it("splits a cell's same-value grouping where the values' styles change", async () => {
    const api = createDevApi();
    const range = await api.getRange({
      from: "2026-11-02",
      to: "2026-11-02",
      viewId: "view-month-staff",
    });
    const monday = range.days[0] as RangeDayData;
    const dismissal = DEV_BOOTSTRAP.views[0]?.columns.find(
      (c) => c.itemDefinitionId === "item-dismissal",
    );
    expect(dismissal).toBeDefined();
    const column = dismissal as NonNullable<typeof dismissal>;
    // Grade 3's dismissal stands in red bold; its neighbours
    // keep the plain 14:30 the three grades share.
    const styled: RangeDayData = {
      ...monday,
      dailyValues: monday.dailyValues.map((v) =>
        v.itemDefinitionId === "item-dismissal" && v.targetRef?.id === "grade-3"
          ? { ...v, textColor: "red", bold: true }
          : v,
      ),
    };
    expect(dailyCellStyledParts(styled, column, DEV_BOOTSTRAP)).toEqual([
      { text: "1・2年 14:30", style: { textColor: null, bold: false }, badge: null },
      { text: "3年 14:30", style: { textColor: "red", bold: true }, badge: null },
      { text: "4～6年 15:20", style: { textColor: null, bold: false }, badge: null },
    ]);
    // The plain text follows the split parts, as it follows
    // every grouping.
    expect(dailyCellText(styled, column, DEV_BOOTSTRAP)).toBe(
      "1・2年 14:30／3年 14:30／4～6年 15:20",
    );
    // And with no styles anywhere, the target axis is one
    // plain run, whose grouped text is one part — the shape
    // the parts have always had.
    expect(dailyCellStyledParts(monday, column, DEV_BOOTSTRAP)).toEqual([
      { text: "1～3年 14:30／4～6年 15:20", style: { textColor: null, bold: false }, badge: null },
    ]);
  });
});
