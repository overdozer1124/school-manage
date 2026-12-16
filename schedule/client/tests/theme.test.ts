import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The screens are light-only (Issue #165): the palette never
// follows the device's dark setting, and the browser's own
// controls (selects, inputs, scrollbars) stay light too. jsdom
// does not evaluate the dark media query, so a rendered screen
// cannot show a regression here — the check reads the files
// themselves, and its point is to fail if the dark block (or a
// "light dark" declaration) ever comes back. The suite's working
// directory is the schedule package; the repository root is the
// other place a run can start from (see productionBuild.test.ts).
const clientDir = [process.cwd(), path.join(process.cwd(), "schedule")]
  .map((dir) => path.join(dir, "client"))
  .find((dir) => existsSync(path.join(dir, "src", "theme.css")));
if (!clientDir) throw new Error("the schedule client directory was not found");

const themeCss = readFileSync(path.join(clientDir, "src", "theme.css"), "utf8");
const indexHtml = readFileSync(path.join(clientDir, "index.html"), "utf8");

describe("the schedule screens' theme", () => {
  it("is the real theme, with the light palette", () => {
    expect(themeCss).toContain("--bg: #f7f3ea");
    expect(themeCss).toContain("--text: #1f2937");
  });

  it("has no dark-setting branch", () => {
    expect(themeCss).not.toContain("prefers-color-scheme");
  });

  it("declares color-scheme as light only", () => {
    const declarations = [...themeCss.matchAll(/color-scheme\s*:\s*([^;}]+)/g)].map((m) =>
      (m[1] ?? "").trim(),
    );
    expect(declarations.length).toBeGreaterThan(0);
    for (const value of declarations) {
      expect(value).toBe("light");
    }
  });

  it("tells the browser light-only from the first paint", () => {
    expect(indexHtml).toMatch(/<meta\s+name="color-scheme"\s+content="light"\s*\/?>/);
  });
});

// The common button rules (Issue #169) live in one place in
// theme.css; the panels' own button rules are gone, so a screen
// cannot drift back to per-panel button looks. jsdom does not
// apply the stylesheet, so — like the light-only checks above —
// these read the file itself.
describe("the common button rules (Issue #169)", () => {
  it("defines the button classes and their states in one place", () => {
    for (const needle of [
      ".btn {",
      ".btn.btn-primary",
      ".btn.btn-danger",
      ".btn.btn-quiet",
      ".btn.btn-small",
      ".btn:focus-visible",
      ".btn:disabled",
      'aria-selected="true"',
      "@media (pointer: coarse)",
    ]) {
      expect(themeCss).toContain(needle);
    }
  });

  it("keeps no per-panel button rules and no element rule", () => {
    expect(themeCss).not.toContain(".duty-panel button");
    expect(themeCss).not.toContain(".accent-button");
    expect(themeCss).not.toContain(".danger-button");
    expect(themeCss).not.toContain(".quick-popover-foot button");
    expect(themeCss).not.toMatch(/(^|\n)button\s*\{/);
  });
});

// The time column (Issue #191): an entry's leading time stands
// in a column of one fixed width — wide enough for a full
// "00:00〜00:00" — so every timed line's title starts at the
// same place. jsdom computes no layout, so, like the checks
// above, this reads the stylesheet itself; the browser check
// measures the titles' x positions.
describe("the entry time column (Issue #191)", () => {
  it("gives .entry-time one fixed width, in tabular figures", () => {
    const rule = /\.entry-time\s*\{([^}]*)\}/.exec(themeCss);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toMatch(/width\s*:/);
    expect(rule?.[1]).toContain("tabular-nums");
  });
});

// The hanging indent and the narrow cell (Issue #212): a timed
// line never lets its title drop under the time — the title
// wraps inside its own column — and when the cell's content
// box is narrower than the switch point, the time column
// stacks its end under its start and narrows. The switch reads
// the box the line stands in (a container query), never the
// screen's width. jsdom computes no layout, so, like the checks
// above, this reads the stylesheet itself; the browser check
// measures the titles' x positions at several screen widths.
describe("the entry time column in a narrow cell (Issue #212)", () => {
  it("keeps the title on the time's side, wrapping inside its own column", () => {
    const timed = /\.entry-timed\s*\{([^}]*)\}/.exec(themeCss);
    expect(timed).not.toBeNull();
    expect(timed?.[1]).toContain("flex-wrap: nowrap");
    const title = /\.entry-title\s*\{([^}]*)\}/.exec(themeCss);
    expect(title).not.toBeNull();
    expect(title?.[1]).toMatch(/min-width\s*:\s*0/);
    expect(title?.[1]).toContain("overflow-wrap: anywhere");
  });

  it("makes the line's box the container, and stacks the time inside a narrow one", () => {
    const rules = [...themeCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const containerSelectors = rules
      .filter((m) => (m[2] ?? "").includes("container-type: inline-size"))
      .map((m) => m[1] ?? "")
      .join(" ");
    expect(containerSelectors).toContain(".entry-line");
    expect(containerSelectors).toContain(".transposed-event");
    const narrow = /@container\s*\(max-width:\s*152px\)\s*\{([\s\S]*?)\n\}/.exec(themeCss);
    expect(narrow).not.toBeNull();
    expect(narrow?.[1]).toMatch(/\.entry-time\s*\{[^}]*width\s*:\s*64px/);
    expect(narrow?.[1]).toMatch(/\.entry-time-end\s*\{[^}]*display\s*:\s*block/);
  });
});
