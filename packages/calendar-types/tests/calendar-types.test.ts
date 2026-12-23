import { describe, expect, it } from "vitest";
import {
  absencePublicSchema,
  absenceRestrictedSchema,
  absenceSchema,
  absenceSubdivisionSchema,
  canViewAbsenceBadge,
  canViewAbsenceStyle,
  calendarEventInputSchema,
  canViewAbsenceSubdivision,
  canViewAbsenceTexts,
  defaultLeaveSubdivisions,
  isOwnAbsence,
  calendarDayInputSchema,
  calendarDaySchema,
  calendarEventSchema,
  calendarTimeSchema,
  calendarTimeToPeriods,
  clockWholeHours,
  changeEntityKindSchema,
  changeEventSchema,
  dateStringSchema,
  dayPatternRecordSchema,
  dayPatternSchema,
  derivedImpactSchema,
  staffMemberRecordSchema,
  staffMemberSchema,
  effectiveWeekday,
  holidayInputSchema,
  holidaySchema,
  absenceInputSchema,
  eventAssigneeSchema,
  roleAssignmentCovers,
  roleAssignmentRecordSchema,
  roleAssignmentSchema,
  roleRecordSchema,
  roleSchema,
  timeStringSchema,
  type PeriodTime,
} from "../src/index.js";

const meta = {
  schoolId: "school-1",
  id: "entity-1",
  revision: 1,
  updatedBy: "person-1",
  updatedVia: "platform",
} as const;

describe("date and time strings", () => {
  it("accepts real dates and rejects impossible ones", () => {
    expect(dateStringSchema.safeParse("2028-02-29").success).toBe(true);
    expect(dateStringSchema.safeParse("2026-02-30").success).toBe(false);
    expect(dateStringSchema.safeParse("2025-02-29").success).toBe(false);
    expect(dateStringSchema.safeParse("2026-2-3").success).toBe(false);
  });

  it("rejects 25:00 and other out-of-range times", () => {
    expect(timeStringSchema.safeParse("23:59").success).toBe(true);
    expect(timeStringSchema.safeParse("25:00").success).toBe(false);
    expect(timeStringSchema.safeParse("12:60").success).toBe(false);
  });
});

describe("fixed codes", () => {
  it("rejects unknown codes", () => {
    const day = calendarDaySchema.safeParse({
      ...meta,
      date: "2026-11-09",
      dayType: "unknown_code",
      dayTypeLabel: null,
      dayScheduleId: null,
      weekdaySwap: null,
      note: null,
    });
    expect(day.success).toBe(false);
  });

  it("accepts a day with a weekday swap", () => {
    const day = calendarDaySchema.parse({
      ...meta,
      date: "2026-11-09",
      dayType: "class_day",
      dayTypeLabel: null,
      dayScheduleId: null,
      weekdaySwap: "wed",
      note: "月曜時間割で実施",
    });
    expect(day.weekdaySwap).toBe("wed");
  });

  it("accepts a day input and rejects an empty school wording", () => {
    const input = calendarDayInputSchema.parse({
      schoolId: "school-1",
      id: "day-1",
      date: "2026-11-09",
      dayType: "event_day",
      dayTypeLabel: "文化祭",
      dayScheduleId: "sched-special",
      weekdaySwap: null,
      note: null,
    });
    expect(input.dayTypeLabel).toBe("文化祭");
    expect(calendarDayInputSchema.safeParse({ ...input, dayTypeLabel: "" }).success).toBe(false);
  });

  it("accepts the four holiday kinds and rejects unknown ones", () => {
    for (const kind of [
      "national_holiday",
      "substitute_holiday",
      "school_closed_day",
      "office_closed_day",
    ]) {
      const holiday = holidaySchema.parse({
        ...meta,
        date: "2026-11-03",
        name: "文化の日",
        kind,
      });
      expect(holiday.kind).toBe(kind);
    }
    expect(
      holidaySchema.safeParse({
        ...meta,
        date: "2026-11-03",
        name: "文化の日",
        kind: "unknown_kind",
      }).success,
    ).toBe(false);
    expect(
      holidayInputSchema.safeParse({
        schoolId: "school-1",
        id: "holiday-1",
        date: "2026-11-03",
        name: "",
        kind: "national_holiday",
      }).success,
    ).toBe(false);
  });

  it("treats holiday as a change entity kind", () => {
    expect(changeEntityKindSchema.safeParse("holiday").success).toBe(true);
  });
});

describe("calendarTime validation", () => {
  it("rejects a period range with to < from", () => {
    expect(calendarTimeSchema.safeParse({ kind: "periods", from: 3, to: 2 }).success).toBe(false);
    expect(calendarTimeSchema.safeParse({ kind: "periods", from: 2, to: 3 }).success).toBe(true);
  });

  it("rejects an event whose endDate is before its date", () => {
    const event = calendarEventSchema.safeParse({
      ...meta,
      title: "音楽祭",
      kind: "event",
      date: "2026-11-10",
      endDate: "2026-11-09",
      time: { kind: "all_day" },
      location: null,
      assigneeIds: [],
      visibility: "public",
      certainty: "confirmed",
      impacts: [],
    });
    expect(event.success).toBe(false);
  });

  it("rejects an absence whose toDate is before its fromDate", () => {
    const absence = absenceSchema.safeParse({
      ...meta,
      staffId: "staff-1",
      fromDate: "2026-11-10",
      toDate: "2026-11-09",
      time: { kind: "all_day" },
      kind: "leave",
      subdivisionKey: "annual",
      certainty: "confirmed",
      roleId: null,
      groupId: null,
      purpose: null,
      note: null,
      createdBy: "person-1",
      confirmedBy: "person-2",
      confirmedAt: "2026-11-01T09:00:00.000Z",
    });
    expect(absence.success).toBe(false);
  });
});

const normalDay: PeriodTime[] = [
  { period: 1, startsAt: "08:50", endsAt: "09:40" },
  { period: 2, startsAt: "09:50", endsAt: "10:40" },
  { period: 3, startsAt: "10:50", endsAt: "11:40" },
  { period: 4, startsAt: "11:50", endsAt: "12:40" },
  { period: 5, startsAt: "13:30", endsAt: "14:20" },
  { period: 6, startsAt: "14:30", endsAt: "15:20" },
];

const shortenedDay: PeriodTime[] = [
  { period: 1, startsAt: "08:50", endsAt: "09:30" },
  { period: 2, startsAt: "09:40", endsAt: "10:20" },
  { period: 3, startsAt: "10:30", endsAt: "11:10" },
  { period: 4, startsAt: "11:20", endsAt: "12:00" },
  { period: 5, startsAt: "12:50", endsAt: "13:30" },
  { period: 6, startsAt: "13:40", endsAt: "14:20" },
];

describe("calendarTimeToPeriods", () => {
  it("maps the same clock time to different periods under normal and shortened patterns", () => {
    const time = { kind: "clock", startsAt: "11:00", endsAt: "11:30" } as const;
    expect(calendarTimeToPeriods(time, normalDay)).toEqual([3]);
    expect(calendarTimeToPeriods(time, shortenedDay)).toEqual([3, 4]);
  });

  it("covers periods that a noon-crossing clock time overlaps", () => {
    const time = { kind: "clock", startsAt: "11:30", endsAt: "13:00" } as const;
    expect(calendarTimeToPeriods(time, normalDay)).toEqual([3, 4]);
    // Period 4 itself spans noon (11:50-12:40).
    expect(
      calendarTimeToPeriods({ kind: "clock", startsAt: "12:00", endsAt: "13:00" }, normalDay),
    ).toEqual([4]);
  });

  it("handles all_day, half_day, a point in time and period ranges", () => {
    expect(calendarTimeToPeriods({ kind: "all_day" }, normalDay)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(calendarTimeToPeriods({ kind: "half_day", half: "am" }, normalDay)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(calendarTimeToPeriods({ kind: "half_day", half: "pm" }, normalDay)).toEqual([4, 5, 6]);
    expect(
      calendarTimeToPeriods({ kind: "clock", startsAt: "10:00", endsAt: null }, normalDay),
    ).toEqual([2]);
    expect(calendarTimeToPeriods({ kind: "periods", from: 2, to: 9 }, normalDay)).toEqual([
      2, 3, 4, 5, 6,
    ]);
  });

  it("yields no period for a point in time falling in a break", () => {
    // 09:45 is the break between period 1 (ends 09:40) and period 2
    // (starts 09:50): with endsAt null, no period contains the moment,
    // so the result is an empty array.
    expect(
      calendarTimeToPeriods({ kind: "clock", startsAt: "09:45", endsAt: null }, normalDay),
    ).toEqual([]);
  });
});

describe("clockWholeHours (Issue #348)", () => {
  const clock = (startsAt: string, endsAt: string | null) => ({ kind: "clock", startsAt, endsAt });

  it("counts a clock time that lasts whole hours", () => {
    expect(clockWholeHours(clock("14:40", "16:40"))).toBe(2);
    expect(clockWholeHours(clock("08:10", "09:10"))).toBe(1);
  });

  it("is null for anything else, never rounded", () => {
    for (const time of [
      clock("13:25", "16:40"),
      clock("14:40", "15:10"),
      clock("14:40", null),
      clock("14:40", "14:40"),
      clock("16:40", "14:40"),
      clock("14:40", "16:4"),
      { kind: "half_day", half: "am" },
      { kind: "periods", from: 2, to: 4 },
      { kind: "all_day" },
      null,
      undefined,
    ]) {
      expect(clockWholeHours(time)).toBeNull();
    }
  });
});

describe("effectiveWeekday", () => {
  it("uses the date's own weekday, or the swap when set", () => {
    // 2026-11-09 is a Monday (the design doc's example date).
    expect(effectiveWeekday("2026-11-09", null)).toBe("mon");
    expect(effectiveWeekday("2026-11-09", "wed")).toBe("wed");
  });
});

describe("absence privacy shape", () => {
  const absence = {
    ...meta,
    staffId: "staff-1",
    fromDate: "2026-11-10",
    toDate: "2026-11-10",
    time: { kind: "all_day" },
    kind: "leave",
    subdivisionKey: "annual",
    certainty: "confirmed",
    roleId: null,
    groupId: null,
    purpose: null,
    note: null,
    location: "市民病院",
    textColor: null,
    bold: false,
    badgeId: null,
    createdBy: "person-1",
    confirmedBy: "person-2",
    confirmedAt: "2026-11-01T09:00:00.000Z",
  } as const;

  it("drops the leave subdivision when parsed for the timetable", () => {
    const parsed = absencePublicSchema.parse(absence);
    expect("subdivisionKey" in parsed).toBe(false);
    expect(parsed.kind).toBe("leave");
    // The location is one of the texts: it rides in the public
    // shape and falls away only in the restricted one (Issue #177).
    expect(parsed.location).toBe("市民病院");
  });

  it("judges an absence as one's own by the membership's teacher_id", () => {
    expect(isOwnAbsence(absence, "staff-1")).toBe(true);
    expect(isOwnAbsence(absence, "staff-2")).toBe(false);
    expect(isOwnAbsence(absence, null)).toBe(false);
    expect(isOwnAbsence(absence, undefined)).toBe(false);
  });

  it("shows the subdivision to an Admin and to the person themselves only", () => {
    expect(canViewAbsenceSubdivision(absence, { teacherId: "staff-2", isAdmin: true })).toBe(true);
    expect(canViewAbsenceSubdivision(absence, { teacherId: "staff-1", isAdmin: false })).toBe(true);
    expect(canViewAbsenceSubdivision(absence, { teacherId: "staff-2", isAdmin: false })).toBe(
      false,
    );
    expect(canViewAbsenceSubdivision(absence, { teacherId: null, isAdmin: false })).toBe(false);
  });

  it("drops a leave absence's subdivision, purpose, note and location in the restricted shape", () => {
    const parsed = absenceRestrictedSchema.parse(absence);
    expect("subdivisionKey" in parsed).toBe(false);
    expect("purpose" in parsed).toBe(false);
    expect("note" in parsed).toBe(false);
    expect("location" in parsed).toBe(false);
    expect(parsed.kind).toBe("leave");
    expect(parsed.staffId).toBe("staff-1");
  });

  it("drops a hidden leave's text style in the restricted shape too (Issue #250 follow-up)", () => {
    // A colour chosen for a classification can name it as
    // plainly as a purpose can, so the style is private under
    // the subdivision's judgment (ODN's decision, 2026-12-18).
    const styled = { ...absence, textColor: "red" as const, bold: true };
    const parsed = absenceRestrictedSchema.parse(styled);
    expect("textColor" in parsed).toBe(false);
    expect("bold" in parsed).toBe(false);
    // The shapes a reader of the style may see keep it.
    expect(absencePublicSchema.parse(styled).textColor).toBe("red");
    expect(absenceSchema.parse(styled).textColor).toBe("red");
  });

  it("shows a leave's text style under the subdivision's judgment, other kinds' to everyone", () => {
    const other = { teacherId: "staff-2", isAdmin: false };
    // A hidden leave's style stays with the Admin and the person.
    expect(canViewAbsenceStyle(absence, { teacherId: "staff-2", isAdmin: true })).toBe(true);
    expect(canViewAbsenceStyle(absence, { teacherId: "staff-1", isAdmin: false })).toBe(true);
    expect(canViewAbsenceStyle(absence, other)).toBe(false);
    expect(canViewAbsenceStyle(absence, { teacherId: null, isAdmin: false })).toBe(false);
    // A classification the school set visible to staff carries
    // its style to staff too — the colour tells them nothing
    // the classification's name does not.
    expect(canViewAbsenceStyle(absence, other, true)).toBe(true);
    // A trip's style is ordinary presentation for every member.
    const trip = { ...absence, kind: "business_trip" as const };
    expect(canViewAbsenceStyle(trip, other)).toBe(true);
    expect(canViewAbsenceStyle(trip, { teacherId: null, isAdmin: false })).toBe(true);
  });

  it("drops a hidden leave's badge in the restricted shape, and judges it as the style is judged (Issue #251)", () => {
    // A badge word a school keeps for one classification would
    // name it as plainly as a colour would, so the badge is
    // private under the subdivision's judgment, exactly as the
    // style is (ODN's decisions, 2026-12-17 / 2026-12-18).
    const badged = { ...absence, badgeId: "badge-confirm" };
    const parsed = absenceRestrictedSchema.parse(badged);
    expect("badgeId" in parsed).toBe(false);
    expect(absencePublicSchema.parse(badged).badgeId).toBe("badge-confirm");
    expect(absenceSchema.parse(badged).badgeId).toBe("badge-confirm");

    const other = { teacherId: "staff-2", isAdmin: false };
    expect(canViewAbsenceBadge(absence, { teacherId: "staff-2", isAdmin: true })).toBe(true);
    expect(canViewAbsenceBadge(absence, { teacherId: "staff-1", isAdmin: false })).toBe(true);
    expect(canViewAbsenceBadge(absence, other)).toBe(false);
    expect(canViewAbsenceBadge(absence, other, true)).toBe(true);
    // A trip's badge is everyone's to see, as its style is.
    const trip = { ...absence, kind: "business_trip" as const };
    expect(canViewAbsenceBadge(trip, other)).toBe(true);
  });

  it("shows the subdivision to other staff too when the school set it visible (Issue #203)", () => {
    const other = { teacherId: "staff-2", isAdmin: false };
    expect(canViewAbsenceSubdivision(absence, other, true)).toBe(true);
    expect(canViewAbsenceSubdivision(absence, other, false)).toBe(false);
    expect(canViewAbsenceSubdivision(absence, other)).toBe(false);
    // A reader with no staff link is not staff: the setting
    // never opens the classification to them.
    expect(canViewAbsenceSubdivision(absence, { teacherId: null, isAdmin: false }, true)).toBe(
      false,
    );
  });

  it("keeps a leave's texts private even when its subdivision is staff-visible (Issue #203)", () => {
    // The texts' judgment takes no part in the visibility
    // setting: a colleague who may see that the leave is 年休
    // still may not read its purpose, note or location.
    expect(canViewAbsenceTexts(absence, { teacherId: "staff-2", isAdmin: false })).toBe(false);
    expect(canViewAbsenceTexts(absence, { teacherId: null, isAdmin: false })).toBe(false);
  });

  it("shows the texts of a non-leave absence to every member, a leave's only under the subdivision judgment", () => {
    const trip = { ...absence, kind: "business_trip" as const, subdivisionKey: null };
    expect(canViewAbsenceTexts(trip, { teacherId: "staff-2", isAdmin: false })).toBe(true);
    expect(canViewAbsenceTexts(trip, { teacherId: null, isAdmin: false })).toBe(true);
    expect(canViewAbsenceTexts(absence, { teacherId: "staff-2", isAdmin: false })).toBe(false);
    expect(canViewAbsenceTexts(absence, { teacherId: null, isAdmin: false })).toBe(false);
    expect(canViewAbsenceTexts(absence, { teacherId: "staff-1", isAdmin: false })).toBe(true);
    expect(canViewAbsenceTexts(absence, { teacherId: "staff-2", isAdmin: true })).toBe(true);
  });
});

describe("default leave subdivisions", () => {
  it("carries the eight initial items of schedule DESIGN 6.5, all under leave", () => {
    expect(defaultLeaveSubdivisions).toHaveLength(8);
    expect(defaultLeaveSubdivisions.map((s) => s.label)).toEqual([
      "年休",
      "病休",
      "特休",
      "夏特",
      "看護",
      "職専免",
      "振休",
      "その他",
    ]);
    for (const s of defaultLeaveSubdivisions) {
      expect(s.code).toBe("leave");
      expect(absenceSubdivisionSchema.safeParse(s).success).toBe(true);
    }
    expect(new Set(defaultLeaveSubdivisions.map((s) => s.key)).size).toBe(8);
  });
});

describe("masters", () => {
  const staff = {
    schoolId: "school-1",
    id: "staff-1",
    name: "山田太郎",
    shortName: "山田",
    sortOrder: 1,
    active: true,
    personId: null,
  };

  it("requires the active flag on a staff member", () => {
    expect(staffMemberSchema.safeParse(staff).success).toBe(true);
    expect(staffMemberSchema.safeParse({ ...staff, active: undefined }).success).toBe(false);
  });

  it("parses a staff record with the entity meta, and rejects revision 0", () => {
    const record = { ...staff, revision: 3, updatedBy: "person-1", updatedVia: "platform" };
    expect(staffMemberRecordSchema.safeParse(record).success).toBe(true);
    expect(staffMemberRecordSchema.safeParse({ ...record, revision: 0 }).success).toBe(false);
  });
});

describe("dayPattern and changeEvent", () => {
  it("rejects duplicate period numbers in a day pattern", () => {
    const pattern = dayPatternSchema.safeParse({
      schoolId: "school-1",
      id: "pattern-1",
      code: "A",
      name: "通常日課",
      kind: "normal",
      periods: [
        { period: 1, label: "1限", startsAt: "08:50", endsAt: "09:40" },
        { period: 1, label: "1限", startsAt: "09:50", endsAt: "10:40" },
      ],
    });
    expect(pattern.success).toBe(false);
  });

  it("accepts the out-of-range bands (0 = morning, 99 = after school) with labels", () => {
    const pattern = dayPatternSchema.safeParse({
      schoolId: "school-1",
      id: "pattern-1",
      code: "A",
      name: "通常日課",
      kind: "normal",
      periods: [
        { period: 0, label: "朝", startsAt: "08:00", endsAt: "08:40" },
        { period: 1, label: "1限", startsAt: "08:50", endsAt: "09:40" },
        { period: 99, label: "放課後", startsAt: "15:40", endsAt: "16:30" },
      ],
    });
    expect(pattern.success).toBe(true);
  });

  it("accepts a stored day pattern with no periods, while input still requires one", () => {
    // A pattern whose period rows are gone (a direct database
    // edit, an import) must still read back as a record, or one
    // such row would fail the platform's whole day-pattern list
    // (Issue #104). Creating or updating still requires at
    // least one period.
    const stored = {
      schoolId: "school-1",
      id: "pattern-1",
      code: "A",
      name: "通常日課",
      kind: "normal",
      periods: [],
      revision: 1,
      updatedBy: "person-1",
      updatedVia: "platform",
    };
    expect(dayPatternRecordSchema.safeParse(stored).success).toBe(true);
    expect(dayPatternSchema.safeParse(stored).success).toBe(false);
  });

  it("parses a change event and rejects an unknown op", () => {
    const event = {
      seq: 42,
      schoolId: "school-1",
      kind: "event",
      entityId: "entity-1",
      revision: 2,
      op: "upsert",
      occurredAt: "2026-11-08T01:00:00.000Z",
      actor: { userId: "person-1", via: "schedule" },
    } as const;
    expect(changeEventSchema.parse(event).seq).toBe(42);
    expect(changeEventSchema.safeParse({ ...event, op: "update" }).success).toBe(false);
  });
});

describe("roles (Issue #204)", () => {
  const role = {
    ...meta,
    name: "教務主任",
    shortName: "教務",
    sortOrder: 10,
    active: true,
  } as const;

  it("accepts a role and its record form", () => {
    expect(roleSchema.parse(role).name).toBe("教務主任");
    expect(roleRecordSchema.parse(role).revision).toBe(1);
    expect(roleSchema.safeParse({ ...role, name: "" }).success).toBe(false);
  });

  it("accepts an open-ended assignment and rejects one ending before it starts", () => {
    const assignment = {
      ...meta,
      roleId: "role-1",
      staffId: "staff-1",
      fromDate: "2026-04-01",
      toDate: null,
    } as const;
    expect(roleAssignmentSchema.parse(assignment).toDate).toBeNull();
    expect(roleAssignmentRecordSchema.parse(assignment).staffId).toBe("staff-1");
    expect(roleAssignmentSchema.safeParse({ ...assignment, toDate: "2026-03-31" }).success).toBe(
      false,
    );
    expect(roleAssignmentSchema.safeParse({ ...assignment, toDate: "2026-04-01" }).success).toBe(
      true,
    );
  });

  it("judges coverage by the period's both ends", () => {
    const assignment = { fromDate: "2026-04-01", toDate: "2027-03-31" };
    expect(roleAssignmentCovers(assignment, "2026-03-31")).toBe(false);
    expect(roleAssignmentCovers(assignment, "2026-04-01")).toBe(true);
    expect(roleAssignmentCovers(assignment, "2027-03-31")).toBe(true);
    expect(roleAssignmentCovers(assignment, "2027-04-01")).toBe(false);
    expect(roleAssignmentCovers({ fromDate: "2026-04-01", toDate: null }, "2030-01-01")).toBe(true);
  });

  it("names role and role_assignment as change entity kinds", () => {
    expect(changeEntityKindSchema.safeParse("role").success).toBe(true);
    expect(changeEntityKindSchema.safeParse("role_assignment").success).toBe(true);
  });

  it("accepts a role as an event assignee beside staff and free text", () => {
    expect(eventAssigneeSchema.parse({ kind: "role", roleId: "role-1", role: null }).kind).toBe(
      "role",
    );
    expect(eventAssigneeSchema.safeParse({ kind: "role", role: null }).success).toBe(false);
  });

  it("lets an absence input omit roleId and groupId, and keeps them on the record", () => {
    const input = {
      schoolId: "school-1",
      id: "absence-1",
      staffId: "staff-1",
      fromDate: "2026-11-10",
      toDate: "2026-11-10",
      time: { kind: "all_day" },
      kind: "training",
      certainty: "confirmed",
      purpose: null,
      note: null,
      location: null,
      subdivisionKey: null,
    } as const;
    const parsed = absenceInputSchema.parse(input);
    expect(parsed.roleId).toBeUndefined();
    expect(parsed.groupId).toBeUndefined();
    const withRole = absenceInputSchema.parse({ ...input, roleId: "role-1", groupId: "grp-1" });
    expect(withRole.roleId).toBe("role-1");
    expect(withRole.groupId).toBe("grp-1");
    const record = absenceSchema.parse({
      ...meta,
      ...input,
      textColor: null,
      bold: false,
      badgeId: null,
      roleId: "role-1",
      groupId: "grp-1",
      createdBy: "person-1",
      confirmedBy: null,
      confirmedAt: null,
    });
    expect(record.roleId).toBe("role-1");
    expect(record.groupId).toBe("grp-1");
  });
});

describe("entry text styles (Issue #250)", () => {
  const absenceInput = {
    schoolId: "school-1",
    id: "absence-1",
    staffId: "staff-1",
    fromDate: "2026-11-10",
    toDate: "2026-11-10",
    time: { kind: "all_day" },
    kind: "training",
    certainty: "confirmed",
    purpose: null,
    note: null,
    location: null,
    subdivisionKey: null,
  } as const;

  it("lets an absence input omit the style, and carries it when sent", () => {
    const omitted = absenceInputSchema.parse(absenceInput);
    expect(omitted.textColor).toBeUndefined();
    expect(omitted.bold).toBeUndefined();
    const styled = absenceInputSchema.parse({ ...absenceInput, textColor: "pink", bold: true });
    expect(styled.textColor).toBe("pink");
    expect(styled.bold).toBe(true);
    const cleared = absenceInputSchema.parse({ ...absenceInput, textColor: null, bold: false });
    expect(cleared.textColor).toBeNull();
    expect(cleared.bold).toBe(false);
  });

  it("refuses a colour outside the fixed palette", () => {
    expect(absenceInputSchema.safeParse({ ...absenceInput, textColor: "magenta" }).success).toBe(
      false,
    );
    expect(absenceInputSchema.safeParse({ ...absenceInput, textColor: "#ff0000" }).success).toBe(
      false,
    );
  });

  it("lets an absence input omit the badge, and carries it when sent (Issue #251)", () => {
    const omitted = absenceInputSchema.parse(absenceInput);
    expect(omitted.badgeId).toBeUndefined();
    const badged = absenceInputSchema.parse({ ...absenceInput, badgeId: "badge-confirm" });
    expect(badged.badgeId).toBe("badge-confirm");
    const cleared = absenceInputSchema.parse({ ...absenceInput, badgeId: null });
    expect(cleared.badgeId).toBeNull();
    // An empty word is no badge id at all.
    expect(absenceInputSchema.safeParse({ ...absenceInput, badgeId: "" }).success).toBe(false);
  });

  it("lets an event input omit the badge, and carries it when sent (Issue #251)", () => {
    const eventInput = {
      schoolId: "school-1",
      id: "ev-1",
      title: "運動会",
      kind: "event",
      kindLabel: null,
      datePrecision: "day",
      startsOn: "2026-11-10",
      endsOn: null,
      time: { kind: "all_day" },
      locationId: null,
      locationText: null,
      purpose: null,
      description: null,
      certainty: "confirmed",
      visibility: "staff_only",
      targets: [],
      impacts: [],
      assignees: [],
    } as const;
    expect(calendarEventInputSchema.parse(eventInput).badgeId).toBeUndefined();
    expect(
      calendarEventInputSchema.parse({ ...eventInput, badgeId: "badge-important" }).badgeId,
    ).toBe("badge-important");
    expect(calendarEventInputSchema.parse({ ...eventInput, badgeId: null }).badgeId).toBeNull();
  });
});

describe("derivedImpact", () => {
  const impact = {
    date: "2026-11-09",
    periods: [2, 3],
    targets: [{ axis: "grade", id: "grade-1" }],
  } as const;

  it("accepts a real date", () => {
    expect(derivedImpactSchema.parse(impact).date).toBe("2026-11-09");
  });

  it("rejects a date string that is not a real date", () => {
    expect(derivedImpactSchema.safeParse({ ...impact, date: "2026-02-30" }).success).toBe(false);
    expect(derivedImpactSchema.safeParse({ ...impact, date: "not-a-date" }).success).toBe(false);
  });
});
