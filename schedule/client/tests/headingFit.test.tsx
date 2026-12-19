import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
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

/**
 * A heading as the browser would lay it out: `width` is the
 * column's width at 14px (`widthAt18` the width the automatic
 * layout would give it at 18px, wider when its words push it),
 * `words` the words' one-line width at 14px, `wrap` whether the
 * heading wraps (the transposed table) or stands on one line.
 * The hidden copies' metrics follow from those: the words scale
 * with the size, and a wrapping copy takes as many lines as the
 * words need in its room.
 */
interface Head {
  width: number;
  widthAt18?: number;
  words: number;
  wrap?: boolean;
}

const PADDING = 10;
const metrics = new WeakMap<HTMLElement, Head>();

function headOf(el: HTMLElement): Head | undefined {
  const th = el.closest("th");
  return th ? metrics.get(th) : undefined;
}

function isProbe(el: HTMLElement): boolean {
  return el.classList.contains("col-head-probe");
}

function probeMetric(
  el: HTMLElement,
  kind: "scrollWidth" | "clientWidth" | "scrollHeight",
): number {
  const head = headOf(el)!;
  const size = Number(el.dataset["size"]);
  const room = parseFloat(el.style.width);
  const words = (head.words * size) / 14;
  if (kind === "clientWidth") return room;
  if (kind === "scrollWidth") return head.wrap ? Math.min(words, room) : words;
  const lines = head.wrap ? Math.max(1, Math.ceil(words / room)) : 1;
  return lines * Math.round(size * 1.4);
}

function thWidth(th: HTMLElement): number {
  const head = metrics.get(th)!;
  return th.classList.contains("col-head-narrow") ? head.width : (head.widthAt18 ?? head.width);
}

const savedRect = HTMLElement.prototype.getBoundingClientRect;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      if (isProbe(this)) return probeMetric(this, "clientWidth");
      if (metrics.has(this)) return thWidth(this);
      return 0;
    },
  });
  for (const kind of ["scrollWidth", "scrollHeight"] as const) {
    Object.defineProperty(HTMLElement.prototype, kind, {
      configurable: true,
      get(this: HTMLElement) {
        return isProbe(this) ? probeMetric(this, kind) : 0;
      },
    });
  }
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const width = metrics.has(this) ? thWidth(this) : 0;
    return { width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0 } as DOMRect;
  };
});

afterAll(() => {
  // The stand-ins were added on HTMLElement; jsdom's own stay on Element.
  for (const kind of ["clientWidth", "scrollWidth", "scrollHeight"]) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[kind];
  }
  HTMLElement.prototype.getBoundingClientRect = savedRect;
});

function headTable(heads: Head[]): { root: HTMLElement; ths: HTMLElement[] } {
  const root = document.createElement("div");
  const row = document.createElement("tr");
  const ths = heads.map((head) => {
    const th = document.createElement("th");
    th.className = "col-head";
    th.style.padding = `8px ${PADDING}px`;
    th.style.whiteSpace = head.wrap ? "normal" : "nowrap";
    if (head.wrap) {
      // The transposed table's day: no label box, its parts as they are.
      th.innerHTML = '<span class="date-num">23</span> <span class="date-weekday">月</span>';
    } else {
      th.innerHTML =
        '<span class="col-head-label">見出し</span><span class="col-resize-handle"></span>';
    }
    metrics.set(th, head);
    row.append(th);
    return th;
  });
  const thead = document.createElement("thead");
  thead.append(row);
  const table = document.createElement("table");
  table.append(thead);
  root.append(table);
  document.body.append(root);
  return { root, ths };
}

const narrowOf = (ths: HTMLElement[]) => ths.map((th) => th.classList.contains("col-head-narrow"));

describe("judging a column heading by its column's width (Issue #271)", () => {
  it("keeps a column under the line at 14px and gives a wide one 18px", () => {
    const { root, ths } = headTable([
      { width: HEAD_NARROW_WIDTH - 1, words: 30 },
      { width: HEAD_NARROW_WIDTH, words: 30 },
      { width: 200, words: 60 },
    ]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([true, false, false]);
    root.remove();
  });

  it("keeps a wide column at 14px when its words would not fit its room at 18px", () => {
    // 140px less 20px of padding leaves 120px: 93px of words at
    // 14px stand 119.6px at 18px and fit; 94px stand 120.9px.
    const { root, ths } = headTable([
      { width: 140, words: 94 },
      { width: 140, words: 93 },
    ]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([true, false]);
    root.remove();
  });

  it("judges by the room at 14px, not by a column the 18px words would widen (review MUST 1)", () => {
    // In the automatic layout the 18px words would push this
    // column to 170px, where they would fit; at 14px it has 120px.
    const { root, ths } = headTable([{ width: 140, widthAt18: 170, words: 110 }]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([true]);
    root.remove();
  });

  it("keeps a wrapping day heading at 14px when 18px would take it to more lines (review MUST 2)", () => {
    // 120px of room: 200px of words take 2 lines at 14px and 3
    // at 18px (257px); 150px take 2 lines at either size (193px).
    const { root, ths } = headTable([
      { width: 140, words: 200, wrap: true },
      { width: 140, words: 150, wrap: true },
    ]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([true, false]);
    root.remove();
  });

  it("leaves no hidden copy behind and keeps the drag edge out of the copy", () => {
    const { root, ths } = headTable([{ width: 200, words: 60 }]);
    const appended: Node[] = [];
    const append = Element.prototype.append;
    Element.prototype.append = function (this: Element, ...nodes: (Node | string)[]) {
      if (this instanceof HTMLElement && this.classList.contains("col-head-probe")) {
        appended.push(...nodes.filter((n): n is Node => typeof n !== "string"));
      }
      return append.apply(this, nodes);
    };
    try {
      fitHeadings(root);
    } finally {
      Element.prototype.append = append;
    }
    expect(root.querySelector(".col-head-probe")).toBeNull();
    expect(appended.length).toBeGreaterThan(0);
    expect(appended.some((n) => n instanceof Element && n.matches(".col-resize-handle"))).toBe(
      false,
    );
    expect(ths[0]!.querySelectorAll(".col-head-label")).toHaveLength(1);
    root.remove();
  });

  it("spaces the copies' letters in em of their own size (re-review MUST 1)", () => {
    const { root, ths } = headTable([{ width: 200, words: 60 }]);
    const th = ths[0]!;
    // The heading's 0.04em at 14px, as getComputedStyle gives it.
    th.style.fontSize = "14px";
    th.style.letterSpacing = "0.56px";
    const copies: HTMLElement[] = [];
    const append = Element.prototype.append;
    Element.prototype.append = function (this: Element, ...nodes: (Node | string)[]) {
      for (const n of nodes) {
        if (n instanceof HTMLElement && n.classList.contains("col-head-probe")) copies.push(n);
      }
      return append.apply(this, nodes);
    };
    try {
      fitHeadings(root);
    } finally {
      Element.prototype.append = append;
    }
    expect(copies.map((c) => [c.style.fontSize, parseFloat(c.style.letterSpacing)])).toEqual([
      ["14px", 0.04],
      ["18px", 0.04],
    ]);
    expect(copies.every((c) => c.style.letterSpacing.endsWith("em"))).toBe(true);
    root.remove();
  });

  it("judges again when the column changes width", () => {
    const head: Head = { width: 200, words: 60 };
    const { root, ths } = headTable([head]);
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([false]);
    head.width = 60;
    head.widthAt18 = 60;
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([true]);
    head.width = 200;
    head.widthAt18 = 200;
    fitHeadings(root);
    expect(narrowOf(ths)).toEqual([false]);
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
