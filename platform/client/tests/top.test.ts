import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// The top page (Issue #366) is a plain page, not a screen of the
// app: these tests read the source file itself.
describe("the top page", () => {
  let page: Document;

  beforeAll(() => {
    const html = readFileSync(path.join(import.meta.dirname, "../top.html"), "utf8");
    page = new DOMParser().parseFromString(html, "text/html");
  });

  const links = () => [...page.querySelectorAll("a")].map((a) => a.getAttribute("href"));

  it("introduces the schedule and the timetable", () => {
    expect(page.querySelector("h1")?.textContent).toContain("行事予定表と時間割");
    const products = [...page.querySelectorAll("h3")].map((h) => h.textContent);
    expect(products).toEqual(["行事予定表", "時間割"]);
  });

  it("leads to the login screens, the privacy policy and nowhere else", () => {
    // In particular not to a bare /login, which is the timetable's,
    // nor to one school's timetable (ODN's decision of 2026-12-25).
    expect(new Set(links())).toEqual(new Set(["/platform/login", "/platform/privacy-policy"]));
  });

  it("names the operator", () => {
    expect(page.querySelector("footer")?.textContent).toContain("運営者：ODN");
  });
});
