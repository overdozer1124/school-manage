import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderChoosePage } from "../../src/auth/choosePage";

// The choice after signing in (Issue #370): the real page, filled in
// the way the server does.
const template = readFileSync(path.join(import.meta.dirname, "../choose.html"), "utf8");
const open = (school: { name: string; slug: string }) =>
  new DOMParser().parseFromString(renderChoosePage(template, school), "text/html");

describe("the choice between the schedule and the timetable", () => {
  it("leads to the school's own two pages", () => {
    const page = open({ name: "A学校", slug: "school-a" });
    const choices = [...page.querySelectorAll("a.choice")].map((a) => [
      a.querySelector("b")?.textContent,
      a.getAttribute("href"),
    ]);
    expect(choices).toEqual([
      ["行事予定表", "/school-a/schedule/"],
      // Not /system/timetable/: that is the timetable operator's.
      ["時間割表", "/school-a/timetable/"],
    ]);
    expect(page.querySelector(".choose-school")?.textContent).toBe("A学校");
    expect(page.body.innerHTML).not.toContain("__SCHOOL");
  });

  it("also leads to the account screen and the privacy policy", () => {
    const page = open({ name: "A学校", slug: "school-a" });
    const others = [...page.querySelectorAll("a:not(.choice)")].map((a) => a.getAttribute("href"));
    expect(others).toEqual(["/platform/login", "/platform/privacy-policy"]);
  });

  it("shows a school name as text, whatever it holds", () => {
    const name = `<b>"A"&'B'</b> $& __SCHOOL_SLUG__`;
    const page = open({ name, slug: "school-a" });
    expect(page.querySelector(".choose-school")?.textContent).toBe(name);
    expect(page.querySelector(".choose-school")?.children).toHaveLength(0);
  });
});
