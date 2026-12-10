import { describe, expect, it } from "vitest";
import { applyEntryOrder, type EntryRef } from "../src/entryOrder.js";

interface Row {
  kind: "event" | "absence";
  id: string;
}
const refOf = (r: Row): EntryRef => ({ kind: r.kind, id: r.id });
const rows = (...ids: [Row["kind"], string][]): Row[] => ids.map(([kind, id]) => ({ kind, id }));
const keys = (list: Row[]) => list.map((r) => `${r.kind}:${r.id}`);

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
