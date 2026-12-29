import type { DayGanttAway, DayGanttEvent } from "@school-manage/calendar-types";
import { describe, expect, it } from "vitest";
import {
  ganttAxis,
  ganttDateOf,
  ganttExitHref,
  ganttModel,
  ganttPosition,
  ganttSearch,
  openingView,
  tablePlaceOf,
  tableSearch,
  withoutTablePlace,
  isGanttAddress,
  type GanttRow,
} from "../src/gantt";
import { DEV_BOOTSTRAP } from "../src/devAdapter";
import type { BootstrapData, DayGanttData, ViewDefinitionData } from "../src/types";

// The one-day gantt's rules (Issue #395). The fixture's roster is
// teacher-1 (田中), teacher-2 (佐藤) and teacher-3 (鈴木).

const clock = (startsAt: string, endsAt: string | null) => ({ kind: "clock", startsAt, endsAt });
const event = (over: Partial<DayGanttEvent> = {}): DayGanttEvent => ({
  id: "e1",
  title: "職員会議",
  time: clock("15:30", "16:30"),
  cancelled: false,
  staffIds: [],
  ...over,
});
const leave = (time: unknown, over: Partial<DayGanttAway> = {}): DayGanttAway => ({
  id: "l1",
  kind: "leave",
  staffIds: ["teacher-2"],
  names: [],
  roleIds: [],
  time,
  subdivisionKey: "annual",
  ...over,
});
const trip = (time: unknown, over: Partial<DayGanttAway> = {}): DayGanttAway => ({
  ...leave(time),
  id: "t1",
  kind: "business_trip",
  subdivisionKey: null,
  title: "県教研大会",
  location: "県庁",
  ...over,
});
/** A person's row, wherever the day's order puts it. */
const rowFor = (staff: GanttRow[], id: string) => staff.find((row) => row.id === id)!;
const model = (
  { events = [], away = [], dayType = "class_day" }: Partial<DayGanttData> & { dayType?: string },
  bootstrap: BootstrapData = DEV_BOOTSTRAP,
) =>
  ganttModel(
    {
      date: "2026-11-17",
      day: { dayType, dayTypeLabel: null, dayScheduleId: "pattern-a" },
      holidays: [],
      events,
      away,
    },
    bootstrap,
  );
/** The one bar of a day holding one absence. */
const awayBar = (away: DayGanttAway) => {
  const bars = model({ away: [away] }).staff.flatMap((row) => row.bars);
  expect(bars).toHaveLength(1);
  return bars[0]!;
};

describe("a bar's place", () => {
  it("is its time on the axis", () => {
    const axis = { start: 8 * 60, end: 18 * 60 };
    expect(ganttPosition({ start: 8 * 60, end: 9 * 60 }, axis)).toEqual({ left: 0, width: 10 });
    expect(ganttPosition({ start: 13 * 60, end: 15 * 60 + 30 }, axis)).toEqual({
      left: 50,
      width: 25,
    });
  });

  it("stands on 8:00 to 17:00, widened to the hour by what lies outside", () => {
    expect(ganttAxis([])).toEqual({ start: 480, end: 1020 });
    expect(ganttAxis([{ start: 7 * 60 + 40, end: 18 * 60 + 10 }])).toEqual({
      start: 7 * 60,
      end: 19 * 60,
    });
    expect(ganttAxis([{ start: 19 * 60 + 30, end: null }])).toEqual({ start: 480, end: 21 * 60 });
    expect(ganttAxis([{ start: 23 * 60 + 30, end: null }]).end).toBe(24 * 60);
  });

  it("is shared by the events and the staff", () => {
    const { axis, events, staff } = model({
      events: [event({ time: { kind: "all_day" } })],
      away: [trip(clock("07:10", "12:00"))],
    });
    expect(axis).toEqual({ start: 7 * 60, end: 17 * 60 });
    expect(events.bars[0]).toMatchObject({ start: 7 * 60, end: 17 * 60 });
    expect(rowFor(staff, "teacher-2").bars[0]).toMatchObject({ start: 7 * 60 + 10, end: 12 * 60 });
  });

  it("follows periods, half days and leave slots", () => {
    expect(awayBar(trip({ kind: "periods", from: 2, to: 4 }))).toMatchObject({
      start: 9 * 60 + 50,
      end: 12 * 60 + 40,
      text: "2〜4限 県教研大会（県庁）",
      full: "2〜4限 県教研大会（県庁）（出張、9:50〜12:40）",
    });
    expect(awayBar(trip({ kind: "half_day", half: "am" }))).toMatchObject({ start: 480, end: 720 });
    expect(awayBar(trip({ kind: "half_day", half: "pm" }))).toMatchObject({
      start: 720,
      end: 1020,
    });
    const slots = {
      kind: "leave_slots",
      slotIds: ["slot-2"],
      hoursBefore: 1,
      hoursAfter: null,
      startsBefore: null,
      startsAfter: null,
    };
    expect(awayBar(leave(slots))).toMatchObject({
      start: 12 * 60 + 25,
      end: 16 * 60,
      text: "12:25〜16:00 1h＋年休②",
    });
  });

  it("runs on to the axis's end for someone away without an end, an hour for an event", () => {
    expect(awayBar(trip(clock("14:00", null)))).toMatchObject({
      start: 14 * 60,
      end: 17 * 60,
      open: true,
      text: "14:00〜 県教研大会（県庁）",
    });
    const { events } = model({ events: [event({ time: clock("14:00", null) })] });
    expect(events.bars[0]).toMatchObject({ start: 14 * 60, end: 15 * 60, open: true });
  });

  it("takes the whole width for a whole day, no time, or one that cannot be placed", () => {
    const whole = { start: 480, end: 1020, whole: true };
    expect(awayBar(leave({ kind: "all_day" }))).toMatchObject(whole);
    expect(awayBar(leave(null))).toMatchObject(whole);
    expect(awayBar(trip({ kind: "periods", from: 9, to: 9 }))).toMatchObject(whole);
    const { events } = model({
      events: [event({ time: { kind: "all_day" } }), event({ id: "e2", time: null })],
    });
    expect(events.bars.map((bar) => bar.text).sort()).toEqual(["終日 職員会議", "職員会議"].sort());
    for (const bar of events.bars) expect(bar).toMatchObject(whole);
    expect(new Set(events.bars.map((bar) => bar.lane)).size).toBe(2);
  });
});

describe("a bar's words", () => {
  it("are the leave's line in the tables, without the name", () => {
    expect(awayBar(leave(clock("08:10", "09:10"))).text).toBe("8:10〜9:10 年休1h");
    expect(awayBar(leave({ kind: "all_day" })).text).toBe("年休1日");
    expect(awayBar(leave(clock("13:25", "16:40"))).text).toBe("13:25〜16:40 年休");
  });

  it("say 休暇 where the reader may not see the classification", () => {
    const hidden = leave(clock("08:10", "09:10"));
    delete hidden.subdivisionKey;
    expect(awayBar(hidden).text).toBe("8:10〜9:10 休暇");
  });

  it("are 「開始〜終了 題名」 for the rest", () => {
    const { events } = model({ events: [event()] });
    expect(events.bars[0]!.text).toBe("15:30〜16:30 職員会議");
    expect(awayBar(trip(clock("09:00", "12:00"))).text).toBe("9:00〜12:00 県教研大会（県庁）");
    expect(awayBar(trip(clock("09:00", "12:00"), { title: null, location: null })).text).toBe(
      "9:00〜12:00 出張",
    );
  });
});

describe("the rows", () => {
  it("list the whole roster, the free included, whoever has a bar on top", () => {
    const { staff } = model({ away: [leave({ kind: "all_day" })] });
    expect(staff.map((row) => [row.name, row.bars.length, row.away])).toEqual([
      ["佐藤先生", 1, true],
      ["田中先生", 0, false],
      ["鈴木先生", 0, false],
    ]);
  });

  it("give an event of several people to each of them, without calling them away", () => {
    const { staff } = model({ events: [event({ staffIds: ["teacher-1", "teacher-3"] })] });
    expect(staff.map((row) => [row.id, row.bars.map((bar) => bar.tone)])).toEqual([
      ["teacher-1", ["event"]],
      ["teacher-3", ["event"]],
      ["teacher-2", []],
    ]);
    expect(staff.some((row) => row.away)).toBe(false);
  });

  it("keep a cancelled event on top alone", () => {
    const { events, staff } = model({
      events: [event({ cancelled: true, staffIds: ["teacher-1"] })],
    });
    expect(events.bars[0]).toMatchObject({
      cancelled: true,
      text: "15:30〜16:30 【中止】 職員会議",
    });
    expect(staff.map((row) => row.bars)).toEqual([[], [], []]);
  });

  it("put overlapping bars in lanes of their own", () => {
    const { staff } = model({
      events: [event({ time: clock("09:30", "10:30"), staffIds: ["teacher-2"] })],
      away: [leave(clock("09:00", "10:00"))],
    });
    const row = rowFor(staff, "teacher-2");
    expect(row).toMatchObject({ lanes: 2 });
    expect(row.bars.map((bar) => bar.lane)).toEqual([0, 1]);
  });

  it("lose nobody who is away without being on the roster", () => {
    const nobody = { staffIds: [], names: [], roleIds: [] };
    const { staff } = model({
      away: [
        trip(null, { ...nobody, id: "a", names: ["外部講師"] }),
        trip(null, { ...nobody, id: "b", roleIds: ["role-1"] }),
        trip(null, { ...nobody, id: "c" }),
        trip(null, { ...nobody, id: "d", staffIds: ["gone"] }),
      ],
    });
    expect(staff.map((row) => row.name)).toEqual([
      "（名簿にない職員）",
      "外部講師",
      "教務主任（担当未定）",
      "（担当未定）",
      "田中先生",
      "佐藤先生",
      "鈴木先生",
    ]);
  });

  it("leave out a retired member, but for a day that holds something of theirs", () => {
    const bootstrap: BootstrapData = {
      ...DEV_BOOTSTRAP,
      masters: {
        ...DEV_BOOTSTRAP.masters,
        staff: DEV_BOOTSTRAP.masters.staff.map((member) =>
          member.id === "teacher-2" ? { ...member, active: false } : member,
        ),
      },
    };
    expect(model({}, bootstrap).staff.map((row) => row.name)).toEqual(["田中先生", "鈴木先生"]);
    expect(model({ away: [leave(null)] }, bootstrap).staff).toHaveLength(3);
  });
});

describe("the rows' order (Issue #398)", () => {
  const order = (day: Parameters<typeof model>[0]) => model(day).staff.map((row) => row.id);
  const [one, two, three] = ["teacher-1", "teacher-2", "teacher-3"] as const;

  it("puts whoever has a bar over whoever has none, whatever the bar is", () => {
    expect(order({})).toEqual([one, two, three]);
    const timed = clock("10:00", "11:00");
    for (const day of [
      { away: [leave(timed, { staffIds: [three] })] },
      { away: [trip(timed, { staffIds: [three] })] },
      { events: [event({ staffIds: [three] })] },
    ]) {
      expect(order(day)).toEqual([three, one, two]);
    }
  });

  it("keeps the roster's order among those with a bar and among those without", () => {
    // 鈴木 comes first in the data and in the day, 佐藤 after.
    const day = {
      away: [
        trip(clock("08:10", "09:00"), { staffIds: [three] }),
        leave(clock("15:00", "16:00"), { staffIds: [two] }),
      ],
    };
    expect(order(day)).toEqual([two, three, one]);
    expect(order({ events: [event({ staffIds: [two] })] })).toEqual([two, one, three]);
  });

  it("keeps those off the roster behind the roster's own bars, over the free", () => {
    const away = [
      trip(null, { id: "a", staffIds: [], names: ["外部講師"] }),
      trip(null, { id: "b", staffIds: ["gone"] }),
      leave(null, { staffIds: [three] }),
    ];
    expect(order({ away })).toEqual([three, "gone", "name:外部講師", one, two]);
  });

  it("counts a bar of the whole day, or without a time, as any other", () => {
    for (const time of [{ kind: "all_day" }, null]) {
      expect(order({ away: [leave(time, { staffIds: [three] })] })).toEqual([three, one, two]);
      expect(order({ events: [event({ time, staffIds: [three] })] })).toEqual([three, one, two]);
    }
  });

  it("follows each day's own entries", () => {
    const monday = { away: [leave(null, { staffIds: [three] })] };
    const tuesday = { events: [event({ staffIds: [two] })] };
    expect(order(monday)).toEqual([three, one, two]);
    expect(order(tuesday)).toEqual([two, one, three]);
    expect(order(monday)).toEqual([three, one, two]);
  });
});

describe("the aids to reading who is away", () => {
  it("count the people away in each hour, once each", () => {
    const { awayByHour } = model({
      events: [event({ time: clock("08:00", "17:00"), staffIds: ["teacher-3"] })],
      away: [
        leave(clock("09:00", "10:00")),
        trip(clock("09:30", "11:00")),
        trip(clock("10:00", "11:00"), { id: "t2", staffIds: ["teacher-1"] }),
      ],
    });
    expect(awayByHour.map(({ count }) => count)).toEqual([0, 1, 2, 0, 0, 0, 0, 0, 0]);
  });

  it("rule the day by its lessons, but not a day without any", () => {
    expect(model({}).periods[0]).toEqual({ label: "1限", start: 530, end: 580 });
    expect(model({ dayType: "long_vacation" }).periods).toEqual([]);
  });
});

describe("the address", () => {
  it("names the screen and the day", () => {
    expect(isGanttAddress("?dev=1&gantt=1")).toBe(true);
    expect(isGanttAddress("?board=today")).toBe(false);
    expect(ganttDateOf("?gantt=1&date=2026-11-17")).toBe("2026-11-17");
    expect(ganttDateOf("?gantt=1&date=2026-02-30")).toBeNull();
    expect(ganttDateOf("?gantt=1")).toBeNull();
    expect(ganttSearch("?dev=1&board=date&date=2026-11-01", "2026-11-02")).toBe(
      "?dev=1&date=2026-11-02&gantt=1",
    );
    expect(ganttSearch("?gantt=1&date=2026-11-01", "2026-11-02")).toBe("?gantt=1&date=2026-11-02");
    expect(ganttExitHref("/a/schedule/", "?gantt=1&date=2026-11-01")).toBe("/a/schedule/");
  });

  it("carries the table to go back to (Issue #404)", () => {
    const table = tableSearch("?dev=1", { viewId: "v 1", anchor: "2026-11-15" });
    const next = ganttSearch(ganttSearch(table, "2026-11-17"), "2026-11-18");
    expect(ganttDateOf(next)).toBe("2026-11-18");
    expect(ganttExitHref("/a/schedule/", next)).toBe(`/a/schedule/${table}`);
    expect(tablePlaceOf(table)).toEqual({ viewId: "v 1", anchor: "2026-11-15" });
    expect(withoutTablePlace("/a/schedule/", table)).toBe("/a/schedule/?dev=1");
    expect(tablePlaceOf("?anchor=2026-02-30")).toEqual({ viewId: null, anchor: null });
  });

  it("opens the table named, or the first one listed", () => {
    const views = [
      { id: "old", isArchived: true },
      { id: "first", isArchived: false },
      { id: "second", isArchived: false },
    ] as ViewDefinitionData[];
    expect(openingView(views, "second")?.id).toBe("second");
    expect(openingView(views, "old")?.id).toBe("first");
    expect(openingView(views, null)?.id).toBe("first");
    expect(openingView([], "first")).toBeNull();
  });
});
