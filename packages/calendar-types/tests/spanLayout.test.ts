import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPAN_STYLE,
  SPAN_STYLE_LABELS,
  spanFrameBounds,
  spanFrameCopies,
  absenceSpanPeriod,
  assignSpanLanes,
  eventSpanPeriod,
  lineSpanKey,
  lineSpanPeriod,
  spanFrameText,
  spanLabel,
  spanLaneCount,
  spanLinesFirst,
  spanPeriodText,
  spanPiecesForDates,
  spanStyleSchema,
  type SpanItem,
} from "../src/spanLayout.js";

const dates = (from: number, to: number, month = "05"): string[] =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => `2026-${month}-${String(from + i).padStart(2, "0")}`,
  );

/** The span items of each date, from [key, from, to] triples. */
function itemsOver(days: string[], spans: [string, string, string][]): SpanItem[][] {
  return days.map((date) =>
    spans
      .filter(([, from, to]) => date >= from && date <= to)
      .map(([key, from, to]) => ({ key, period: { from, to } })),
  );
}

describe("span periods (Issue #267)", () => {
  it("reads an event's period only when it covers more than one day", () => {
    expect(
      eventSpanPeriod({ datePrecision: "range", startsOn: "2026-05-13", endsOn: "2026-05-15" }),
    ).toEqual({
      from: "2026-05-13",
      to: "2026-05-15",
    });
    expect(
      eventSpanPeriod({ datePrecision: "day", startsOn: "2026-05-13", endsOn: "2026-05-13" }),
    ).toBeNull();
    expect(
      eventSpanPeriod({ datePrecision: "day", startsOn: "2026-05-13", endsOn: null }),
    ).toBeNull();
    expect(
      eventSpanPeriod({ datePrecision: "month", startsOn: "2026-05-01", endsOn: "2026-05-31" }),
    ).toBeNull();
  });

  it("reads an absence's period from its from / to dates", () => {
    expect(absenceSpanPeriod({ fromDate: "2026-05-13", toDate: "2026-05-14" })).toEqual({
      from: "2026-05-13",
      to: "2026-05-14",
    });
    expect(absenceSpanPeriod({ fromDate: "2026-05-13", toDate: "2026-05-13" })).toBeNull();
  });

  it("spans a gathered absence line only when its members share one period (#226)", () => {
    const a = { id: "a", fromDate: "2026-05-13", toDate: "2026-05-15" };
    const b = { id: "b", fromDate: "2026-05-13", toDate: "2026-05-15" };
    const c = { id: "c", fromDate: "2026-05-13", toDate: "2026-05-14" };
    expect(lineSpanPeriod("absence", [a, b])).toEqual({ from: "2026-05-13", to: "2026-05-15" });
    expect(lineSpanPeriod("absence", [a, c])).toBeNull();
    expect(lineSpanKey("absence", [b, a])).toBe("absence:a,b");
  });

  it("writes the period in days, naming the months when it crosses one", () => {
    expect(spanPeriodText({ from: "2026-05-13", to: "2026-05-15" })).toBe("13日〜15日");
    expect(spanPeriodText({ from: "2026-04-30", to: "2026-05-02" })).toBe("4月30日〜5月2日");
  });

  it("parses the setting and defaults to 案C", () => {
    expect(spanStyleSchema.parse("arrow")).toBe("arrow");
    expect(() => spanStyleSchema.parse("bar")).toThrow();
    expect(SPAN_STYLE_LABELS).toEqual({ arrow: "矢印", frame: "縦書きの枠", line: "左端の縦線" });
    expect(DEFAULT_SPAN_STYLE).toBe("line");
  });
});

describe("assignSpanLanes (Issue #267, 論点4)", () => {
  it("gives overlapping spans their own lanes and keeps each lane over its whole period", () => {
    const days = dates(10, 20);
    const lanes = assignSpanLanes(
      itemsOver(days, [
        ["trip", "2026-05-13", "2026-05-15"],
        ["camp", "2026-05-14", "2026-05-17"],
        ["test", "2026-05-16", "2026-05-18"],
      ]),
    );
    expect(lanes.get("trip")).toBe(0);
    expect(lanes.get("camp")).toBe(1);
    // trip has ended by the 16th, so its lane is free again.
    expect(lanes.get("test")).toBe(0);
  });

  it("puts the longer span in the lower lane when two start together, whatever the listed order", () => {
    const days = dates(1, 10);
    const a = itemsOver(days, [
      ["short", "2026-05-02", "2026-05-03"],
      ["long", "2026-05-02", "2026-05-08"],
    ]);
    const b = a.map((items) => [...items].reverse());
    expect(assignSpanLanes(a).get("long")).toBe(0);
    expect(assignSpanLanes(b).get("long")).toBe(0);
    expect(assignSpanLanes(b).get("short")).toBe(1);
  });
});

describe("spanPiecesForDates (Issue #267)", () => {
  it("marks the start, the end and the days between", () => {
    const days = dates(12, 16);
    const pieces = spanPiecesForDates(
      days,
      itemsOver(days, [["trip", "2026-05-13", "2026-05-15"]]),
    );
    expect(pieces[0]).toEqual([]);
    expect(pieces[1]?.[0]).toMatchObject({
      isStart: true,
      isEnd: false,
      shownIndex: 0,
      shownCount: 3,
    });
    expect(pieces[2]?.[0]).toMatchObject({ isStart: false, isEnd: false, shownIndex: 1 });
    expect(pieces[3]?.[0]).toMatchObject({ isStart: false, isEnd: true, shownIndex: 2 });
    expect(pieces[1]?.[0]).toMatchObject({ startsBefore: false, endsAfter: false });
  });

  it("says when a period runs on past the table's edges (4月30日〜5月2日 in May)", () => {
    const days = dates(1, 31);
    const pieces = spanPiecesForDates(days, itemsOver(days, [["gw", "2026-04-30", "2026-05-02"]]));
    expect(pieces[0]?.[0]).toMatchObject({ isStart: false, startsBefore: true, shownCount: 2 });
    const april = dates(1, 30, "04");
    const aprilPieces = spanPiecesForDates(
      april,
      itemsOver(april, [["gw", "2026-04-30", "2026-05-02"]]),
    );
    expect(aprilPieces[29]?.[0]).toMatchObject({ isStart: true, endsAfter: true, shownCount: 1 });
  });

  it("keeps a lane up to the highest one a day uses", () => {
    const days = dates(1, 5);
    const pieces = spanPiecesForDates(
      days,
      itemsOver(days, [
        ["a", "2026-05-01", "2026-05-02"],
        ["b", "2026-05-02", "2026-05-04"],
      ]),
    );
    // On the 3rd only b (lane 1) runs; lane 0 stays kept.
    expect(pieces[2]?.map((p) => p.key)).toEqual(["b"]);
    expect(spanLaneCount(pieces[2] ?? [])).toBe(2);
    expect(spanLaneCount(pieces[4] ?? [])).toBe(0);
  });
});

describe("spanLinesFirst (Issue #267, 論点4)", () => {
  it("puts the spanning lines first in lane order and keeps the rest in their order", () => {
    const lanes = new Map([
      ["s2", 1],
      ["s1", 0],
    ]);
    const { spans, rest } = spanLinesFirst(["t9", "s2", "t10", "s1"], (k) => lanes.get(k));
    expect(spans).toEqual(["s1", "s2"]);
    expect(rest).toEqual(["t9", "t10"]);
  });
});

describe("span labels (Issue #267)", () => {
  const days = dates(12, 16);
  const [, start, middle, end] = spanPiecesForDates(
    days,
    itemsOver(days, [["trip", "2026-05-13", "2026-05-15"]]),
  ).map((p) => p[0]);

  it("案C: the period on the first day, the name small on the later days", () => {
    expect(spanLabel("line", start!, "修学旅行")).toEqual({
      text: "修学旅行 13日〜15日",
      quiet: false,
    });
    expect(spanLabel("line", middle!, "修学旅行")).toEqual({ text: "修学旅行", quiet: true });
    expect(spanLabel("line", end!, "修学旅行")).toEqual({ text: "修学旅行", quiet: true });
  });

  it("案A: the name on the first day only", () => {
    expect(spanLabel("arrow", start!, "修学旅行")).toEqual({ text: "修学旅行", quiet: false });
    expect(spanLabel("arrow", middle!, "修学旅行")).toBeNull();
    expect(spanLabel("frame", start!, "修学旅行")).toBeNull();
  });

  it("names the edges of a period the table cuts", () => {
    const april = dates(29, 30, "04");
    const [, last] = spanPiecesForDates(
      april,
      itemsOver(april, [["gw", "2026-04-30", "2026-05-02"]]),
    ).map((p) => p[0]);
    expect(spanLabel("line", last!, "連休")?.text).toBe("連休 4月30日〜5月2日（5月2日まで続く）");
    const may = dates(1, 3);
    const [first] = spanPiecesForDates(
      may,
      itemsOver(may, [["gw", "2026-04-30", "2026-05-02"]]),
    ).map((p) => p[0]);
    expect(spanLabel("arrow", first!, "連休")?.text).toBe("連休（4月30日から）");
    expect(spanFrameText(first!, "連休")).toBe("▲連休");
    expect(spanFrameText(first!, "連休", "across")).toBe("◀連休");
  });

  it("anchors one upright name across the entire period", () => {
    expect(spanFrameText(start!, "修学旅行")).toBe("修学旅行");
    expect(spanFrameBounds(start!, 2, 0).bottom).toContain("--span-2-2 bottom");
    expect(spanFrameCopies(start!).length).toBeGreaterThan(1);
  });
});
