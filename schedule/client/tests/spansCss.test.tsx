import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(cleanup);

// The quiet name of 案C's later days (Issue #267 re-review): the
// screen's own stylesheet must make it small and quiet on the
// transposed table's buttons too, whose "font: inherit; color:
// inherit" and an entry's own colour stand at the same or a
// higher weight. The class names alone cannot tell that — the
// cascade is checked here on the stylesheet itself.
const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");

describe("the quiet span label's cascade (Issue #267)", () => {
  for (const color of [null, "red"] as const) {
    it(`a transposed label ${color ? "in its own colour" : "in the plain colour"} stands at 11px in the quiet colour`, () => {
      render(
        <div>
          <style>{css}</style>
          <i id="dim-ref" style={{ color: "var(--dim)" }} />
          <button
            type="button"
            className={`transposed-event span-label span-label-quiet${color ? ` entry-color-${color}` : ""}`}
          >
            修学旅行
          </button>
          <span className="transposed-event span-label span-label-quiet">読書週間</span>
        </div>,
      );
      const dim = getComputedStyle(document.getElementById("dim-ref") as HTMLElement).color;
      expect(dim).toMatch(/^rgb/);
      for (const el of document.querySelectorAll<HTMLElement>(".span-label-quiet")) {
        const style = getComputedStyle(el);
        expect(style.fontSize).toBe("11px");
        expect(style.color).toBe(dim);
      }
    });
  }
});

it("keeps the arrowhead and underline without a start dot in either layout (Issue #300)", () => {
  expect(css).not.toContain(".span-seg-arrow.span-head::before");
  for (const direction of ["down", "across"]) {
    expect(css).toContain(`td.span-${direction} > .span-seg-arrow.span-tail::after`);
  }
  expect(css).toMatch(
    /\.span-arrow \.span-label \{[^}]*text-decoration: underline 2px var\(--span-color\)/,
  );
});

// Issue #314: a timed label splits into the time column and a
// title column that wraps over several lines, so the shaft
// anchored under the whole label started a label's height below
// the name. In the rows tables (span-down) a timed label hands
// its anchor to its time column — the label's first line, plus
// the stacked end of a narrow cell — and an untimed label keeps
// the anchor on itself. The transposed table (span-across) and
// the vertical strips are left as they were.
describe("案A starts a timed label's shaft under its first line (Issue #314)", () => {
  const rulesFor = (selectorEnd: string): string[] =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => (m[1] ?? "").trim().endsWith(selectorEnd))
      .map((m) => `${(m[1] ?? "").trim()}{${m[2] ?? ""}}`);

  it("moves the anchor from a timed label to its time column in the rows tables only", () => {
    const off = rulesFor(".span-label:has(.entry-time)");
    expect(off).toHaveLength(1);
    expect(off[0]).toContain(
      ".span-arrow.span-down .entry-list:not(.entry-list-vertical) .span-label:has(.entry-time)",
    );
    expect(off[0]).toContain(".span-arrow.span-down > .entry-line.span-label:has(.entry-time)");
    expect(off[0]).toMatch(/anchor-name: none;/);
    expect(off[0]).not.toContain("span-across");

    const on = rulesFor(".span-label .entry-time");
    expect(on).toHaveLength(1);
    expect(on[0]).toContain(
      ".span-arrow.span-down .entry-list:not(.entry-list-vertical) .span-label .entry-time",
    );
    expect(on[0]).toContain(".span-arrow.span-down > .entry-line.span-label .entry-time");
    expect(on[0]).toMatch(/anchor-name: var\(--origin\);/);
    expect(on[0]).not.toContain("span-across");
  });

  it("keeps the whole label as the anchor of an untimed label", () => {
    expect(css).toMatch(/\.span-arrow \.span-label \{[^}]*anchor-name: var\(--origin\);/);
  });

  it("stacks a narrow cell's end inside the time column the anchor sits on", () => {
    // The shaft starts under the time column; the narrow escape
    // relies on the end standing inside that column as a block.
    expect(css).toMatch(/\.entry-narrow \.entry-time-end \{\s*display: block;/);
    expect(css).toMatch(/\.entry-narrow \.entry-time \{\s*width: 64px;/);
  });
});
