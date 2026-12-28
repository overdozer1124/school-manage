import { describe, expect, it } from "vitest";
import { gatherLeaveLines, type LeaveLineWords } from "../src/leaveLines.js";

// The leaves of one time and classification make one line in the
// staff month table and its issued document (Issue #387).

type Line = [name: string, time: string, label: string] | [title: string];
const wordsOf = (line: Line): LeaveLineWords | null =>
  line.length === 3 ? { time: line[1], label: line[2] } : null;
const gather = (lines: Line[], cellLines?: number) =>
  gatherLeaveLines(lines, wordsOf, cellLines).map((group) => group.map((line) => line[0]).join());

describe("gatherLeaveLines (Issue #387)", () => {
  it("gathers by the time and the classification, each group at its first member", () => {
    expect(
      gather([
        ["小山", "12:55〜16:40 ", "年休⑤"],
        ["田畑", "", "特休1日"],
        ["江守", "12:55〜16:40", "年休⑤"],
        ["出藤", "", "年休1日"],
        ["寺井", "", "年休1日"],
        ["吉村", "13:25〜16:40 ", "年休⑤"],
      ]),
    ).toEqual(["小山,江守", "田畑", "出藤,寺井", "吉村"]);
  });

  it("leaves a day of one or two leaves as it is (要件5)", () => {
    const two: Line[] = [
      ["出藤", "", "年休1日"],
      ["寺井", "", "年休1日"],
    ];
    expect(gather(two)).toEqual(["出藤", "寺井"]);
    // A third leave drawn elsewhere in the cell counts.
    expect(gather(two, 3)).toEqual(["出藤,寺井"]);
  });

  it("never gathers a line that is no leave record", () => {
    expect(gather([["応援"], ["応援"], ["出藤", "", ""], ["寺井", "", ""]])).toEqual([
      "応援",
      "応援",
      "出藤,寺井",
    ]);
  });
});
