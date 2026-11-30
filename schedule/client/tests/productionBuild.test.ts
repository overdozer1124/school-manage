import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

// The production build carries no development data (Issue #131):
// the screens' fixture adapter may answer only in a development
// build or a build made with VITE_SCHEDULE_DEV_ADAPTER=1, and a
// plain production build must not even contain the fixture module
// — the entry point loads it dynamically behind a guard the
// bundler folds away (see src/main.tsx). This check builds the
// real bundle the way `pnpm build:client` does and reads the
// emitted files for the fixture's own markers; the switch's logic
// itself is covered by devAdapter.test.ts.
// The suite's working directory is the schedule package (the
// package's test script runs it from there); the repository root
// is the other place a run can start from. The jsdom environment
// leaves import.meta.url unusable for file paths, so the package
// is found by the vite binary it must contain either way.
const scheduleDir = [process.cwd(), path.join(process.cwd(), "schedule")].find((dir) =>
  existsSync(path.join(dir, "node_modules", "vite", "bin", "vite.js")),
);
if (!scheduleDir) throw new Error("the schedule package directory was not found");
const viteCli = path.join(scheduleDir, "node_modules", "vite", "bin", "vite.js");

// Strings that exist only in the development adapter's fixtures
// (src/devAdapter.ts): the fixture school, its id and its user.
const FIXTURE_MARKERS = ["開発用小学校", "dev-school", "dev-user"];

describe("the production client build", () => {
  it("contains none of the development adapter's fixture data", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "schedule-prod-build-"));
    try {
      const env = { ...process.env };
      delete env.VITE_SCHEDULE_DEV_ADAPTER;
      // A test runner's environment names its own mode (vitest
      // sets NODE_ENV=test, which vite would read as a
      // non-production build); the check is about the build the
      // deployment makes, so the mode is named outright.
      env.NODE_ENV = "production";
      await execFileAsync(
        process.execPath,
        [viteCli, "build", "client", "--outDir", outDir, "--emptyOutDir"],
        { cwd: scheduleDir, env, timeout: 120_000 },
      );
      const emitted = readdirSync(outDir, { recursive: true })
        .map(String)
        .filter((name) => name.endsWith(".js") || name.endsWith(".html"));
      expect(emitted.length).toBeGreaterThan(0);
      const bundle = emitted
        .map((name) => readFileSync(path.join(outDir, name), "utf8"))
        .join("\n");
      // The real screens are in there (the check read the app's
      // own bundle, not an empty shell)…
      expect(bundle).toContain("行事予定");
      // …and none of the fixture data is.
      for (const marker of FIXTURE_MARKERS) {
        expect(bundle).not.toContain(marker);
      }
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 180_000);
});
