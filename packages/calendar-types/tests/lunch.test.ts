import { describe, expect, it } from "vitest";
import { lunchDisplayRows } from "../src/index.js";

const grades = [{ id: "1" }, { id: "2" }];
const base = {
  targetRef: null,
  targetId: null,
  valueOptionId: "yes",
  textColor: null,
  bold: false,
  badgeId: null,
};
const decorated = { ...base, textColor: "#0000ff", bold: true, badgeId: "blue" };
const first = {
  ...decorated,
  targetRef: { axis: "grade", id: "1" },
  textColor: "#ff0000",
  badgeId: "red",
};
const second = { ...base, targetRef: { axis: "grade", id: "2" } };

describe("lunchDisplayRows", () => {
  it("keeps the school-wide formatting when only grade formatting differs", () => {
    expect(lunchDisplayRows([first, second, decorated], grades)).toEqual([decorated]);
  });

  it("uses the shared override symbol with school-wide formatting when all grades override", () => {
    const overrides = [first, second].map((row) => ({ ...row, valueOptionId: "no" }));
    expect(lunchDisplayRows([decorated, ...overrides], grades)).toEqual([
      { ...decorated, valueOptionId: "no" },
    ]);
  });

  it("keeps an unformatted default when a grade adds formatting", () => {
    expect(lunchDisplayRows([base, first], grades)).toEqual([base]);
  });

  it("drops grade formatting when all grades agree without a default", () => {
    expect(lunchDisplayRows([first, second], grades)).toEqual([base]);
  });

  it("preserves each grade's formatting when symbols differ", () => {
    const other = { ...second, valueOptionId: "no" };
    expect(lunchDisplayRows([first, other], grades)).toEqual([first, other]);
  });
});
