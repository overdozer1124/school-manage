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
    expect(themeCss).toContain("--bg: #faf8f3");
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
