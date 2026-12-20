import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(cleanup);

/**
 * The date's size (Issue #273, ODN's decision 2026-12-20): the
 * number and the weekday stand at 18px in every rows table, the
 * transposed table's day headings included (論点1), whatever size
 * the heading rule gives the rest of the heading (Issue #271);
 * the day type under them keeps its 10px (論点2). The stylesheet
 * is applied as the screen applies it, and the values read back.
 */
const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");

describe("the date's number and weekday at 18px (Issue #273)", () => {
  it("stands a rows table's date at 18px, its day type at 10px", () => {
    const { container } = render(
      <div>
        <style>{css}</style>
        <table className="rows-table day-rows">
          <tbody>
            <tr>
              <th scope="row" className="date-cell kind-holiday">
                <span className="date-num">23</span>
                <span className="date-weekday">月</span>
                <span className="date-sub">勤労感謝の日</span>
              </th>
            </tr>
          </tbody>
        </table>
      </div>,
    );
    const size = (sel: string) =>
      getComputedStyle(container.querySelector(sel) as HTMLElement).fontSize;
    expect(size(".date-num")).toBe("18px");
    expect(size(".date-weekday")).toBe("18px");
    expect(size(".date-sub")).toBe("10px");
  });

  for (const narrow of [true, false]) {
    it(`stands a transposed day's date at 18px under a ${narrow ? "14px" : "18px"} heading (論点1)`, () => {
      const { container } = render(
        <div>
          <style>{css}</style>
          <table className="rows-table transposed-table">
            <thead>
              <tr>
                <th
                  scope="col"
                  className={`col-head day-col kind-plain${narrow ? " col-head-narrow" : ""}`}
                >
                  <span className="date-num">23</span> <span className="date-weekday">月</span>
                  <span className="date-sub">A日課</span>
                </th>
              </tr>
            </thead>
          </table>
        </div>,
      );
      const head = container.querySelector("th") as HTMLElement;
      const size = (sel: string) =>
        getComputedStyle(head.querySelector(sel) as HTMLElement).fontSize;
      expect(size(".date-num")).toBe("18px");
      expect(size(".date-weekday")).toBe("18px");
      // The rest of the heading follows the heading rule.
      expect(size(".date-sub")).toBe(narrow ? "14px" : "18px");
      // The day column holds the number and weekday on one line.
      expect(getComputedStyle(head).minWidth).toBe("62px");
    });
  }
});
