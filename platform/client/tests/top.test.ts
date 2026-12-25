import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The top page (Issue #366, #368) is a plain page, not a screen of
// the app: these tests read the source file itself, and run its
// script on it.
describe("the top page", () => {
  beforeEach(async () => {
    const html = readFileSync(path.join(import.meta.dirname, "../top.html"), "utf8");
    const page = new DOMParser().parseFromString(html, "text/html");
    document.body.innerHTML = page.body.innerHTML;
    vi.resetModules();
    await import("../src/top");
  });

  const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";
  const press = (name: string) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
    if (!button) throw new Error(`no button ${name}`);
    button.click();
    return button;
  };
  const slot = (name: string) => document.querySelector(`[data-slot="${name}"]`);

  it("introduces the schedule and the timetable", () => {
    expect(text("h1")).toMatch(/行事予定表と\s*時間割/);
    expect(text("#yotei h2")).toContain("行事予定表");
    expect(text("#jikanwari h2")).toContain("時間割");
  });

  it("leads to the login screens, the privacy policy and nowhere else", () => {
    // In particular not to a bare /login, which is the timetable's,
    // nor to one school's timetable (ODN's decision of 2026-12-25).
    const links = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    const inPage = links.filter((href) => href.startsWith("#"));
    expect(new Set(links.filter((href) => !href.startsWith("#")))).toEqual(
      new Set(["/platform/login", "/platform/privacy-policy"]),
    );
    expect(new Set(inPage)).toEqual(new Set(["#yotei", "#jikanwari", "#hajimeru"]));
    for (const href of inPage) expect(document.querySelector(href)).not.toBeNull();
  });

  it("names the operator and says the samples are made up", () => {
    expect(text("footer")).toContain("運営者：ODN");
    expect(text("#yotei")).toContain("学校名、名前、予定は架空のものです。");
    expect(text("#jikanwari")).toContain("先生の名前は架空のものです。");
  });

  it("colours the columns of the pressed explanation, one at a time", () => {
    const lit = () =>
      [...document.querySelectorAll<HTMLElement>("#month-sample th.lit")].map(
        (th) => th.dataset.column,
      );
    expect(lit()).toEqual([]);
    const leave = press("休暇・〆切");
    expect(lit()).toEqual(["休暇", "〆切"]);
    expect(leave.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll("#month-sample td.lit")).toHaveLength(14);
    expect(text("#column-text")).toContain("締め切り");
    press("日番");
    expect(lit()).toEqual(["日番"]);
    expect(leave.getAttribute("aria-pressed")).toBe("false");
    press("日番");
    expect(lit()).toEqual([]);
    expect(text("#column-text")).toContain("見たい項目を押すと");
  });

  it("moves the overlapping lesson and back, counting as the timetable does", () => {
    expect(text(".clashes")).toBe("衝突 1");
    // Every period is a lesson; an exchange lesson is one lesson.
    expect(text(".lessons")).toBe("授業 259");
    expect(document.querySelectorAll(".clash")).toHaveLength(2);
    press("1年の体育を火曜6限へ移す");
    expect(text(".clashes")).toBe("衝突 0");
    expect(document.querySelectorAll(".clash")).toHaveLength(0);
    expect(slot("1/火2")?.textContent).toBe("");
    expect(slot("1/火6")?.textContent).toBe("体育西田");
    press("元に戻す");
    expect(text(".clashes")).toBe("衝突 1");
    expect(slot("1/火2")?.textContent).toBe("体育西田");
    expect(slot("1/火6")?.textContent).toBe("");
  });
});
