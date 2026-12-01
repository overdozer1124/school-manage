import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadScheduleEnvFile } from "../src/loadEnv.js";

// Production env file loading (Issue #155): the entry point reads
// the canonical env file itself, because PM2 has no working
// env_file support. These tests pin the three properties the
// production startup relies on: values in the file reach
// process.env, values already in the environment are never
// overridden, and a missing file is a no-op (every development and
// test machine).
describe("loadScheduleEnvFile", () => {
  const dirs: string[] = [];
  const savedOverride = process.env.SCHEDULE_ENV_FILE;
  const probe = "SCHEDULE_LOAD_ENV_TEST_PROBE";

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    if (savedOverride === undefined) {
      delete process.env.SCHEDULE_ENV_FILE;
    } else {
      process.env.SCHEDULE_ENV_FILE = savedOverride;
    }
    delete process.env[probe];
  });

  function writeEnvFile(contents: string): string {
    const dir = mkdtempSync(join(tmpdir(), "schedule-load-env-"));
    dirs.push(dir);
    const file = join(dir, "schedule.env");
    writeFileSync(file, contents);
    return file;
  }

  it("loads values from the file named by SCHEDULE_ENV_FILE", () => {
    process.env.SCHEDULE_ENV_FILE = writeEnvFile(`${probe}=from-file\n`);
    loadScheduleEnvFile();
    expect(process.env[probe]).toBe("from-file");
  });

  it("never overrides a value already in the environment", () => {
    process.env[probe] = "from-environment";
    process.env.SCHEDULE_ENV_FILE = writeEnvFile(`${probe}=from-file\n`);
    loadScheduleEnvFile();
    expect(process.env[probe]).toBe("from-environment");
  });

  it("does nothing when the file does not exist", () => {
    process.env.SCHEDULE_ENV_FILE = join(tmpdir(), "no-such-schedule-env-file.env");
    expect(() => loadScheduleEnvFile()).not.toThrow();
    expect(process.env[probe]).toBeUndefined();
  });
});
