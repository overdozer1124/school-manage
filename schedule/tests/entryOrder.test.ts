import { describe, expect, it } from "vitest";
import type { EntryRef } from "@school-manage/calendar-types";
import { mergeEntryOrder, replaceScopedEntryOrder } from "../src/db/entryOrder.js";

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

// The scoped replacement (Issue #224 re-review, 必須1): the
// undo's replacement rewrites only the slots of the entries
// its scope names — the ones its own view of the day held —
// so an undo in a family table cannot erase the position of
// a staff-only entry it never saw, the harm a whole
// replacement did.
describe("replaceScopedEntryOrder (Issue #224 re-review)", () => {
  it("restores the sender's subsequence and keeps the unseen entry's place", () => {
    // Saved [S1, F2, F1] after a family save merged the swap
    // in; the undo sends its earlier subsequence [F1, F2]
    // with the scope of what its view held.
    const saved = [ev("s1"), ev("f2"), ev("f1")];
    expect(replaceScopedEntryOrder(saved, [ev("f1"), ev("f2")], [ev("f1"), ev("f2")])).toEqual([
      ev("s1"),
      ev("f1"),
      ev("f2"),
    ]);
  });

  it("an empty sent sequence takes the scoped order away and keeps the rest", () => {
    // The day held no order in the family view; undoing the
    // first reorder clears only the entries that view held.
    const saved = [ev("s1"), ev("f1"), ev("f2")];
    expect(replaceScopedEntryOrder(saved, [], [ev("f1"), ev("f2")])).toEqual([ev("s1")]);
  });

  it("stands a deleted entry back into its captured place", () => {
    // The delete's captured order [X, Y, Z]; X's ref had
    // fallen out of the stored sequence in the meantime.
    const saved = [ev("y"), ev("z")];
    expect(
      replaceScopedEntryOrder(saved, [ev("x"), ev("y"), ev("z")], [ev("x"), ev("y"), ev("z")]),
    ).toEqual([ev("x"), ev("y"), ev("z")]);
  });

  it("keeps an entry a colleague appended after the capture, outside the scope", () => {
    // W was ordered onto the day after the delete; restoring
    // the captured [X, Y, Z] must not take W's place away.
    const saved = [ev("x"), ev("z"), ev("y"), ev("w")];
    expect(
      replaceScopedEntryOrder(saved, [ev("x"), ev("y"), ev("z")], [ev("x"), ev("y"), ev("z")]),
    ).toEqual([ev("x"), ev("y"), ev("z"), ev("w")]);
  });

  it("a scope covering the whole day is a plain replacement", () => {
    const saved = [ev("a"), ev("b")];
    expect(replaceScopedEntryOrder(saved, [ev("b")], [ev("a"), ev("b")])).toEqual([ev("b")]);
    expect(replaceScopedEntryOrder(saved, [], [ev("a"), ev("b")])).toEqual([]);
  });
});
