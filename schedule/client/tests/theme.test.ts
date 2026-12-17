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
// stacks its end under its start and narrows. The switch is a
// class the entryNarrow observer puts on the line's box: a
// CSS container query on the box itself was tried first and
// removed in review, because container-type's size containment
// made the box's content count as zero in the auto table
// layout and crushed the column. jsdom computes no layout,
// so, like the checks above, this reads the stylesheet itself;
// entryNarrow's own tests cover the switching rule, and the
// browser check measures the titles' x positions at several
// screen widths.
describe("the entry time column in a narrow cell (Issue #212)", () => {
  it("keeps the title on the time's side, wrapping inside its own column", () => {
    const timed = /\.entry-timed\s*\{([^}]*)\}/.exec(themeCss);
    expect(timed).not.toBeNull();
    expect(timed?.[1]).toContain("flex-wrap: nowrap");
    const title = /\.entry-title\s*\{([^}]*)\}/.exec(themeCss);
    expect(title).not.toBeNull();
    expect(title?.[1]).toMatch(/min-width\s*:\s*4em/);
    expect(title?.[1]).toContain("overflow-wrap: anywhere");
  });

  it("stacks the time under the narrow class, with no container query anywhere", () => {
    expect(themeCss).not.toContain("container-type");
    expect(themeCss).not.toContain("@container");
    const time = /\.entry-narrow \.entry-time\s*\{([^}]*)\}/.exec(themeCss);
    expect(time).not.toBeNull();
    expect(time?.[1]).toMatch(/width\s*:\s*64px/);
    const end = /\.entry-narrow \.entry-time-end\s*\{([^}]*)\}/.exec(themeCss);
    expect(end).not.toBeNull();
    expect(end?.[1]).toMatch(/display\s*:\s*block/);
  });
});

// Issue #214: #212's min-width: 0 let the title's column shrink
// to one character on phone widths (and on PC windows of
// 1024–1279px), so titles stood one character per line and the
// rows grew very tall. The title keeps a floor of four
// characters; the table's minimum width grows by that much and
// scrolls sideways a little further, while the title still
// never drops under its time and the narrow two-line time of
// #212 is unchanged. jsdom computes no layout, so this reads
// the stylesheet itself; the browser check in the PR measures
// the title column at 390/1024/1280/1440/1920px.
describe("the entry title's minimum width (Issue #214)", () => {
  it("keeps at least four characters of room for the title", () => {
    const title = /\.entry-title\s*\{([^}]*)\}/.exec(themeCss);
    expect(title).not.toBeNull();
    expect(title?.[1]).toMatch(/min-width\s*:\s*4em/);
    expect(title?.[1]).toContain("overflow-wrap: anywhere");
  });
});

// Issue #223, re-review: a fixed-layout table never looks at
// a cell's own minimum, so a value wider than its column (a
// dismissal hour's parts, a bus's runs) stood in one line and
// painted over the next cell — the "／" parts (.seg) hold
// themselves to one line each, and at the unsized columns'
// 80px floor a part alone is wider than the column. Inside a
// fixed table the cells wrap their text instead, and the
// parts give up their one-line stand; an automatic table
// keeps both, because there the column grows to fit. jsdom
// computes no layout, so, like the checks above, this reads
// the stylesheet itself; the browser check in the PR counts
// the cells whose content runs past their box, at several
// screen widths, before and after.
describe("a fixed table's cells wrap instead of spilling (Issue #223)", () => {
  it("lets a fixed table's cell text break inside a run when it must", () => {
    const cells = /\.rows-table\.cols-fixed td\s*\{([^}]*)\}/.exec(themeCss);
    expect(cells).not.toBeNull();
    expect(cells?.[1]).toContain("overflow-wrap: anywhere");
  });

  it("lets the parts of a segmented value wrap inside a fixed table", () => {
    const seg = /\.rows-table\.cols-fixed \.seg\s*\{([^}]*)\}/.exec(themeCss);
    expect(seg).not.toBeNull();
    expect(seg?.[1]).toMatch(/white-space\s*:\s*normal/);
    // The one-line stand itself stays for the automatic
    // layout, where the column grows to fit the part.
    const plain = /^\.seg\s*\{([^}]*)\}/m.exec(themeCss);
    expect(plain).not.toBeNull();
    expect(plain?.[1]).toMatch(/white-space\s*:\s*nowrap/);
  });

  it("lets the duty warning badge wrap inside a fixed table", () => {
    // The badge's words are wider than a narrow unsized
    // column, and its nowrap (the base rule below) made it
    // paint over the next cell in a fixed table, where no
    // layout pass ever looks at its width (Issue #223,
    // re-review). Inside a fixed table it wraps like the
    // rest of the cell's text; the badge itself keeps its
    // one-line stand in an automatic table.
    const badge = /\.rows-table\.cols-fixed \.duty-warning\s*\{([^}]*)\}/.exec(themeCss);
    expect(badge).not.toBeNull();
    expect(badge?.[1]).toMatch(/white-space\s*:\s*normal/);
    const plain = /^\.duty-warning\s*\{([^}]*)\}/m.exec(themeCss);
    expect(plain).not.toBeNull();
    expect(plain?.[1]).toMatch(/white-space\s*:\s*nowrap/);
  });
});

// A narrow column's editor (Issue #241 re-review): at the
// 24px floor the usual editing padding (10px a side) left
// the editor 4px, so a choice's select could not show its
// value and a target's name spilled over the next cell.
// The active narrow cell keeps its narrow padding, and the
// editor itself floats as a card over the cells beside it.
// jsdom computes no layout, so — like the checks above —
// this reads the stylesheet itself; the browser check
// measures the editor at work.
// A duty's holders standing tight (Issue #241 re-review):
// at the 24px floor the two holders' strips together are
// wider than the cell, and .cell-vertical's wrap stacked
// them — the afternoon over the morning — losing the places
// that say which holder is which (no slot labels are
// written). The tight stand never wraps: the pair draws at
// 11px on a line of its own height, so the two strips and
// the gap take exactly the 24px floor, centred across the
// cell. jsdom computes no layout, so — like the checks
// above — this reads the stylesheet itself; the browser
// check measures the strips' positions at 24px.
describe("a duty's holders standing tight (Issue #241 re-review)", () => {
  it("never wraps the tight pair, and centres it across the cell", () => {
    const tight = /\.cell-vertical-tight\s*\{([^}]*)\}/.exec(themeCss);
    expect(tight).not.toBeNull();
    expect(tight?.[1]).toContain("flex-wrap: nowrap");
    expect(tight?.[1]).toContain("justify-content: center");
    // The plain vertical stand keeps its wrap: values whose
    // parts may stack (a daily value's parts) still do.
    const plain = /\.cell-vertical\s*\{([^}]*)\}/.exec(themeCss);
    expect(plain).not.toBeNull();
    expect(plain?.[1]).toContain("flex-wrap: wrap");
  });

  it("draws the tight strips at 11px on a line of their own height", () => {
    const strip = /\.cell-vertical-tight \.v-strip\s*\{([^}]*)\}/.exec(themeCss);
    expect(strip).not.toBeNull();
    expect(strip?.[1]).toMatch(/font-size\s*:\s*11px/);
    expect(strip?.[1]).toMatch(/line-height\s*:\s*1\s*;/);
  });
});

describe("a narrow column's editor (Issue #241 re-review)", () => {
  it("keeps the narrow padding on the active narrow cell", () => {
    const active = /\.rows-table td\.col-narrow\.cell-active\s*\{([^}]*)\}/.exec(themeCss);
    expect(active).not.toBeNull();
    expect(active?.[1]).toContain("padding-left: 3px");
    expect(active?.[1]).toContain("padding-right: 3px");
    expect(active?.[1]).not.toContain("10px");
  });

  it("floats the narrow cell's daily editor as a card wide enough to read", () => {
    const editor = /\.rows-table td\.col-narrow\.cell-active \.daily-cell\s*\{([^}]*)\}/.exec(
      themeCss,
    );
    expect(editor).not.toBeNull();
    expect(editor?.[1]).toContain("position: relative");
    expect(editor?.[1]).toContain("width: max-content");
    expect(editor?.[1]).toMatch(/min-width\s*:\s*140px/);
    expect(editor?.[1]).toContain("background: var(--surface)");
  });
});
