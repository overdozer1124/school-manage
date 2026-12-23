import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDevApi } from "../src/devAdapter";
import { DayDetail } from "../src/DayDetail";
import { headedColumnWidths } from "../src/columnWidth";
import { fitHeadings, HEAD_NARROW_WIDTH, measureHeadNeeds } from "../src/headingFit";
import { RowsTable } from "../src/RowsTable";
import { TransposedTable } from "../src/TransposedTable";
import type { ItemDefinitionData, ViewColumnData } from "../src/types";
import { YearTable } from "../src/YearTable";

afterEach(cleanup);

/**
 * The column headings' size (Issue #271, #356): 18px and centred
 * for every heading that stands across, whatever its column's
 * width — a column too narrow for the words is widened to them —
 * while an upright heading keeps 14px in a narrow column. The
 * dated cell, the transposed table's corner and the day detail
 * stay as they were (論点1 (a)); the transposed table's day
 * columns follow the same rule (論点2 (a)).
 */

/** The browser's measures jsdom lacks: a heading's cell stands at
 *  `cells` px and its words, on one line, at `words` px. */
const cells = new WeakMap<Element, number>();
let words: Record<string, number> = {};
const roots: HTMLElement[] = [];
const savedRect = HTMLElement.prototype.getBoundingClientRect;

beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const width = this.classList.contains("col-head-label")
      ? (words[this.textContent ?? ""] ?? 0)
      : (cells.get(this) ?? 0);
    return { width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0 } as DOMRect;
  };
});

afterEach(() => {
  words = {};
  for (const root of roots.splice(0)) root.remove();
});

afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = savedRect;
});

function headTable(heads: { text: string; width: number; upright?: boolean; id?: string }[]) {
  const root = document.createElement("div");
  root.innerHTML = "<table><thead><tr></tr></thead></table>";
  const ths = heads.map(({ text, width, upright, id = text }) => {
    const th = document.createElement("th");
    th.className = "col-head";
    th.dataset["columnId"] = id;
    th.style.cssText = "padding: 3px 10px; border: 1px solid";
    th.innerHTML = `<span class="${upright ? "v-head" : "col-head-label"}">${text}</span>`;
    cells.set(th, width);
    root.querySelector("tr")!.append(th);
    return th;
  });
  document.body.append(root);
  roots.push(root);
  return { root, ths };
}

const narrowOf = (ths: HTMLElement[]) => ths.map((th) => th.classList.contains("col-head-narrow"));

describe("sizing the column headings (Issue #356)", () => {
  it("never makes a heading that stands across smaller, however narrow its column", () => {
    const { root, ths } = headTable([
      { text: "給食", width: 24 },
      { text: "スクールバス", width: 80 },
      { text: "行事", width: 260 },
    ]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([false, false, false]);
  });

  it("keeps an upright heading's size as it was: small under the line, large from it", () => {
    const { root, ths } = headTable([
      { text: "清掃", width: HEAD_NARROW_WIDTH - 1, upright: true },
      { text: "部活動", width: HEAD_NARROW_WIDTH, upright: true },
    ]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([true, false]);
    // Stood across again, it takes the one size back.
    ths[0]!.innerHTML = '<span class="col-head-label">清掃</span>';
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([false, false]);
  });

  it("measures the width a heading needs: its words, the padding and the border's halves", () => {
    words = { スクールバス: 112.3, 行事: 37.5 };
    const { root } = headTable([
      { text: "スクールバス", width: 80 },
      { text: "行事", width: 260 },
      { text: "清掃", width: 32, upright: true },
    ]);
    expect(measureHeadNeeds(root)).toEqual({ スクールバス: 134, 行事: 59 });
    expect(measureHeadNeeds(null)).toEqual({});
  });
});

describe("widening a column to its heading (Issue #356)", () => {
  const column = (id: string, itemDefinitionId: string, extra: Partial<ViewColumnData> = {}) =>
    ({
      id,
      viewDefinitionId: "v",
      sourceKind: "daily_item",
      itemDefinitionId,
      dutyDefinitionId: null,
      targetGroupId: null,
      groupSameValues: true,
      verticalWriting: false,
      lineBreakParts: false,
      widthHint: null,
      sort: 1,
      ...extra,
    }) as ViewColumnData;
  const items = [
    { id: "text", valueType: "text", targetGroupId: null, targetPlatformAxis: null },
    { id: "mark", valueType: "symbol", targetGroupId: null, targetPlatformAxis: null },
  ] as unknown as ItemDefinitionData[];
  const widthsOf = (
    columns: ViewColumnData[],
    available: number | null,
    needs: Record<string, number>,
  ) => headedColumnWidths(columns, (c) => c.widthHint, true, available, items, 100, needs);

  it("widens a set column to its need and no further, and leaves one that fits", () => {
    const columns = [
      column("bus", "text", { widthHint: 80 }),
      column("home", "text", { widthHint: 200 }),
    ];
    const result = widthsOf(columns, 1000, { bus: 134, home: 96 });
    expect(result.widths).toEqual([134, 200]);
    expect(result.minWidth).toBe(100 + 134 + 200);
  });

  it("shares what is left evenly, widening an unsized column only where its share is short", () => {
    const columns = [
      column("bus", "text", { widthHint: 80 }),
      column("a", "text"),
      column("b", "text"),
    ];
    // 1000 - 100 - 134 = 766, shared in halves: both fit.
    expect(widthsOf(columns, 1000, { bus: 134, a: 96, b: 59 }).widths).toEqual([134, 383, 383]);
    // Floors of 80 only: a's heading needs 96, b's fits.
    const tight = widthsOf(columns, null, { bus: 134, a: 96, b: 59 });
    expect(tight.widths).toEqual([134, 96, 80]);
    expect(tight.minWidth).toBe(100 + 134 + 96 + 80);
  });

  it("keeps an upright heading upright and its column's width as it was", () => {
    const columns = [
      column("mark", "mark", { widthHint: 40 }),
      column("vertical", "text", { widthHint: 90, verticalWriting: true }),
      column("across", "mark", { widthHint: 80 }),
    ];
    const result = widthsOf(columns, null, { mark: 134, vertical: 134, across: 134 });
    expect(result.upright).toEqual([true, true, false]);
    expect(result.widths).toEqual([40, 90, 134]);
  });

  const sizedRange = async (width: number) => {
    const api = createDevApi();
    const bootstrap = await api.getBootstrap();
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    const columns = range.view.columns.map((c) =>
      c.itemDefinitionId === "item-bus" ? { ...c, widthHint: width } : c,
    );
    return { bootstrap, range: { ...range, view: { ...range.view, columns } } };
  };
  const bus = (container: HTMLElement) => {
    const heads = [...container.querySelectorAll<HTMLElement>("thead tr:last-child th")];
    const index = heads.findIndex((h) => h.textContent === "スクールバス");
    const col = container.querySelectorAll<HTMLElement>("colgroup col")[index]!;
    return { width: col.style.width, head: heads[index]! };
  };

  it("names the widened width on the rows table's column", async () => {
    words = { スクールバス: 112.3 };
    const { bootstrap, range } = await sizedRange(80);
    const { container } = render(<RowsTable bootstrap={bootstrap} range={range} />);
    // The words and this DOM's own cell padding (1px a side), rounded up.
    expect(bus(container).width).toBe("115px");
    expect(bus(container).head).not.toHaveClass("col-head-narrow");
  });

  it("names it in the year table's blocks too", async () => {
    words = { スクールバス: 112.3 };
    const { bootstrap, range } = await sizedRange(80);
    const { container } = render(<YearTable bootstrap={bootstrap} range={range} />);
    expect(bus(container).width).toBe("115px");
  });

  it("drags from the shown width and stops at the heading's need", async () => {
    words = { スクールバス: 112.3 };
    const { bootstrap, range } = await sizedRange(80);
    const onSave = vi.fn(async () => {});
    const { container } = render(
      <RowsTable bootstrap={bootstrap} range={range} columnResize={{ onSave }} />,
    );
    const press = (type: string, target: EventTarget, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
      Object.defineProperty(event, "pointerType", { value: "mouse" });
      act(() => void target.dispatchEvent(event));
    };
    press("pointerdown", bus(container).head.querySelector(".col-resize-handle")!, 500);
    press("pointermove", window, 520);
    expect(bus(container).width).toBe("135px");
    press("pointermove", window, 300);
    expect(bus(container).width).toBe("115px");
    press("pointerup", window, 300);
    const id = bus(container).head.dataset["columnId"];
    expect(onSave).toHaveBeenCalledExactlyOnceWith(id, 115);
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
  it("stands a heading at 18px centred, a narrow upright one at 14px, the dated cell as before", () => {
    const { container } = render(
      <div>
        <style>{css}</style>
        <table className="rows-table">
          <thead>
            <tr>
              <th className="date-col">日</th>
              <th className="col-head">行事</th>
              <th className="col-head col-head-narrow">
                <span className="v-head">給食</span>
              </th>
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

  it("stands the head row low on the tables, the day detail's as it was (Issue #356)", () => {
    const { container } = render(
      <div>
        <style>{css}</style>
        {["day-rows", "year-table", "transposed-table", "settings-preview", ""].map((name) => (
          <table key={name} className={`rows-table ${name}`}>
            <thead>
              <tr>
                <th>日</th>
              </tr>
            </thead>
          </table>
        ))}
      </div>,
    );
    const paddings = [...container.querySelectorAll("th")].map((th) => {
      const style = getComputedStyle(th);
      return [style.paddingTop, style.paddingBottom];
    });
    expect(paddings).toEqual([...Array(4).fill(["3px", "3px"]), ["8px", "8px"]]);
  });
});
