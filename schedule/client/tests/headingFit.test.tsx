import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDevApi } from "../src/devAdapter";
import { DayDetail } from "../src/DayDetail";
import { fitHeadings, HEAD_NARROW_WIDTH } from "../src/headingFit";
import { RowsTable } from "../src/RowsTable";
import { TransposedTable } from "../src/TransposedTable";

afterEach(cleanup);

/**
 * The column headings' size (Issue #271): 18px and centred
 * where the column stands wide enough, 14px where it stands
 * narrow — judged by the width the screen draws it at. The
 * dated cell, the transposed table's corner and the day detail
 * stay as they were (論点1 (a)); the transposed table's day
 * columns follow the same rule (論点2 (a)).
 */

/** Gives an element the box the browser would draw it at. */
function sized(el: HTMLElement, width: number): void {
  el.getBoundingClientRect = () =>
    ({ width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0 }) as DOMRect;
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => width });
}

function headTable(cols: { width: number; label: number }[]): HTMLElement {
  const root = document.createElement("div");
  const row = document.createElement("tr");
  for (const col of cols) {
    const th = document.createElement("th");
    th.className = "col-head";
    th.style.padding = "8px 10px";
    const label = document.createElement("span");
    label.className = "col-head-label";
    label.textContent = "見出し";
    th.append(label);
    sized(th, col.width);
    sized(label, col.label);
    row.append(th);
  }
  const thead = document.createElement("thead");
  thead.append(row);
  const table = document.createElement("table");
  table.append(thead);
  root.append(table);
  document.body.append(root);
  return root;
}

describe("judging a column heading by its column's width (Issue #271)", () => {
  it("keeps a column under the line at 14px and gives a wide one 18px", () => {
    const root = headTable([
      { width: HEAD_NARROW_WIDTH - 1, label: 40 },
      { width: HEAD_NARROW_WIDTH, label: 40 },
      { width: 200, label: 60 },
    ]);
    fitHeadings(root);
    const heads = [...root.querySelectorAll("th")];
    expect(heads.map((h) => h.classList.contains("col-head-narrow"))).toEqual([true, false, false]);
    root.remove();
  });

  it("keeps a wide column at 14px when its words would not fit at 18px", () => {
    // 140px less the 20px of side padding leaves 120px of room.
    const root = headTable([
      { width: 140, label: 121 },
      { width: 140, label: 120 },
    ]);
    fitHeadings(root);
    const heads = [...root.querySelectorAll("th")];
    expect(heads[0]).toHaveClass("col-head-narrow");
    expect(heads[1]).not.toHaveClass("col-head-narrow");
    root.remove();
  });

  it("judges again when the column changes width", () => {
    const root = headTable([{ width: 200, label: 60 }]);
    const head = root.querySelector("th") as HTMLElement;
    fitHeadings(root);
    expect(head).not.toHaveClass("col-head-narrow");
    sized(head, 60);
    fitHeadings(root);
    expect(head).toHaveClass("col-head-narrow");
    sized(head, 200);
    fitHeadings(root);
    expect(head).not.toHaveClass("col-head-narrow");
    root.remove();
  });
});

describe("which headings the rule covers (Issue #271)", () => {
  it("marks the rows table's column headings, not the dated cell", async () => {
    const api = createDevApi();
    const bootstrap = await api.getBootstrap();
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    const { container } = render(<RowsTable bootstrap={bootstrap} range={range} />);
    const heads = [...container.querySelectorAll("thead th")];
    expect(heads[0]).toHaveClass("date-col");
    expect(heads[0]).not.toHaveClass("col-head");
    for (const head of heads.slice(1)) {
      expect(head).toHaveClass("col-head");
      // The words stand in their own box, measured against the room.
      expect(head.querySelector(".col-head-label, .v-head")).not.toBeNull();
    }
  });

  it("marks the transposed table's day columns, not its corner (論点2)", async () => {
    const api = createDevApi();
    const bootstrap = await api.getBootstrap();
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-club-staff",
    });
    const { container } = render(<TransposedTable bootstrap={bootstrap} range={range} />);
    expect(container.querySelector("thead th.target-col")).not.toHaveClass("col-head");
    const days = [...container.querySelectorAll("thead th.day-col")];
    expect(days.length).toBeGreaterThan(0);
    for (const day of days) expect(day).toHaveClass("col-head");
  });

  it("leaves the day detail's headings as they were (論点1)", async () => {
    const api = createDevApi();
    const bootstrap = await api.getBootstrap();
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    const day = range.days.find((d) => d.date === "2026-11-05")!;
    render(<DayDetail bootstrap={bootstrap} range={range} day={day} onClose={() => {}} />);
    const dialog = document.querySelector(".rows-table") as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelectorAll("th.col-head")).toHaveLength(0);
  });
});

const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");

describe("the column headings' size in the stylesheet (Issue #271)", () => {
  it("stands a wide heading at 18px centred, a narrow one at 14px, the dated cell as before", () => {
    const { container } = render(
      <div>
        <style>{css}</style>
        <table className="rows-table">
          <thead>
            <tr>
              <th className="date-col">日</th>
              <th className="col-head">行事</th>
              <th className="col-head col-head-narrow">給食</th>
            </tr>
          </thead>
        </table>
      </div>,
    );
    const [date, wide, narrow] = [...container.querySelectorAll("th")].map((th) =>
      getComputedStyle(th),
    );
    expect(wide!.fontSize).toBe("18px");
    expect(wide!.textAlign).toBe("center");
    expect(narrow!.fontSize).toBe("14px");
    expect(narrow!.textAlign).toBe("center");
    expect(date!.fontSize).toBe("14px");
    expect(date!.textAlign).toBe("left");
  });
});
