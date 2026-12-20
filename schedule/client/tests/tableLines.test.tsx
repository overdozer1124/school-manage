import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The tables' lines (Issue #274, ODN's decision 2026-12-20): a
 * step darker than before on their white ground, in every kind of
 * table — the rows tables (the transposed table, the year table
 * and the day detail are rows tables too), the calendar and the
 * timeline — on paper as on the screen (論点2), while the navy
 * head band keeps its own lines (論点1) and the lines outside the
 * tables — a card's or a control's edge — stay as they were.
 *
 * jsdom does not work out a var() inside a border shorthand, so
 * the stylesheet's own rules are read: which colour each table
 * line names, and what the colours are.
 */
const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(selector: string, from = 0): string {
  const at = css.indexOf(`\n${selector} {`, from);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  const open = css.indexOf("{", at);
  return css.slice(open + 1, css.indexOf("}", open));
}

function variable(name: string): string {
  const root = rule(":root");
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(root);
  if (!match) throw new Error(`no ${name}`);
  return match[1]!.trim();
}

/** A colour's lightness, 0–255, to compare "darker". */
function lightness(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
}

describe("the tables' lines a step darker (Issue #274)", () => {
  it("makes each table colour darker than the shared colour it stands for", () => {
    for (const [table, shared] of [
      ["--table-border", "--border"],
      ["--table-line", "--line"],
      ["--table-line-soft", "--line-soft"],
    ] as const) {
      expect(lightness(variable(table))).toBeLessThan(lightness(variable(shared)));
    }
    // A day's row still reads straight across: column lines lighter than row lines.
    expect(lightness(variable("--table-line-soft"))).toBeGreaterThan(
      lightness(variable("--table-line")),
    );
    // The lines outside the tables keep their colours.
    expect(variable("--border")).toBe("#c3cdda");
    expect(variable("--line")).toBe("#d2dae6");
    expect(variable("--line-soft")).toBe("#e3e8f0");
  });

  it("draws every kind of table's lines in the table colours", () => {
    const uses: [string, string][] = [
      [".rows-table-wrap", "var(--table-border)"],
      [".rows-table th,\n.rows-table td", "var(--table-line)"],
      [".day-rows tbody td", "var(--table-line-soft)"],
      [".day-rows tbody tr.week-start > *", "var(--table-border)"],
      [".calendar-grid-wrap", "var(--table-border)"],
      [".grid-week", "var(--table-border)"],
      [".grid-cell", "var(--table-border)"],
      [".timeline-wrap", "var(--table-border)"],
      [".timeline-day-column", "var(--table-border)"],
      [".timeline-gutter", "var(--table-border)"],
      [".timeline-band-cell", "var(--table-border)"],
      [".timeline-period-row", "var(--table-border)"],
    ];
    for (const [selector, colour] of uses) {
      expect(rule(selector), selector).toContain(colour);
      expect(rule(selector), selector).not.toMatch(/var\(--(border|line|line-soft)\)/);
    }
  });

  it("keeps the head band's own lines on the screen", () => {
    expect(rule(".grid-weekday")).toContain("border-bottom: 1px solid var(--head-line)");
    expect(rule(".timeline-day-head")).toContain("border-bottom: 1px solid var(--head-line)");
    expect(variable("--head-line")).toBe("#3a5880");
  });

  it("pins the table colours", () => {
    expect(variable("--table-border")).toBe("#aab6c6");
    expect(variable("--table-line")).toBe("#bcc7d6");
    expect(variable("--table-line-soft")).toBe("#cdd6e2");
  });

  it("prints the heads white with the table's lines, after the screen rules it overrides (論点2)", () => {
    // jsdom applies no print media, so the print block's place is checked:
    // it must stand after every screen rule of the same weight it overrides.
    const print = css.lastIndexOf("\n@media print {");
    const block = css.slice(print);
    const heads = rule(
      "  .rows-table thead th,\n  .grid-weekday,\n  .timeline-corner:not(.timeline-band-corner),\n  .timeline-day-head",
      print,
    );
    expect(heads).toContain("border-color: var(--table-line)");
    expect(heads).toContain("background: var(--surface)");
    expect(heads).toContain("color: var(--text)");
    expect(
      rule("  .year-table thead .year-month-head,\n  .year-table thead .date-col", print),
    ).toContain("border-left-color: var(--table-border)");
    expect(rule("  .app-shell .rows-table thead th", print)).toContain(
      "box-shadow: inset 0 -1px 0 var(--table-line)",
    );
    expect(rule("  .app-shell .grid-week-head,\n  .app-shell .timeline-head", print)).toContain(
      "background: var(--surface)",
    );
    for (const screen of [
      "\n.grid-weekday {",
      "\n.timeline-corner {",
      "\n.timeline-day-head {",
      "\n.year-table thead .year-month-head,",
      "\n.app-shell .rows-table thead th {",
      "\n.app-shell .grid-week-head {",
      "\n.app-shell .timeline-head {",
    ]) {
      expect(css.lastIndexOf(screen), screen).toBeGreaterThan(-1);
      expect(css.lastIndexOf(screen), screen).toBeLessThan(print);
    }
    // Nothing after the block re-sets a head's line or ground.
    expect(block.indexOf("\n}\n")).toBe(block.length - 3);
  });

  it("leaves the settings page's lines, its sample table's included, as they were", () => {
    const settings = rule(".settings-page");
    expect(settings).toContain("--table-border: var(--border)");
    expect(settings).toContain("--table-line: var(--line)");
    expect(settings).toContain("--table-line-soft: var(--line-soft)");
  });

  it("draws the year view's summary table in the table colour", () => {
    expect(rule(".summary-table th,\n.summary-table td")).toContain(
      "border: 1px solid var(--table-border)",
    );
  });
});
