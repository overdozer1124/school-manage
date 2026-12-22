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
