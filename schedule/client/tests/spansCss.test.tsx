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
