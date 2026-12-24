import { describe, expect, it } from "vitest";
import { MAX_LINK_URL_LENGTH, linkLabelOf, linkUrlOf } from "../src/index.js";

describe("linkUrlOf (Issue #360)", () => {
  it("takes http and https URLs, trimmed and otherwise as typed", () => {
    expect(linkUrlOf("https://example.jp/a?b=c#d")).toBe("https://example.jp/a?b=c#d");
    expect(linkUrlOf("  HTTP://example.jp  ")).toBe("HTTP://example.jp");
    expect(linkUrlOf("https://例え.jp/資料")).toBe("https://例え.jp/資料");
    expect(linkUrlOf("http://localhost:3000/")).toBe("http://localhost:3000/");
  });

  it.each([
    "",
    "   ",
    "example.jp",
    "//example.jp/a",
    "/a/b",
    "https:example.jp",
    "https://",
    "https:///a",
    "javascript:alert(1)",
    " javascript:alert(1)//https://example.jp",
    "java\nscript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "ftp://example.jp",
    "mailto:a@example.jp",
    "https://example.jp/a b",
    "https://exa\nmple.jp/",
    "https://example.jp/\u0000",
    "https://[bad/",
  ])("refuses %j", (raw) => {
    expect(linkUrlOf(raw)).toBeNull();
  });

  it("refuses what is not text, and a URL past the length limit", () => {
    expect(linkUrlOf(undefined)).toBeNull();
    expect(linkUrlOf(1)).toBeNull();
    const head = "https://example.jp/";
    expect(linkUrlOf(head + "a".repeat(MAX_LINK_URL_LENGTH - head.length))).not.toBeNull();
    expect(linkUrlOf(head + "a".repeat(MAX_LINK_URL_LENGTH - head.length + 1))).toBeNull();
  });
});

describe("linkLabelOf (Issue #360)", () => {
  it.each([
    ["https://drive.google.com/file/d/1AbC/view?usp=sharing", "Googleドライブのファイル"],
    ["https://drive.google.com/uc?id=1AbC&export=download", "Googleドライブのファイル"],
    ["https://docs.google.com/file/d/1AbC/edit", "Googleドライブのファイル"],
    ["https://drive.google.com/drive/folders/1AbC?usp=sharing", "Googleドライブのフォルダ"],
    ["https://drive.google.com/drive/u/0/folders/1AbC", "Googleドライブのフォルダ"],
    ["https://drive.google.com/open?id=1AbC", "Googleドライブ"],
    ["https://drive.google.com/drive/my-drive", "Googleドライブ"],
    ["https://docs.google.com/document/d/1AbC/edit#heading=h.1", "Googleドキュメント"],
    ["https://docs.google.com/a/example.jp/document/d/1AbC/edit", "Googleドキュメント"],
    ["https://docs.google.com/spreadsheets/d/1AbC/edit?gid=0#gid=0", "Googleスプレッドシート"],
    ["https://docs.google.com/spreadsheets/u/1/d/1AbC/edit", "Googleスプレッドシート"],
    ["https://docs.google.com/presentation/d/1AbC/edit", "Googleスライド"],
    ["https://docs.google.com/forms/d/e/1AbC/viewform", "Googleフォーム"],
    ["https://forms.gle/AbC", "Googleフォーム"],
    ["https://docs.google.com/drawings/d/1AbC/edit", "Google図形描画"],
    ["HTTPS://Docs.Google.com/document/d/1AbC/edit", "Googleドキュメント"],
  ])("names %s when no name was given", (url, label) => {
    expect(linkUrlOf(url)).toBe(url);
    expect(linkLabelOf("", url)).toBe(label);
    expect(linkLabelOf("実施要項", url)).toBe("実施要項");
  });

  it.each([
    "https://example.jp/document/d/1",
    "https://docs.google.com.example.jp/document/d/1",
    "https://docs.google.com@example.jp/document/d/1",
    "https://example.jp/?to=https://docs.google.com/document/d/1",
    "https://docs.google.com/",
    "https://www.google.com/search?q=a",
  ])("shows any other URL as it is: %s", (url) => {
    expect(linkLabelOf("", url)).toBe(url);
  });
});
