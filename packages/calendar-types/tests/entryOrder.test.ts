import { describe, expect, it } from "vitest";
import { applyEntryOrder, clockStartMinutes, type EntryRef } from "../src/entryOrder.js";

interface Row {
  kind: "event" | "absence";
  id: string;
  time?: unknown;
}
const refOf = (r: Row): EntryRef => ({ kind: r.kind, id: r.id });
const rows = (...ids: [Row["kind"], string][]): Row[] => ids.map(([kind, id]) => ({ kind, id }));
const keys = (list: Row[]) => list.map((r) => `${r.kind}:${r.id}`);
const clock = (startsAt: string, endsAt: string | null = null): unknown => ({
  kind: "clock",
  startsAt,
  endsAt,
});
const startOf = (r: Row): number | null => clockStartMinutes(r.time);

describe("applyEntryOrder (Issue #178)", () => {
  it("returns the list as given when nothing was saved", () => {
    const list = rows(["event", "e1"], ["absence", "a1"]);
    expect(keys(applyEntryOrder(list, refOf, []))).toEqual(["event:e1", "absence:a1"]);
  });

  it("puts the saved entries first, in the saved sequence, across kinds", () => {
    const list = rows(["event", "e1"], ["event", "e2"], ["absence", "a1"]);
    const saved: EntryRef[] = [
      { kind: "absence", id: "a1" },
      { kind: "event", id: "e2" },
      { kind: "event", id: "e1" },
    ];
    expect(keys(applyEntryOrder(list, refOf, saved))).toEqual([
      "absence:a1",
      "event:e2",
      "event:e1",
    ]);
  });

  it("keeps entries the saved order does not name after the named ones, in their current order", () => {
    const list = rows(["event", "e1"], ["event", "new"], ["absence", "a1"]);
    const saved: EntryRef[] = [{ kind: "event", id: "e1" }];
    expect(keys(applyEntryOrder(list, refOf, saved))).toEqual([
      "event:e1",
      "event:new",
      "absence:a1",
    ]);
  });

  it("drops saved refs whose entry is gone, and tells kinds apart by id", () => {
    const list = rows(["event", "x"], ["absence", "x"]);
    const saved: EntryRef[] = [
      { kind: "absence", id: "gone" },
      { kind: "absence", id: "x" },
      { kind: "event", id: "x" },
    ];
    expect(keys(applyEntryOrder(list, refOf, saved))).toEqual(["absence:x", "event:x"]);
  });
});

describe("clockStartMinutes (Issue #228)", () => {
  it("reads the start of a clock time, with or without an end", () => {
    expect(clockStartMinutes(clock("09:00", "10:30"))).toBe(540);
    expect(clockStartMinutes(clock("08:05"))).toBe(485);
    expect(clockStartMinutes(clock("00:00"))).toBe(0);
  });

  it("treats every other shape as untimed", () => {
    expect(clockStartMinutes({ kind: "all_day" })).toBeNull();
    expect(clockStartMinutes({ kind: "half_day", half: "am" })).toBeNull();
    expect(clockStartMinutes({ kind: "periods", from: 2, to: 4 })).toBeNull();
    expect(
      clockStartMinutes({
        kind: "leave_slots",
        slotIds: ["s1"],
        hoursBefore: null,
        hoursAfter: null,
        startsBefore: "09:00",
        startsAfter: null,
      }),
    ).toBeNull();
    expect(clockStartMinutes(null)).toBeNull();
    expect(clockStartMinutes(undefined)).toBeNull();
    expect(clockStartMinutes("09:00")).toBeNull();
    expect(clockStartMinutes({ kind: "clock", startsAt: "9時" })).toBeNull();
    expect(clockStartMinutes({ kind: "clock" })).toBeNull();
  });
});

describe("applyEntryOrder with clock starts (Issue #228)", () => {
  it("sorts timed entries by start time, ahead of untimed ones", () => {
    const list: Row[] = [
      { kind: "event", id: "late", time: clock("15:30", "16:30") },
      { kind: "event", id: "plain" },
      { kind: "event", id: "early", time: clock("08:30", "08:50") },
    ];
    expect(keys(applyEntryOrder(list, refOf, [], startOf))).toEqual([
      "event:early",
      "event:late",
      "event:plain",
    ]);
  });

  it("lets the start time outrank the saved order", () => {
    const list: Row[] = [
      { kind: "event", id: "nine", time: clock("09:00") },
      { kind: "event", id: "ten", time: clock("10:00") },
    ];
    const saved: EntryRef[] = [
      { kind: "event", id: "ten" },
      { kind: "event", id: "nine" },
    ];
    expect(keys(applyEntryOrder(list, refOf, saved, startOf))).toEqual(["event:nine", "event:ten"]);
  });

  it("keeps the saved order inside one start time, and the given order without one", () => {
    const list: Row[] = [
      { kind: "event", id: "b", time: clock("09:00") },
      { kind: "event", id: "a", time: clock("09:00") },
      { kind: "event", id: "c", time: clock("09:00") },
    ];
    const saved: EntryRef[] = [
      { kind: "event", id: "c" },
      { kind: "event", id: "b" },
    ];
    // Saved names come first in their sequence (c, b); the
    // unnamed one keeps its place after them (a).
    expect(keys(applyEntryOrder(list, refOf, saved, startOf))).toEqual([
      "event:c",
      "event:b",
      "event:a",
    ]);
    expect(keys(applyEntryOrder(list, refOf, [], startOf))).toEqual([
      "event:b",
      "event:a",
      "event:c",
    ]);
  });

  it("mixes events and absences by start time alone", () => {
    const list: Row[] = [
      { kind: "absence", id: "trip", time: clock("13:00", "15:00") },
      { kind: "event", id: "meet", time: clock("09:00") },
      { kind: "absence", id: "leave", time: clock("10:00") },
    ];
    expect(keys(applyEntryOrder(list, refOf, [], startOf))).toEqual([
      "event:meet",
      "absence:leave",
      "absence:trip",
    ]);
  });

  it("keeps the saved order among untimed entries, below the timed ones", () => {
    const list: Row[] = [
      { kind: "event", id: "u2" },
      { kind: "event", id: "timed", time: clock("09:00") },
      { kind: "event", id: "u1" },
    ];
    const saved: EntryRef[] = [
      { kind: "event", id: "u1" },
      { kind: "event", id: "u2" },
    ];
    expect(keys(applyEntryOrder(list, refOf, saved, startOf))).toEqual([
      "event:timed",
      "event:u1",
      "event:u2",
    ]);
  });

  it("an entry whose clock time was removed stands as untimed, its saved place alive again", () => {
    const list: Row[] = [
      { kind: "event", id: "was-timed" },
      { kind: "event", id: "other" },
      { kind: "event", id: "timed", time: clock("09:00") },
    ];
    const saved: EntryRef[] = [
      { kind: "event", id: "other" },
      { kind: "event", id: "was-timed" },
    ];
    expect(keys(applyEntryOrder(list, refOf, saved, startOf))).toEqual([
      "event:timed",
      "event:other",
      "event:was-timed",
    ]);
  });

  it("half days, periods, leave slots and all-day entries stand below the timed ones", () => {
    const list: Row[] = [
      { kind: "event", id: "allday", time: { kind: "all_day" } },
      { kind: "event", id: "periods", time: { kind: "periods", from: 1, to: 2 } },
      { kind: "event", id: "timed", time: clock("13:00") },
      { kind: "absence", id: "half", time: { kind: "half_day", half: "am" } },
      {
        kind: "absence",
        id: "slots",
        time: {
          kind: "leave_slots",
          slotIds: ["s1"],
          hoursBefore: null,
          hoursAfter: null,
          startsBefore: null,
          startsAfter: null,
        },
      },
    ];
    expect(keys(applyEntryOrder(list, refOf, [], startOf))).toEqual([
      "event:timed",
      "event:allday",
      "event:periods",
      "absence:half",
      "absence:slots",
    ]);
  });

  it("without startOf the rule stays the saved order alone", () => {
    const list: Row[] = [
      { kind: "event", id: "late", time: clock("15:30") },
      { kind: "event", id: "early", time: clock("08:30") },
    ];
    expect(keys(applyEntryOrder(list, refOf, []))).toEqual(["event:late", "event:early"]);
  });
});
