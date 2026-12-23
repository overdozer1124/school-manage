import { describe, expect, it } from "vitest";
import {
  DEFAULT_NAME_MARK_STYLE,
  NAME_MARK_STYLES,
  NAME_MARK_STYLE_LABELS,
  isFramedNameMark,
  nameMarkChars,
  nameMarkStyleSchema,
  normalizeName,
  parseNameMarkStyle,
  splitLeadingName,
  staffNameKeys,
} from "../src/index.js";

// Issue #317: the leading 【名前】 of a title, drawn in a frame.
const roster = staffNameKeys([
  { name: "山田 太郎" },
  { name: "佐藤" },
  { name: "中村\u3000花子" },
  { name: 42 },
  { name: "  " },
]);

describe("splitLeadingName (Issue #317)", () => {
  it("takes apart a leading mark that names someone on the roster", () => {
    expect(splitLeadingName("【佐藤】出張", roster)).toEqual({ name: "佐藤", rest: "出張" });
  });

  it("matches the roster as the input screens do: blanks do not count", () => {
    // Written without the space the roster has, and with a
    // full-width space the roster lacks.
    expect(splitLeadingName("【山田太郎】研修", roster)).toEqual({
      name: "山田太郎",
      rest: "研修",
    });
    expect(splitLeadingName("【中村 花子】年休", roster)).toEqual({
      name: "中村 花子",
      rest: "年休",
    });
  });

  it("leaves a mark that is not a roster name alone (the classification marks)", () => {
    expect(splitLeadingName("【中】職員会議", roster)).toBeNull();
    expect(splitLeadingName("【重要！】提出期限", roster)).toBeNull();
    expect(splitLeadingName("【山田】出張", roster)).toBeNull(); // a part of a name is not the name
  });

  it("only looks at the very head of the title", () => {
    expect(splitLeadingName("出張【佐藤】", roster)).toBeNull();
    expect(splitLeadingName(" 【佐藤】出張", roster)).toBeNull();
    expect(splitLeadingName("【中】【佐藤】出張", roster)).toBeNull();
  });

  it("takes only the first mark, leaving a second one in the rest", () => {
    expect(splitLeadingName("【佐藤】【中】出張", roster)).toEqual({
      name: "佐藤",
      rest: "【中】出張",
    });
  });

  it("handles a title that is the mark alone, and empty or unclosed marks", () => {
    expect(splitLeadingName("【佐藤】", roster)).toEqual({ name: "佐藤", rest: "" });
    expect(splitLeadingName("【】出張", roster)).toBeNull();
    expect(splitLeadingName("【 】出張", roster)).toBeNull();
    expect(splitLeadingName("【佐藤出張", roster)).toBeNull();
  });

  it("does nothing without a roster", () => {
    expect(splitLeadingName("【佐藤】出張", new Set())).toBeNull();
  });
});

// Issue #334: a roster name at the head of the title, written
// without 【】, is framed too.
describe("splitLeadingName — the bare name (Issue #334)", () => {
  const ono = staffNameKeys([{ name: "小野" }, { name: "佐藤" }]);
  const onoTaro = staffNameKeys([{ name: "小野 太郎" }]);

  it("takes a bare roster name followed by a half-width blank", () => {
    expect(splitLeadingName("小野 GIGA校内研修", ono)).toEqual({
      name: "小野",
      rest: " GIGA校内研修",
    });
  });

  it("takes a bare roster name followed by a full-width blank", () => {
    expect(splitLeadingName("小野\u3000出張", ono)).toEqual({ name: "小野", rest: "\u3000出張" });
  });

  it("takes a bare roster name that is the whole title", () => {
    expect(splitLeadingName("小野", ono)).toEqual({ name: "小野", rest: "" });
    expect(splitLeadingName("小野 太郎", onoTaro)).toEqual({ name: "小野 太郎", rest: "" });
  });

  it("takes the longest roster name that fits the head", () => {
    const both = staffNameKeys([{ name: "小野" }, { name: "小野太郎" }]);
    expect(splitLeadingName("小野太郎 会議", both)).toEqual({ name: "小野太郎", rest: " 会議" });
    expect(splitLeadingName("小野 会議", both)).toEqual({ name: "小野", rest: " 会議" });
  });

  it("takes the longest name among those that end at a blank or the end", () => {
    const both = staffNameKeys([{ name: "小野" }, { name: "小野太郎" }]);
    // 小野太郎 runs into 会, but 小野 ends at the blank.
    expect(splitLeadingName("小野 太郎会議", both)).toEqual({ name: "小野", rest: " 太郎会議" });
    // 小野 runs into 太, and 小野太郎 ends at the blank.
    expect(splitLeadingName("小野太郎 会議", both)).toEqual({ name: "小野太郎", rest: " 会議" });
    // Neither ends at a blank or the end.
    expect(splitLeadingName("小野太郎会議", both)).toBeNull();
  });

  it("does not take a name run straight into the next word", () => {
    expect(splitLeadingName("小野寺 会議", ono)).toBeNull();
    expect(splitLeadingName("小野太郎会議", onoTaro)).toBeNull();
    expect(splitLeadingName("小野会議", ono)).toBeNull();
  });

  it("does not take the family name alone (as matchStaffByName: whole names only)", () => {
    expect(splitLeadingName("小野 会議", onoTaro)).toBeNull();
    expect(splitLeadingName("小野", onoTaro)).toBeNull();
  });

  it("matches with blanks not counting, keeping the name as written", () => {
    expect(splitLeadingName("小野 太郎 会議", onoTaro)).toEqual({
      name: "小野 太郎",
      rest: " 会議",
    });
    expect(splitLeadingName("小野太郎 会議", onoTaro)).toEqual({
      name: "小野太郎",
      rest: " 会議",
    });
    expect(splitLeadingName("小野\u3000太郎\u3000会議", onoTaro)).toEqual({
      name: "小野\u3000太郎",
      rest: "\u3000会議",
    });
  });

  it("leaves a title that does not begin with a roster name alone", () => {
    expect(splitLeadingName("職員会議", ono)).toBeNull();
    expect(splitLeadingName("GIGA 小野", ono)).toBeNull();
    expect(splitLeadingName(" 小野 会議", ono)).toBeNull(); // a leading blank is not the head
    expect(splitLeadingName("", ono)).toBeNull();
    expect(splitLeadingName("小野 会議", new Set())).toBeNull();
  });

  it("still prefers the 【名前】 form, and falls back from a mark naming no one", () => {
    expect(splitLeadingName("【佐藤】出張", ono)).toEqual({ name: "佐藤", rest: "出張" });
    // 【中】 names no one and the title does not begin with a name.
    expect(splitLeadingName("【中】小野 会議", ono)).toBeNull();
  });
});

// Issue #344: roster names joined by 「・」 at the head are framed
// together, or not at all.
describe("splitLeadingName — several names (Issue #344)", () => {
  const staff = staffNameKeys([{ name: "荒木" }, { name: "稲垣" }, { name: "小野 太郎" }]);

  it("takes a row of roster names whole", () => {
    expect(splitLeadingName("荒木・稲垣 会議", staff)).toEqual({
      name: "荒木・稲垣",
      rest: " 会議",
    });
    expect(splitLeadingName("荒木・稲垣・小野太郎\u3000出張", staff)).toEqual({
      name: "荒木・稲垣・小野太郎",
      rest: "\u3000出張",
    });
  });

  it("takes a row that is the whole title", () => {
    expect(splitLeadingName("荒木・稲垣", staff)).toEqual({ name: "荒木・稲垣", rest: "" });
  });

  it("frames nothing when any name in the row is not on the roster", () => {
    expect(splitLeadingName("荒木・来客 会議", staff)).toBeNull();
    expect(splitLeadingName("来客・荒木 会議", staff)).toBeNull();
    expect(splitLeadingName("荒木・来客・稲垣 会議", staff)).toBeNull();
    expect(splitLeadingName("荒木・稲垣・来客 会議", staff)).toBeNull();
    // The family name alone is not the roster's 小野 太郎.
    expect(splitLeadingName("荒木・小野 会議", staff)).toBeNull();
  });

  it("frames nothing when the row does not end at a blank or the end", () => {
    expect(splitLeadingName("荒木・稲垣会議", staff)).toBeNull();
    expect(splitLeadingName("荒木・稲垣、会議", staff)).toBeNull();
  });

  it("matches with blanks not counting, inside a name and around the joiner", () => {
    expect(splitLeadingName("小野 太郎・荒木 会議", staff)).toEqual({
      name: "小野 太郎・荒木",
      rest: " 会議",
    });
    expect(splitLeadingName("荒木 ・ 稲垣 会議", staff)).toEqual({
      name: "荒木 ・ 稲垣",
      rest: " 会議",
    });
    expect(splitLeadingName("荒木・\u3000稲垣 会議", staff)).toEqual({
      name: "荒木・\u3000稲垣",
      rest: " 会議",
    });
  });

  it("does not fall back to the first name when a blank stands before the joiner", () => {
    expect(splitLeadingName("荒木 ・ 来客 会議", staff)).toBeNull();
    expect(splitLeadingName("荒木 ・稲垣会議", staff)).toBeNull();
    // 小野 ends at a blank, but 小野 太郎 is the row's first name.
    const both = staffNameKeys([{ name: "小野" }, { name: "小野太郎" }]);
    expect(splitLeadingName("小野 太郎・来客 会議", both)).toBeNull();
  });

  it("does not take a row with an empty place in it", () => {
    expect(splitLeadingName("・荒木 会議", staff)).toBeNull();
    expect(splitLeadingName("荒木・ 会議", staff)).toBeNull();
    expect(splitLeadingName("荒木・稲垣・", staff)).toBeNull();
    expect(splitLeadingName("荒木・・稲垣 会議", staff)).toBeNull();
  });

  it("still takes a roster name that has the joiner in it", () => {
    const john = staffNameKeys([{ name: "ジョン・スミス" }, { name: "ジョン" }, { name: "荒木" }]);
    expect(splitLeadingName("ジョン・スミス 会議", john)).toEqual({
      name: "ジョン・スミス",
      rest: " 会議",
    });
    expect(splitLeadingName("荒木・ジョン・スミス 会議", john)).toEqual({
      name: "荒木・ジョン・スミス",
      rest: " 会議",
    });
  });

  it("leaves a joiner after the name's own blank and other words alone", () => {
    expect(splitLeadingName("荒木 会議・研修", staff)).toEqual({
      name: "荒木",
      rest: " 会議・研修",
    });
  });

  it("leaves the 【】 form as it was: the mark holds one name", () => {
    expect(splitLeadingName("【荒木・稲垣】会議", staff)).toBeNull();
    expect(splitLeadingName("【荒木】・稲垣 会議", staff)).toEqual({
      name: "荒木",
      rest: "・稲垣 会議",
    });
  });
});

describe("staffNameKeys / normalizeName", () => {
  it("keeps only usable names, blank-stripped", () => {
    expect([...roster].sort()).toEqual(["中村花子", "佐藤", "山田太郎"].sort());
    expect(normalizeName(" 山田\u3000太郎 ")).toBe("山田太郎");
  });
});

describe("the frame setting (Issue #317)", () => {
  it("offers six choices, the rounded box by default", () => {
    expect(NAME_MARK_STYLES).toEqual(["corner", "paren", "bracket", "box", "rounded", "ellipse"]);
    expect(DEFAULT_NAME_MARK_STYLE).toBe("rounded");
    expect(NAME_MARK_STYLES.map((s) => NAME_MARK_STYLE_LABELS[s])).toEqual([
      "【】",
      "（）",
      "［］",
      "四角",
      "角丸の四角",
      "だ円",
    ]);
  });

  it("validates stored values and falls back to the default", () => {
    expect(nameMarkStyleSchema.safeParse("corner").success).toBe(true);
    expect(nameMarkStyleSchema.safeParse("ellipse").success).toBe(true);
    expect(nameMarkStyleSchema.safeParse("none").success).toBe(false);
    expect(nameMarkStyleSchema.safeParse("dot").success).toBe(false);
    expect(nameMarkStyleSchema.safeParse("circle").success).toBe(false);
    expect(parseNameMarkStyle("box")).toBe("box");
    expect(parseNameMarkStyle("corner")).toBe("corner");
    expect(parseNameMarkStyle(undefined)).toBe("rounded");
    expect(parseNameMarkStyle("none")).toBe("rounded");
    expect(parseNameMarkStyle("dot")).toBe("rounded");
    expect(parseNameMarkStyle("circle")).toBe("rounded");
    expect(parseNameMarkStyle(null)).toBe("rounded");
  });

  it("tells framed styles from character styles", () => {
    expect(NAME_MARK_STYLES.filter(isFramedNameMark)).toEqual(["box", "rounded", "ellipse"]);
  });

  it("writes the characters each character style stands for", () => {
    expect(nameMarkChars("corner")).toEqual({ open: "【", close: "】" });
    expect(nameMarkChars("paren")).toEqual({ open: "（", close: "）" });
    expect(nameMarkChars("bracket")).toEqual({ open: "［", close: "］" });
    expect(nameMarkChars("rounded")).toEqual({ open: "", close: "" });
  });
});
