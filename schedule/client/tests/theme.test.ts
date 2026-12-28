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
    // Issue #240: a part stands as its own box, capped at the
    // column's width — whole while it fits, wrapping inside
    // its box only when wider — so the rule names inline-block
    // and the cap alongside the normal white-space.
    const seg =
      /\.rows-table\.cols-fixed \.seg,\s*\.rows-table\.cols-fixed \.seg-long,\s*\.rows-table \.seg-long\s*\{([^}]*)\}/.exec(
        themeCss,
      );
    expect(seg).not.toBeNull();
    expect(seg?.[1]).toMatch(/display\s*:\s*inline-block/);
    expect(seg?.[1]).toMatch(/max-width\s*:\s*100%/);
    expect(seg?.[1]).toMatch(/white-space\s*:\s*normal/);
    // The one-line stand itself stays for the automatic
    // layout, where the column grows to fit the part.
    const plain = /^\.seg\s*\{([^}]*)\}/m.exec(themeCss);
    expect(plain).not.toBeNull();
    expect(plain?.[1]).toMatch(/white-space\s*:\s*nowrap/);
  });

  it("stands a long part as its own box in an automatic table too", () => {
    // Issue #240, re-review: the box treatment reached a long
    // part (.seg-long) only inside a fixed table, so in an
    // automatic table a part over the stand's limit stayed a
    // plain run of text — it began at the first line's
    // leftover width and broke inside itself, though it would
    // have fit the column whole on a line of its own. The
    // shared rule above names .rows-table .seg-long without
    // the cols-fixed scoping, so the part moves whole to the
    // next line there too; a short part (.seg) is not named
    // outside the fixed table, and keeps its one-line stand,
    // the column growing to fit it.
    const seg =
      /\.rows-table\.cols-fixed \.seg,\s*\.rows-table\.cols-fixed \.seg-long,\s*\.rows-table \.seg-long\s*\{([^}]*)\}/.exec(
        themeCss,
      );
    expect(seg).not.toBeNull();
    expect(seg?.[1]).toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(themeCss).not.toMatch(/\.rows-table \.seg\s*[,{]/);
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

// Issue #379: the name's frame was the one nowrap box left in
// a fixed table's cell, so at a narrow width it painted over
// the next column. As above, this reads the rules' shape; the
// widths themselves were measured in a browser.
describe("a name's frame stays inside a fixed table's column (Issue #379)", () => {
  const body = (rule: RegExp): string => {
    const found = rule.exec(themeCss);
    expect(found).not.toBeNull();
    return found?.[1] ?? "";
  };

  it("caps the frame at the column and wraps only a name wider than it", () => {
    const mark = body(
      /\.rows-table\.cols-fixed\s+\.name-mark:not\(\.v-strip \*, \.entry-list-vertical \*, \.span-frame-text \*\)\s*\{([^}]*)\}/,
    );
    expect(mark).toMatch(/box-sizing\s*:\s*border-box/);
    expect(mark).toMatch(/max-width\s*:\s*100%/);
    expect(mark).toMatch(/white-space\s*:\s*normal/);
    // keep-all: a name that fits the column moves whole to the
    // next line instead of breaking at the leftover width.
    expect(mark).toMatch(/word-break\s*:\s*keep-all/);
    expect(mark).toMatch(/overflow-wrap\s*:\s*anywhere/);
    // Elsewhere the name keeps its one line.
    expect(body(/^\.name-mark\s*\{([^}]*)\}/m)).toMatch(/white-space\s*:\s*nowrap/);
  });

  it("keeps a read-only line's name whole beside long words, and inside the cell", () => {
    const item = body(/\.rows-table\.cols-fixed \.entry-line > \.name-mark\s*\{([^}]*)\}/);
    expect(item).toMatch(/flex\s*:\s*none/);
    expect(item).toMatch(/max-width\s*:\s*calc\(100% - /);
    expect(
      body(
        /\.entry-line\.entry-narrow:has\(> \.name-mark, > s > \.name-mark\),\s*\.rows-table\.cols-fixed \.entry-line:has\(> \.entry-badge \+ \.name-mark\)\s*\{([^}]*)\}/,
      ),
    ).toMatch(/display\s*:\s*block/);
  });

  it("lets a named title drop under its time only in a fixed table", () => {
    expect(body(/\.rows-table\.cols-fixed \.entry-timed:has\(\.name-mark\)\s*\{([^}]*)\}/)).toMatch(
      /flex-wrap\s*:\s*wrap/,
    );
    expect(body(/^\.entry-timed\s*\{([^}]*)\}/m)).toMatch(/flex-wrap\s*:\s*nowrap/);
  });
});

// Issue #239: the settings screens' readability — the text
// stands at 15px with 20px screen headings and no 12px words
// left in the settings rules, the fields share one look, a
// short column never folds, and the view form's save bar is
// held at the form's foot. jsdom computes no layout, so —
// like the checks above — this reads the stylesheet itself;
// the browser check in the PR measures the rendered sizes.
describe("the settings screens' readability (Issue #239)", () => {
  const ruleBody = (selector: RegExp): string => {
    const rule = selector.exec(themeCss);
    expect(rule).not.toBeNull();
    return rule?.[1] ?? "";
  };

  it("stands the settings text at 15px and the screen headings at 28px", () => {
    expect(ruleBody(/\.settings-page\s*\{([^}]*)\}/)).toMatch(/font-size\s*:\s*15px/);
    // Issue #249, point 5: the screen headings take the
    // mockup's larger size (28px) over #239's 20px.
    expect(ruleBody(/\.settings-screen h2\s*\{([^}]*)\}/)).toMatch(/font-size\s*:\s*28px/);
    expect(ruleBody(/\.settings-table\s*\{([^}]*)\}/)).toMatch(/font-size\s*:\s*15px/);
  });

  it("leaves no 12px words in the settings' small-print rules", () => {
    for (const selector of [
      /\.settings-index-group\s*\{([^}]*)\}/,
      /\.settings-checks legend\s*\{([^}]*)\}/,
      /\.sx-stat-label\s*\{([^}]*)\}/,
      /\.settings-delete-note\s*\{([^}]*)\}/,
      /\.settings-search-note\s*\{([^}]*)\}/,
    ]) {
      expect(ruleBody(selector)).toMatch(/font-size\s*:\s*13px/);
    }
  });

  it("gives the settings fields one look, 36px tall", () => {
    expect(themeCss).toContain('.settings-page input:not([type="checkbox"]):not([type="radio"])');
    expect(ruleBody(/\.settings-page textarea\s*\{([^}]*)\}/)).toMatch(/min-height\s*:\s*36px/);
  });

  it("keeps a short column from folding", () => {
    expect(ruleBody(/\.settings-table th\s*\{([^}]*)\}/)).toContain("white-space: nowrap");
    expect(ruleBody(/\.settings-table td\.settings-nowrap\s*\{([^}]*)\}/)).toContain(
      "white-space: nowrap",
    );
  });

  it("holds the view form's save bar at the form's foot", () => {
    const bar = ruleBody(/\.settings-save-bar\s*\{([^}]*)\}/);
    expect(bar).toContain("position: sticky");
    expect(bar).toMatch(/bottom\s*:/);
  });

  it("keeps the save bar inside the form, never hanging below it", () => {
    expect(ruleBody(/\.settings-save-bar\s*\{([^}]*)\}/)).toMatch(/bottom\s*:\s*0\s*;/);
  });

  it("keeps the editor's foot inside the panel, never hanging below it", () => {
    const foot = ruleBody(/\.settings-editor-foot\s*\{([^}]*)\}/);
    expect(foot).toMatch(/bottom\s*:\s*0\s*;/);
    expect(foot).toMatch(/margin\s*:\s*auto -12px 0\s*;/);
  });

  it("gives the clock picker's small words and the cell notice the settings label size", () => {
    const small = ruleBody(
      /\.settings-page \.clock-picker-label,\s*\.settings-page \.clock-picker-row button,\s*\.settings-page \.clock-dial-foot button,\s*\.settings-page \.cell-notice\s*\{([^}]*)\}/,
    );
    expect(small).toMatch(/font-size\s*:\s*13px/);
  });
});

// Issue #240: a column that asks for it stands a daily item's
// parts one per line (.seg-line in cellText.tsx). The line is
// a block, so the parts stack; the stylesheet check is the
// shape of the rule, as above — the browser check in the PR
// reads the stacked lines themselves.
describe("one part per line (Issue #240)", () => {
  it("stands each part on its own line", () => {
    const line = /^\.seg-line\s*\{([^}]*)\}/m.exec(themeCss);
    expect(line).not.toBeNull();
    expect(line?.[1]).toMatch(/display\s*:\s*block/);
  });

  it("keeps a short line whole, so an automatic column grows to fit it", () => {
    // The review's must-fix: .seg-line was a plain block, so
    // an automatic table shrank the column until the line
    // broke inside itself — "1～3年" and "14:30" on separate
    // lines. A short line now takes the one-line stand of a
    // joined part (.seg), so the column grows to the line's
    // width; a long line (.seg-line-long) gives the stand up,
    // and a fixed table takes it from a short line too, as
    // it does from the parts — whole while it fits, breaking
    // inside only when wider than the column.
    const line = /^\.seg-line\s*\{([^}]*)\}/m.exec(themeCss);
    expect(line).not.toBeNull();
    expect(line?.[1]).toMatch(/white-space\s*:\s*nowrap/);
    const long = /^\.seg-line-long\s*\{([^}]*)\}/m.exec(themeCss);
    expect(long).not.toBeNull();
    expect(long?.[1]).toMatch(/display\s*:\s*block/);
    expect(long?.[1]).not.toMatch(/white-space\s*:\s*nowrap/);
    const fixed = /\.rows-table\.cols-fixed \.seg-line\s*\{([^}]*)\}/.exec(themeCss);
    expect(fixed).not.toBeNull();
    expect(fixed?.[1]).toMatch(/white-space\s*:\s*normal/);
  });
});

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
    expect(strip?.[1]).toContain("font-size: var(--table-compact, 11px)");
    expect(strip?.[1]).toMatch(/line-height\s*:\s*1\s*;/);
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
describe("a narrow column's editor (Issue #241 re-review)", () => {
  it("keeps the narrow padding on the active narrow cell", () => {
    const active = /\.rows-table td\.col-narrow\.cell-active\s*\{([^}]*)\}/.exec(themeCss);
    expect(active).not.toBeNull();
    expect(active?.[1]).toContain("padding-left: 3px");
    expect(active?.[1]).toContain("padding-right: 3px");
    expect(active?.[1]).not.toContain("10px");
  });

  it("floats the narrow cell's daily editor as a card wide enough to read", () => {
    const editor = /\n\.daily-cell\s*\{([^}]*)\}/.exec(themeCss);
    expect(editor).not.toBeNull();
    expect(editor?.[1]).toContain("position: fixed");
    expect(editor?.[1]).toContain("width: min(460px, calc(100vw - 16px))");
    expect(editor?.[1]).toContain("max-height: calc(100dvh - 16px)");
    expect(editor?.[1]).toContain("background: var(--surface)");
  });
});

// The clock dial is portaled to the page root, so only its
// z-index decides whether it stands in front of the editor that
// opened it. jsdom paints nothing, so this reads the stylesheet;
// the browser check looks at the screen itself.
describe("the floating clock dial's stacking (Issue #351)", () => {
  const zIndexOf = (selector: string) => {
    const escaped = selector.replace(/[.]/g, "\\.");
    const rule = new RegExp(`\\n${escaped}\\s*\\{([^}]*)\\}`).exec(themeCss);
    const value = /z-index:\s*(\d+)/.exec(rule?.[1] ?? "");
    if (!value) throw new Error(`no z-index found for ${selector}`);
    return Number(value[1]);
  };

  it("stands above every editor that opens it, and under the drag ghost", () => {
    const dial = zIndexOf(".cell-clock-overlay,\n.clock-picker-overlay");
    for (const editor of [".daily-cell", ".duty-panel-overlay", ".quick-popover"]) {
      expect(dial).toBeGreaterThan(zIndexOf(editor));
    }
    expect(dial).toBeLessThan(zIndexOf(".drag-ghost"));
  });
});
