import { describe, expect, it } from "vitest";
import type { LeaveSlot } from "@school-manage/calendar-types";
import { expandLeaveSlotsAbsences } from "../src/duties/leaveSlotsExpansion.js";
import type { DutyAbsenceEntry, DutyPlatformSource } from "../src/duties/platformSource.js";

// The leave-slots expansion (Issue #202): a leave_slots absence
// becomes the clock-range facts duty derivation understands —
// the slots' own ranges (breaks left out), plus the added hours
// standing from their recorded start, or widening over the day's
// span when no start was recorded.
const slot = (over: Partial<LeaveSlot> & { id: string }): LeaveSlot => ({
  schoolId: "school-a",
  name: over.id,
  mark: "",
  startsAt: "09:00",
  endsAt: "10:00",
  dayTypes: ["class_day"],
  subdivisionKeys: ["annual"],
  sortOrder: 0,
  active: true,
  ...over,
});

const SLOTS: LeaveSlot[] = [
  slot({ id: "s2", mark: "②", startsAt: "13:25", endsAt: "16:00", sortOrder: 20 }),
  slot({ id: "s3", mark: "③", startsAt: "16:15", endsAt: "16:40", sortOrder: 30 }),
];

const PATTERN = {
  id: "pattern-1",
  periods: [
    { period: 0, startsAt: "08:10", endsAt: "08:40" },
    { period: 1, startsAt: "08:50", endsAt: "09:40" },
    { period: 99, startsAt: "16:00", endsAt: "16:40" },
  ],
};

function fakePlatform(over: Partial<DutyPlatformSource> = {}): DutyPlatformSource {
  return {
    listStaff: async () => [],
    listCalendarDays: async () => [],
    listTerms: async () => [],
    listAbsences: async () => [],
    listDayPatterns: async () => [PATTERN],
    listHolidays: async () => [],
    listLeaveSlots: async () => SLOTS,
    ...over,
  };
}

const absence = (over: Partial<DutyAbsenceEntry> = {}): DutyAbsenceEntry => ({
  id: "abs-1",
  staffId: "staff-1",
  kind: "leave",
  certainty: "confirmed",
  fromDate: "2026-11-10",
  toDate: "2026-11-10",
  time: {
    kind: "leave_slots",
    slotIds: ["s2", "s3"],
    hoursBefore: null,
    hoursAfter: null,
    startsBefore: null,
    startsAfter: null,
  },
  ...over,
});

const RANGE = { from: "2026-11-01", to: "2026-11-30" };

describe("expandLeaveSlotsAbsences", () => {
  it("passes other time shapes through untouched, without platform reads", async () => {
    let reads = 0;
    const platform = fakePlatform({
      listLeaveSlots: async () => {
        reads += 1;
        return SLOTS;
      },
    });
    const allDay = absence({ id: "abs-2", time: { kind: "all_day" } });
    const facts = await expandLeaveSlotsAbsences(platform, "school-a", [allDay], RANGE);
    expect(facts).toEqual([allDay]);
    expect(reads).toBe(0);
  });

  it("expands ②③ into their two ranges, the break between them left out", async () => {
    const facts = await expandLeaveSlotsAbsences(fakePlatform(), "school-a", [absence()], RANGE);
    expect(facts.map((f) => f.time)).toEqual([
      { kind: "clock", startsAt: "13:25", endsAt: "16:00" },
      { kind: "clock", startsAt: "16:15", endsAt: "16:40" },
    ]);
    expect(facts.every((f) => f.id === "abs-1" && f.fromDate === "2026-11-10")).toBe(true);
  });

  it("an added hour with a recorded start stands from that start", async () => {
    const facts = await expandLeaveSlotsAbsences(
      fakePlatform(),
      "school-a",
      [
        absence({
          time: {
            kind: "leave_slots",
            slotIds: ["s2"],
            hoursBefore: 1,
            hoursAfter: null,
            startsBefore: "09:00",
            startsAfter: null,
          },
        }),
      ],
      RANGE,
    );
    expect(facts.map((f) => f.time)).toEqual([
      { kind: "clock", startsAt: "09:00", endsAt: "10:00" },
      { kind: "clock", startsAt: "13:25", endsAt: "16:00" },
    ]);
  });

  it("an added hour without a start widens over the day pattern's span", async () => {
    const facts = await expandLeaveSlotsAbsences(
      fakePlatform(),
      "school-a",
      [
        absence({
          time: {
            kind: "leave_slots",
            slotIds: ["s2"],
            hoursBefore: 1,
            hoursAfter: 1,
            startsBefore: null,
            startsAfter: null,
          },
        }),
      ],
      RANGE,
    );
    expect(facts.map((f) => f.time)).toEqual([
      { kind: "clock", startsAt: "08:10", endsAt: "13:25" },
      { kind: "clock", startsAt: "13:25", endsAt: "16:00" },
      { kind: "clock", startsAt: "16:00", endsAt: "16:40" },
    ]);
  });

  it("reads the span from the pattern the day itself names", async () => {
    const platform = fakePlatform({
      listCalendarDays: async () => [
        { date: "2026-11-10", dayType: "class_day", dayScheduleId: "pattern-2" },
      ],
      listDayPatterns: async () => [
        PATTERN,
        {
          id: "pattern-2",
          periods: [{ period: 1, startsAt: "09:00", endsAt: "15:30" }],
        },
      ],
    });
    const facts = await expandLeaveSlotsAbsences(
      platform,
      "school-a",
      [
        absence({
          time: {
            kind: "leave_slots",
            slotIds: ["s2"],
            hoursBefore: 1,
            hoursAfter: null,
            startsBefore: null,
            startsAfter: null,
          },
        }),
      ],
      RANGE,
    );
    expect(facts.map((f) => f.time)).toEqual([
      { kind: "clock", startsAt: "09:00", endsAt: "13:25" },
      { kind: "clock", startsAt: "13:25", endsAt: "16:00" },
    ]);
  });

  it("expands each date of a multi-day absence, inside the range only", async () => {
    const facts = await expandLeaveSlotsAbsences(
      fakePlatform(),
      "school-a",
      [absence({ fromDate: "2026-10-30", toDate: "2026-11-02" })],
      RANGE,
    );
    expect(new Set(facts.map((f) => f.fromDate))).toEqual(new Set(["2026-11-01", "2026-11-02"]));
    expect(facts).toHaveLength(4);
  });
});
