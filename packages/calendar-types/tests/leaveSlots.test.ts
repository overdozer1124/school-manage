import { describe, expect, it } from "vitest";
import {
  calendarTimeSchema,
  leaveSlotOptions,
  leaveSlotSchema,
  leaveSlotsClockRanges,
  leaveSlotsDaySpan,
  leaveSlotsHoursProblem,
  leaveSlotsTimePrefix,
  leaveSlotsDisplayText,
  sortedLeaveSlotIds,
  validateLeaveSlotsTime,
  type LeaveSlot,
  type LeaveSlotsTime,
} from "../src/index.js";

/**
 * Issue #202: the leave slots （区分） and the leave_slots time.
 * The example master is Araki's own municipality's five slots
 * (his words, 2026-12-14): ① 8:10–12:55, ② 13:25–16:00 and
 * ③ 16:15–16:40 on class days; ④ 8:10–12:10 and ⑤ 12:55–16:40
 * on long vacations only — all under 年休 (the key "annual").
 */
const slot = (over: Partial<LeaveSlot> & { id: string }): LeaveSlot => ({
  schoolId: "school-1",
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

export const ARAKI_SLOTS: LeaveSlot[] = [
  slot({ id: "s1", name: "年休①", mark: "①", startsAt: "08:10", endsAt: "12:55", sortOrder: 10 }),
  slot({ id: "s2", name: "年休②", mark: "②", startsAt: "13:25", endsAt: "16:00", sortOrder: 20 }),
  slot({ id: "s3", name: "年休③", mark: "③", startsAt: "16:15", endsAt: "16:40", sortOrder: 30 }),
  slot({
    id: "s4",
    name: "年休④",
    mark: "④",
    startsAt: "08:10",
    endsAt: "12:10",
    dayTypes: ["long_vacation"],
    sortOrder: 40,
  }),
  slot({
    id: "s5",
    name: "年休⑤",
    mark: "⑤",
    startsAt: "12:55",
    endsAt: "16:40",
    dayTypes: ["long_vacation"],
    sortOrder: 50,
  }),
];

const time = (over: Partial<LeaveSlotsTime> & { slotIds: string[] }): LeaveSlotsTime => ({
  kind: "leave_slots",
  hoursBefore: null,
  hoursAfter: null,
  startsBefore: null,
  startsAfter: null,
  ...over,
});

describe("leaveSlotSchema", () => {
  it("accepts a slot and refuses an empty day-type or subdivision list", () => {
    expect(leaveSlotSchema.safeParse(ARAKI_SLOTS[0]).success).toBe(true);
    expect(leaveSlotSchema.safeParse({ ...ARAKI_SLOTS[0], dayTypes: [] }).success).toBe(false);
    expect(leaveSlotSchema.safeParse({ ...ARAKI_SLOTS[0], subdivisionKeys: [] }).success).toBe(
      false,
    );
  });

  it("refuses a slot that does not end after it starts", () => {
    expect(
      leaveSlotSchema.safeParse({ ...ARAKI_SLOTS[0], startsAt: "12:55", endsAt: "08:10" }).success,
    ).toBe(false);
  });
});

describe("calendarTimeSchema leave_slots", () => {
  it("accepts the shape as designed", () => {
    expect(
      calendarTimeSchema.safeParse(time({ slotIds: ["s2", "s3"], hoursBefore: 1 })).success,
    ).toBe(true);
  });

  it("refuses no slots, a repeated slot and fractional hours", () => {
    expect(calendarTimeSchema.safeParse(time({ slotIds: [] })).success).toBe(false);
    expect(calendarTimeSchema.safeParse(time({ slotIds: ["s2", "s2"] })).success).toBe(false);
    expect(calendarTimeSchema.safeParse(time({ slotIds: ["s2"], hoursBefore: 1.5 })).success).toBe(
      false,
    );
    expect(calendarTimeSchema.safeParse(time({ slotIds: ["s2"], hoursAfter: 0 })).success).toBe(
      false,
    );
  });

  it("refuses a start time with no hours on its side", () => {
    expect(
      calendarTimeSchema.safeParse(time({ slotIds: ["s2"], startsBefore: "08:00" })).success,
    ).toBe(false);
    expect(
      calendarTimeSchema.safeParse(time({ slotIds: ["s2"], hoursAfter: 2, startsAfter: "16:40" }))
        .success,
    ).toBe(true);
  });
});

describe("leaveSlotOptions", () => {
  it("on a class day offers ①②③ and not the long-vacation slots", () => {
    const options = leaveSlotOptions(ARAKI_SLOTS, {
      dayType: "class_day",
      subdivisionKey: "annual",
    });
    expect(options.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("on a long vacation offers ④⑤ only", () => {
    const options = leaveSlotOptions(ARAKI_SLOTS, {
      dayType: "long_vacation",
      subdivisionKey: "annual",
    });
    expect(options.map((s) => s.id)).toEqual(["s4", "s5"]);
  });

  it("with the day type undecided offers every slot of the subdivision", () => {
    const options = leaveSlotOptions(ARAKI_SLOTS, { dayType: null, subdivisionKey: "annual" });
    expect(options.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
  });

  it("offers nothing without a subdivision, and skips retired slots", () => {
    expect(leaveSlotOptions(ARAKI_SLOTS, { dayType: null, subdivisionKey: null })).toEqual([]);
    expect(
      leaveSlotOptions(ARAKI_SLOTS, { dayType: null, subdivisionKey: "sick" }).map((s) => s.id),
    ).toEqual([]);
    const retired = ARAKI_SLOTS.map((s) => (s.id === "s2" ? { ...s, active: false } : s));
    expect(
      leaveSlotOptions(retired, { dayType: "class_day", subdivisionKey: "annual" }).map(
        (s) => s.id,
      ),
    ).toEqual(["s1", "s3"]);
  });
});

describe("validateLeaveSlotsTime", () => {
  const judge = (
    t: LeaveSlotsTime,
    dayType: string | null = "class_day",
    key: string | null = "annual",
  ) => validateLeaveSlotsTime(t, ARAKI_SLOTS, { dayType, subdivisionKey: key }).map((p) => p.code);

  it("accepts ②③ together — the break between them is not an overlap", () => {
    expect(judge(time({ slotIds: ["s2", "s3"] }))).toEqual([]);
  });

  it("refuses ① with ④: their times overlap (and ④ is not a class-day slot)", () => {
    const problems = validateLeaveSlotsTime(time({ slotIds: ["s1", "s4"] }), ARAKI_SLOTS, {
      dayType: null,
      subdivisionKey: "annual",
    });
    expect(problems.map((p) => p.code)).toEqual(["overlap"]);
  });

  it("names an unknown slot, a retired slot, a subdivision mismatch and a day-type mismatch", () => {
    expect(judge(time({ slotIds: ["nope"] }))).toEqual(["unknown_slot"]);
    const retired = ARAKI_SLOTS.map((s) => (s.id === "s2" ? { ...s, active: false } : s));
    expect(
      validateLeaveSlotsTime(time({ slotIds: ["s2"] }), retired, {
        dayType: "class_day",
        subdivisionKey: "annual",
      }).map((p) => p.code),
    ).toEqual(["inactive_slot"]);
    expect(judge(time({ slotIds: ["s2"] }), "class_day", "sick")).toEqual(["subdivision_mismatch"]);
    expect(judge(time({ slotIds: ["s4"] }), "class_day")).toEqual(["day_type_mismatch"]);
    expect(judge(time({ slotIds: ["s2"] }), "class_day", null)).toEqual(["no_subdivision"]);
  });

  it("with the day type undecided, a long-vacation slot is not a mismatch", () => {
    expect(judge(time({ slotIds: ["s4"] }), null)).toEqual([]);
  });

  it("refuses added hours that do not stand on their own side of the slots", () => {
    // ② stands 13:25–16:00. Hours before it must end by its
    // start: an hour recorded from 13:00 ends at 14:00, past it.
    expect(
      validateLeaveSlotsTime(
        time({ slotIds: ["s2"], hoursBefore: 1, startsBefore: "13:00" }),
        ARAKI_SLOTS,
        { dayType: "class_day", subdivisionKey: "annual" },
      ),
    ).toEqual([{ code: "before_not_before_slots", slotId: "s2" }]);
    // Hours after it must begin at its end: an hour recorded
    // from 15:30 begins before ② is over.
    expect(judge(time({ slotIds: ["s2"], hoursAfter: 1, startsAfter: "15:30" }))).toEqual([
      "after_not_after_slots",
    ]);
  });

  it("refuses hours placed wholly on the wrong side of the slots", () => {
    // Neither span touches ② (13:25–16:00) at all — the hour
    // before stands after it, the hour after stands before it —
    // but each stands on the wrong side, so the table's
    // 「1h＋年休②」 / 「年休②＋1h」 would read backwards.
    expect(judge(time({ slotIds: ["s2"], hoursBefore: 1, startsBefore: "17:00" }))).toEqual([
      "before_not_before_slots",
    ]);
    expect(judge(time({ slotIds: ["s2"], hoursAfter: 1, startsAfter: "09:00" }))).toEqual([
      "after_not_after_slots",
    ]);
  });

  it("refuses hours before that stand between two chosen slots", () => {
    // ① ends 12:55 and ③ starts 16:15. An hour from 13:00
    // stands in the gap between them — after the first slot
    // has begun, so it is not hours before the slots.
    expect(
      validateLeaveSlotsTime(
        time({ slotIds: ["s1", "s3"], hoursBefore: 1, startsBefore: "13:00" }),
        ARAKI_SLOTS,
        { dayType: "class_day", subdivisionKey: "annual" },
      ),
    ).toEqual([{ code: "before_not_before_slots", slotId: "s1" }]);
  });

  it("accepts added hours that only touch a slot's edge, and hours with no recorded start", () => {
    // 12:25 + 1h ends exactly at ②'s start, and an hour from
    // 16:00 stands from ②'s end: touching is not overlapping.
    expect(judge(time({ slotIds: ["s2"], hoursBefore: 1, startsBefore: "12:25" }))).toEqual([]);
    expect(judge(time({ slotIds: ["s2"], hoursAfter: 1, startsAfter: "16:00" }))).toEqual([]);
    // With no recorded start the hours stand by the wider
    // fallback reading, which cannot run into a slot here.
    expect(judge(time({ slotIds: ["s2"], hoursBefore: 1 }))).toEqual([]);
    expect(judge(time({ slotIds: ["s2"], hoursAfter: 1 }))).toEqual([]);
  });
});

describe("sortedLeaveSlotIds", () => {
  it("stores the ids in the slots' display order", () => {
    expect(sortedLeaveSlotIds(["s3", "s2"], ARAKI_SLOTS)).toEqual(["s2", "s3"]);
  });
});

describe("leaveSlotsClockRanges", () => {
  const span = { startsAt: "08:10", endsAt: "16:40" };

  it("is the slots' own ranges, the break between them left out", () => {
    expect(leaveSlotsClockRanges(time({ slotIds: ["s2", "s3"] }), ARAKI_SLOTS, span)).toEqual([
      { startsAt: "13:25", endsAt: "16:00" },
      { startsAt: "16:15", endsAt: "16:40" },
    ]);
  });

  it("with a recorded start, the added hours stand from that start", () => {
    expect(
      leaveSlotsClockRanges(
        time({ slotIds: ["s2", "s3"], hoursBefore: 1, startsBefore: "09:00" }),
        ARAKI_SLOTS,
        span,
      ),
    ).toEqual([
      { startsAt: "09:00", endsAt: "10:00" },
      { startsAt: "13:25", endsAt: "16:00" },
      { startsAt: "16:15", endsAt: "16:40" },
    ]);
  });

  it("without a start, the hours before widen to the day's span start", () => {
    expect(
      leaveSlotsClockRanges(time({ slotIds: ["s2"], hoursBefore: 1 }), ARAKI_SLOTS, span),
    ).toEqual([
      { startsAt: "08:10", endsAt: "13:25" },
      { startsAt: "13:25", endsAt: "16:00" },
    ]);
    expect(
      leaveSlotsClockRanges(time({ slotIds: ["s2"], hoursAfter: 1 }), ARAKI_SLOTS, span),
    ).toEqual([
      { startsAt: "13:25", endsAt: "16:00" },
      { startsAt: "16:00", endsAt: "16:40" },
    ]);
  });

  it("a fallback range that would be empty is left out", () => {
    // ① starts at the span's own start: hours before it have
    // nowhere wider to stand.
    expect(
      leaveSlotsClockRanges(time({ slotIds: ["s1"], hoursBefore: 1 }), ARAKI_SLOTS, span),
    ).toEqual([{ startsAt: "08:10", endsAt: "12:55" }]);
  });

  it("leaveSlotsDaySpan reads the pattern's earliest start and latest end", () => {
    expect(
      leaveSlotsDaySpan([
        { period: 1, startsAt: "08:50", endsAt: "09:40" },
        { period: 0, startsAt: "08:10", endsAt: "08:40" },
        { period: 99, startsAt: "16:00", endsAt: "16:40" },
      ]),
    ).toEqual({ startsAt: "08:10", endsAt: "16:40" });
    expect(leaveSlotsDaySpan([])).toBeNull();
  });
});

describe("leaveSlotsDisplayText", () => {
  it("composes the classification and the marks in display order", () => {
    expect(leaveSlotsDisplayText(time({ slotIds: ["s3", "s2"] }), ARAKI_SLOTS, "年休")).toBe(
      "年休②③",
    );
  });

  it("writes the added hours on their own side", () => {
    expect(
      leaveSlotsDisplayText(time({ slotIds: ["s2", "s3"], hoursBefore: 1 }), ARAKI_SLOTS, "年休"),
    ).toBe("1h＋年休②③");
    expect(
      leaveSlotsDisplayText(time({ slotIds: ["s2"], hoursAfter: 1 }), ARAKI_SLOTS, "年休"),
    ).toBe("年休②＋1h");
    expect(
      leaveSlotsDisplayText(
        time({ slotIds: ["s2"], hoursBefore: 1, hoursAfter: 1 }),
        ARAKI_SLOTS,
        "年休",
      ),
    ).toBe("1h＋年休②＋1h");
  });

  it("stands under the generic word when the classification is hidden", () => {
    expect(
      leaveSlotsDisplayText(time({ slotIds: ["s2", "s3"], hoursBefore: 1 }), ARAKI_SLOTS, "休暇"),
    ).toBe("1h＋休暇②③");
  });
});

describe("slot time limits (#290)", () => {
  it("spans breaks in clock order and adds hours on either side", () => {
    const prefix = (
      slotIds: string[],
      hoursBefore: number | null = null,
      hoursAfter: number | null = null,
    ) => leaveSlotsTimePrefix(time({ slotIds, hoursBefore, hoursAfter }), ARAKI_SLOTS);
    expect(prefix(["s1"])).toBe("8:10〜12:55 ");
    expect(prefix(["s3", "s2"])).toBe("13:25〜16:40 ");
    expect(prefix(["s1"], null, 1)).toBe("8:10〜13:55 ");
    expect(prefix(["s2", "s1"])).toBe("8:10〜16:00 ");
    expect(prefix(["s2"], 1, 1)).toBe("12:25〜17:00 ");
    expect(
      leaveSlotsTimePrefix(
        time({ slotIds: ["s2"], hoursBefore: 1, startsBefore: "11:00" }),
        ARAKI_SLOTS,
      ),
    ).toBe("11:00〜16:00 ");
  });
  it("allows equality but rejects overruns on either side", () => {
    const check = (startsAt: string, endsAt: string) =>
      leaveSlotsHoursProblem(
        time({ slotIds: ["s2"], hoursBefore: 1, hoursAfter: 1 }),
        ARAKI_SLOTS,
        { startsAt, endsAt },
      );
    expect(check("12:25", "17:00")).toBeNull();
    expect(check("12:26", "17:00")?.code).toBe("before_day_start");
    expect(check("12:25", "16:59")?.code).toBe("after_day_end");
    const span = { startsAt: "08:10", endsAt: "16:40" };
    expect(
      leaveSlotsHoursProblem(time({ slotIds: ["s1"], hoursBefore: 1 }), ARAKI_SLOTS, span)?.code,
    ).toBe("before_day_start");
    expect(
      leaveSlotsHoursProblem(time({ slotIds: ["s5"], hoursAfter: 1 }), ARAKI_SLOTS, span)?.code,
    ).toBe("after_day_end");
    // Hours placed with their own start are checked from there.
    expect(
      leaveSlotsHoursProblem(
        time({ slotIds: ["s2"], hoursBefore: 1, startsBefore: "08:00" }),
        ARAKI_SLOTS,
        span,
      )?.code,
    ).toBe("before_day_start");
    expect(
      leaveSlotsHoursProblem(
        time({ slotIds: ["s2"], hoursBefore: 1, startsBefore: "08:10" }),
        ARAKI_SLOTS,
        span,
      ),
    ).toBeNull();
  });
});
