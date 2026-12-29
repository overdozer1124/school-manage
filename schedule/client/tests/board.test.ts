import { datesInRange, weekdayOf } from "@school-manage/calendar-types";
import { describe, expect, it } from "vitest";
import {
  BOARD_MIN_PX,
  boardColumns,
  boardDateOf,
  boardExitHref,
  boardLeaveFit,
  boardLeaveLines,
  boardLeaveSizes,
  boardModeOf,
  boardSearch,
  boardViewOf,
  isLeaveColumn,
  isWorkingDay,
  nextWeekday,
  nextWorkingDay,
} from "../src/board";
import { entryCellLines } from "../src/cells";
import { createDevApi } from "../src/devAdapter";
import { absenceLineText } from "../src/lib";
import type { RangeDayData } from "../src/types";

// The staff-room board's rules (Issue #372). The days below are
// shaped as the range read reports them: a recorded day type wins,
// an unrecorded listed holiday and an unrecorded weekend are closed
// days, and every other unrecorded day is a class day.

type Facts = Parameters<typeof isWorkingDay>[0];

function days(
  from: string,
  to: string,
  recorded: Record<string, string> = {},
  holidays: Record<string, string> = {},
): Facts[] {
  return datesInRange(from, to).map((date) => {
    const weekend = ["sat", "sun"].includes(weekdayOf(date));
    const holiday = holidays[date];
    return {
      date,
      day: { date, dayType: recorded[date] ?? (holiday || weekend ? "closed_day" : "class_day") },
      holidays: holiday ? [{ date, name: holiday, kind: "national_holiday" }] : [],
    };
  });
}

/** Every date of a range recorded as a long vacation. */
const vacation = (from: string, to: string): Record<string, string> =>
  Object.fromEntries(datesInRange(from, to).map((date) => [date, "long_vacation"]));

describe("the next working day", () => {
  it("is tomorrow on an ordinary weekday", () => {
    expect(nextWorkingDay(days("2026-11-10", "2026-11-24"), "2026-11-10")).toBe("2026-11-11");
  });

  it("crosses the weekend: Friday, Saturday and Sunday all give Monday", () => {
    const read = days("2026-11-13", "2026-11-27");
    expect(nextWorkingDay(read, "2026-11-13")).toBe("2026-11-16");
    expect(nextWorkingDay(read, "2026-11-14")).toBe("2026-11-16");
    expect(nextWorkingDay(read, "2026-11-15")).toBe("2026-11-16");
  });

  it("crosses a holiday in the week", () => {
    // 2026-11-03 (Tue) is 文化の日.
    const read = days("2026-11-02", "2026-11-16", {}, { "2026-11-03": "文化の日" });
    expect(nextWorkingDay(read, "2026-11-02")).toBe("2026-11-04");
  });

  it("crosses a weekend and the holiday that follows it", () => {
    // 2027-01-11 (Mon) is 成人の日.
    const read = days("2027-01-08", "2027-01-22", {}, { "2027-01-11": "成人の日" });
    expect(nextWorkingDay(read, "2027-01-08")).toBe("2027-01-12");
  });

  it("crosses a weekday the school recorded as closed", () => {
    const read = days("2026-11-13", "2026-11-27", { "2026-11-16": "closed_day" });
    expect(nextWorkingDay(read, "2026-11-13")).toBe("2026-11-17");
  });

  it("stops on a Saturday the school recorded as a day it opens", () => {
    for (const type of ["class_day", "event_day", "attendance_day"]) {
      const read = days("2026-11-13", "2026-11-27", { "2026-11-14": type });
      expect(nextWorkingDay(read, "2026-11-13")).toBe("2026-11-14");
    }
  });

  it("stops on a listed holiday the school recorded as a day it opens", () => {
    const read = days(
      "2026-11-02",
      "2026-11-16",
      { "2026-11-03": "event_day" },
      { "2026-11-03": "文化の日" },
    );
    expect(nextWorkingDay(read, "2026-11-02")).toBe("2026-11-03");
  });

  it("counts a long vacation's weekdays: 12/25 (Fri) gives 12/28 (Mon)", () => {
    // The Issue's photograph: both days are inside the winter break.
    const read = days("2026-12-25", "2027-01-08", vacation("2026-12-25", "2027-01-07"));
    expect(nextWorkingDay(read, "2026-12-25")).toBe("2026-12-28");
    expect(nextWorkingDay(read, "2026-12-28")).toBe("2026-12-29");
  });

  it("leaves out a long vacation's listed holidays and recorded closures", () => {
    const read = days(
      "2026-12-28",
      "2027-01-11",
      {
        ...vacation("2026-12-28", "2027-01-07"),
        "2026-12-29": "closed_day",
        "2026-12-30": "closed_day",
        "2026-12-31": "closed_day",
      },
      { "2027-01-01": "元日" },
    );
    // 1/1 is the holiday, 1/2 and 1/3 the weekend, 1/4 a Monday.
    expect(nextWorkingDay(read, "2026-12-28")).toBe("2027-01-04");
  });

  it("falls back to the weekday rule for a type it cannot read", () => {
    const facts = (date: string, holidays: Facts["holidays"] = []): Facts => ({
      date,
      day: { date },
      holidays,
    });
    expect(isWorkingDay(facts("2026-11-16"))).toBe(true);
    expect(isWorkingDay(facts("2026-11-14"))).toBe(false);
    expect(isWorkingDay(facts("2026-11-03", [{ name: "文化の日" }]))).toBe(false);
  });

  it("is null when no day read is one, and the reserve is the next weekday", () => {
    const closed = Object.fromEntries(
      datesInRange("2026-11-13", "2026-11-27").map((date) => [date, "closed_day"]),
    );
    expect(nextWorkingDay(days("2026-11-13", "2026-11-27", closed), "2026-11-13")).toBeNull();
    expect(nextWeekday("2026-11-13")).toBe("2026-11-16");
    expect(nextWeekday("2026-11-16")).toBe("2026-11-17");
  });
});

describe("the board's addresses", () => {
  it("opens only when the address asks, an unknown value reading as today", () => {
    expect(boardModeOf("")).toBeNull();
    expect(boardModeOf("?view=v1")).toBeNull();
    expect(boardModeOf("?board=today")).toBe("today");
    expect(boardModeOf("?board=next")).toBe("next");
    expect(boardModeOf("?board=1")).toBe("today");
  });

  it("opens the day a date address names, past or future (Issue #392)", () => {
    for (const date of ["2020-02-29", "2026-11-13", "2031-04-01"]) {
      const search = `?board=date&date=${date}`;
      expect(boardModeOf(search)).toBe("date");
      expect(boardDateOf(search)).toBe(date);
    }
  });

  it("reads a date address without a real day as today", () => {
    for (const rest of [
      "",
      "&date=",
      "&date=2026-02-30",
      "&date=2026-13-01",
      "&date=2027-02-29",
      "&date=2026-2-3",
      "&date=2026/11/13",
      "&date=20261113",
      "&date=tomorrow",
    ]) {
      expect(boardModeOf(`?board=date${rest}`)).toBe("today");
      expect(boardDateOf(`?board=date${rest}`)).toBeNull();
    }
  });

  it("takes a date for the date board alone", () => {
    expect(boardModeOf("?date=2026-11-13")).toBeNull();
    expect(boardModeOf("?board=next&date=2026-11-13")).toBe("next");
    expect(boardDateOf("?board=next&date=2026-11-13")).toBeNull();
  });

  it("carries the other parameters to a date, and drops the date on the way out", () => {
    const dated = boardSearch("?dev=1&board=today&view=v1", "date", "v1", "2026-11-20");
    expect(dated).toBe("?dev=1&board=date&view=v1&date=2026-11-20");
    expect(boardSearch(dated, "date", "v1", "2026-10-01")).toBe(
      "?dev=1&board=date&view=v1&date=2026-10-01",
    );
    expect(boardSearch(dated, "today", "v1")).toBe("?dev=1&board=today&view=v1");
    expect(boardExitHref("/a/schedule/", dated)).toBe("/a/schedule/?dev=1");
  });

  it("keeps the page's other parameters going in and out", () => {
    expect(boardSearch("?dev=1", "next", "v1")).toBe("?dev=1&board=next&view=v1");
    expect(boardSearch("?board=next&view=v1", "today", null)).toBe("?board=today");
    expect(boardExitHref("/a/schedule/", "?dev=1&board=next&view=v1")).toBe("/a/schedule/?dev=1");
    expect(boardExitHref("/a/schedule/", "?board=today")).toBe("/a/schedule/");
  });
});

describe("the board's table and columns", () => {
  it("takes the named table, else the first staff rows table, never an archived one", async () => {
    const { views } = await createDevApi().getBootstrap();
    const month = views.find((v) => v.id === "view-month-staff")!;
    expect(boardViewOf(views, null)?.audience).toBe("staff");
    expect(boardViewOf(views, "view-month-staff")?.id).toBe("view-month-staff");
    expect(boardViewOf(views, "no-such-view")).toBe(boardViewOf(views, null));
    expect(boardViewOf([{ ...month, isArchived: true }], month.id)).toBeNull();
  });

  it("places every column once, whatever its kind", async () => {
    const bootstrap = await createDevApi().getBootstrap();
    for (const view of bootstrap.views) {
      const { head, main, strip } = boardColumns(view, bootstrap);
      const placed = [...head, ...main, ...strip].map((c) => c.id).sort();
      expect(placed).toEqual(view.columns.map((c) => c.id).sort());
    }
  });

  it("stands the duties first in the head, whatever the table's order", async () => {
    const bootstrap = await createDevApi().getBootstrap();
    const view = bootstrap.views.find((v) => v.id === "view-month-staff")!;
    const duty = view.columns.find((c) => c.sourceKind === "duty")!;
    const leave = view.columns.find((c) => isLeaveColumn(c, bootstrap))!;
    for (const [dutySort, leaveSort] of [
      [900, 1],
      [1, 900],
    ]) {
      const columns = view.columns.map((c) =>
        c.id === duty.id
          ? { ...c, sort: dutySort! }
          : c.id === leave.id
            ? { ...c, sort: leaveSort! }
            : c,
      );
      const { head } = boardColumns({ columns }, bootstrap);
      expect(head[0]!.sourceKind).toBe("duty");
      expect(head.at(-1)!.id).toBe(leave.id);
    }
  });
});

describe("the leave panel's lines (Issue #386)", () => {
  const ALL_DAY = { kind: "all_day" };
  const SLOT_5 = {
    kind: "leave_slots",
    slotIds: ["slot-5"],
    hoursBefore: null,
    hoursAfter: null,
    startsBefore: null,
    startsAfter: null,
  };
  const clock = (startsAt: string, endsAt: string | null) => ({ kind: "clock", startsAt, endsAt });
  const NAMES = ["田畑", "小山", "出藤", "寺井", "吉村", "ジェームス", "江守"];

  type Leave = [name: string, subdivisionKey: string | null, time: unknown, more?: object];

  /** The lines as they read, and as they came from the table. */
  async function gather(leaves: Leave[], edit: Partial<RangeDayData> = {}, showTime = true) {
    const api = createDevApi();
    const boot = await api.getBootstrap();
    const model = boot.masters.staff[0]!;
    const bootstrap = {
      ...boot,
      masters: {
        ...boot.masters,
        staff: NAMES.map((name) => ({ ...model, id: `s-${name}`, name })),
      },
    };
    const view = boot.views.find((v) => v.id === "view-month-staff")!;
    const range = await api.getRange({ from: "2026-12-28", to: "2026-12-28", viewId: view.id });
    const day: RangeDayData = {
      ...range.days[0]!,
      events: [],
      entryOrder: [],
      absences: leaves.map(([name, subdivisionKey, time, more]) => ({
        id: `a-${name}`,
        staffId: `s-${name}`,
        kind: "leave",
        fromDate: "2026-12-28",
        toDate: "2026-12-28",
        time,
        ...(subdivisionKey ? { subdivisionKey } : {}),
        ...more,
      })),
      ...edit,
    };
    const column = view.columns.find((c) => isLeaveColumn(c, bootstrap))!;
    const entries = entryCellLines(day, column, bootstrap, showTime);
    return {
      bootstrap,
      day,
      lines: boardLeaveLines(entries, day, bootstrap, showTime).map(
        ({ time, label, people, entry }) =>
          entry ? entry.text : [time, label, people.map((p) => p.name).join("・")].join("|"),
      ),
    };
  }

  /** The day ODN photographed. */
  const REPORTED: Leave[] = [
    ["田畑", "special", ALL_DAY],
    ["小山", "annual", SLOT_5],
    ["出藤", "annual", ALL_DAY],
    ["寺井", "annual", ALL_DAY],
    ["吉村", "annual", ALL_DAY],
    ["ジェームス", "annual", ALL_DAY],
    ["江守", "annual", SLOT_5],
  ];

  it("gathers the same time and classification, whole days first", async () => {
    expect((await gather(REPORTED)).lines).toEqual([
      "|特休1日|田畑",
      "|年休1日|出藤・寺井・吉村・ジェームス",
      "12:55〜16:40|年休⑤|小山・江守",
    ]);
  });

  it("keeps apart what differs in the time or in the classification", async () => {
    const { lines } = await gather([
      ["田畑", "annual", clock("13:25", "16:40")],
      ["小山", "annual", clock("13:25", "16:00")],
      ["出藤", "special", clock("13:25", "16:40")],
      ["寺井", "annual", clock("08:10", "10:10")],
      ["吉村", "annual", clock("13:25", null)],
      ["ジェームス", "annual", { kind: "half_day", half: "am" }],
      ["江守", "annual", { kind: "half_day", half: "pm" }],
    ]);
    // By start, the earlier end first; a tie keeps the table's order.
    expect(lines).toEqual([
      "午前|年休|ジェームス",
      "08:10〜10:10|年休2h|寺井",
      "午後|年休|江守",
      "13:25〜16:00|年休|小山",
      "13:25〜16:40|年休|田畑",
      "13:25〜16:40|特休|出藤",
      "13:25〜|年休|吉村",
    ]);
  });

  it("keeps the day's saved order among the names and the untimed lines", async () => {
    const saved = ["江守", "ジェームス", "田畑", "小山"].map((name) => ({
      kind: "absence" as const,
      id: `a-${name}`,
    }));
    expect((await gather(REPORTED, { entryOrder: saved })).lines).toEqual([
      "|年休1日|ジェームス・出藤・寺井・吉村",
      "|特休1日|田畑",
      "12:55〜16:40|年休⑤|江守・小山",
    ]);
  });

  it("shows no classification the reader may not see, and no hidden time", async () => {
    // The restricted shape: no subdivisionKey at all.
    const restricted = REPORTED.map(([name, , time]): Leave => [name, null, time]);
    expect((await gather(restricted)).lines).toEqual([
      "||田畑・出藤・寺井・吉村・ジェームス",
      "12:55〜16:40|休暇⑤|小山・江守",
    ]);
    // A view without times: neither shown nor told by the order,
    // and leaves that read alike stand together.
    const timed: Leave[] = [
      ["田畑", "annual", { kind: "half_day", half: "pm" }],
      ["小山", "special", ALL_DAY],
      ["出藤", "annual", { kind: "half_day", half: "am" }],
    ];
    expect((await gather(timed, {}, false)).lines).toEqual(["|年休|田畑・出藤", "|特休1日|小山"]);
  });

  it("leaves a provisional entry the line the tables give it", async () => {
    const template = (await createDevApi().getBootstrap()).kindTemplates.find(
      (t) => t.kindCode === "leave",
    )!;
    const provisional = {
      id: "ev-provisional",
      kind: "other",
      kindLabel: template.name,
      title: `来客（${template.name}）`,
      assignees: [{ kind: "free_text", name: "来客" }],
      startsOn: "2026-12-28",
      time: { kind: "half_day", half: "am" },
    };
    const { lines } = await gather(REPORTED, { events: [provisional] });
    expect(lines).toEqual([
      "|特休1日|田畑",
      "|年休1日|出藤・寺井・吉村・ジェームス",
      "午前 来客",
      "12:55〜16:40|年休⑤|小山・江守",
    ]);
  });

  it("leaves the tables' own lines as they were", async () => {
    const { bootstrap, day } = await gather([
      ["田畑", "special", ALL_DAY],
      ["小山", "annual", SLOT_5],
      ["出藤", "annual", clock("13:25", "16:40")],
      ["寺井", "annual", clock("08:10", "10:10")],
      ["吉村", null, clock("08:10", "10:10")],
      ["江守", null, SLOT_5],
    ]);
    expect(day.absences.map((a) => absenceLineText(a, bootstrap))).toEqual([
      "田畑 特休1日",
      "12:55〜16:40 小山 年休⑤",
      "13:25〜16:40 出藤（年休）",
      "08:10〜10:10 寺井 年休2h",
      "08:10〜10:10 吉村",
      "12:55〜16:40 江守 休暇⑤",
    ]);
  });
});

describe("the leave panel's text size (Issue #386)", () => {
  it("steps down to six tenths of the board's, never under the board's floor", () => {
    expect(boardLeaveSizes(40)).toEqual([40, 36, 32, 28, 24]);
    expect(boardLeaveSizes(20)).toEqual([20, 18, 16, 14]);
    expect(boardLeaveSizes(BOARD_MIN_PX)).toEqual([BOARD_MIN_PX]);
  });

  it("takes the largest that fits, one column before two, and says when none does", () => {
    expect(boardLeaveFit(40, () => true)).toEqual({ size: 40, two: false });
    expect(boardLeaveFit(40, ({ size }) => size <= 30)).toEqual({ size: 28, two: false });
    expect(boardLeaveFit(40, ({ size, two }) => two && size <= 36)).toEqual({
      size: 36,
      two: true,
    });
    expect(boardLeaveFit(40, () => false)).toBeNull();
  });
});
