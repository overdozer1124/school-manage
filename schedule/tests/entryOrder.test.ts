import { describe, expect, it } from "vitest";
import type { EntryRef } from "@school-manage/calendar-types";
import { mergeEntryOrder } from "../src/db/entryOrder.js";

// The day entry order merge (Issue #178 review): a save sends
// only the entries the sender's audience can see, so the merge
// must keep the positions of entries never sent, while a sent
// entry — including one added after the day was ordered — can
// move anywhere among the sent entries' slots.
const ev = (id: string): EntryRef => ({ kind: "event", id });
const ab = (id: string): EntryRef => ({ kind: "absence", id });

describe("mergeEntryOrder (Issue #178)", () => {
  it("starts from nothing: the sent sequence is the order", () => {
    expect(mergeEntryOrder([], [ev("a"), ab("x")])).toEqual([ev("a"), ab("x")]);
  });

  it("a full save is a replacement", () => {
    expect(mergeEntryOrder([ev("a"), ev("b")], [ev("b"), ev("a")])).toEqual([ev("b"), ev("a")]);
  });

  it("an empty save changes nothing", () => {
    expect(mergeEntryOrder([ev("a"), ab("x")], [])).toEqual([ev("a"), ab("x")]);
  });

  it("entries never sent keep their exact positions", () => {
    // S is staff-only; a family save sends only A and B.
    const saved = [ev("s"), ev("a"), ab("x"), ev("b")];
    expect(mergeEntryOrder(saved, [ev("b"), ev("a")])).toEqual([
      ev("s"),
      ev("b"),
      ab("x"),
      ev("a"),
    ]);
  });

  it("an entry added after the day was ordered can move to the front", () => {
    // Saved [A, B]; C was added later and shows last. The panel
    // sends [C, A, B] and the merge must honor it.
    expect(mergeEntryOrder([ev("a"), ev("b")], [ev("c"), ev("a"), ev("b")])).toEqual([
      ev("c"),
      ev("a"),
      ev("b"),
    ]);
  });

  it("an added entry can also land between the saved ones", () => {
    expect(mergeEntryOrder([ev("a"), ev("b")], [ev("a"), ev("c"), ev("b")])).toEqual([
      ev("a"),
      ev("c"),
      ev("b"),
    ]);
  });

  it("an added entry cannot jump over an entry the sender never saw", () => {
    // Saved [S, A, B] with S staff-only; a family save that
    // puts the new C first still leaves S at the front.
    const saved = [ev("s"), ev("a"), ev("b")];
    expect(mergeEntryOrder(saved, [ev("c"), ev("b"), ev("a")])).toEqual([
      ev("s"),
      ev("c"),
      ev("b"),
      ev("a"),
    ]);
  });
});
