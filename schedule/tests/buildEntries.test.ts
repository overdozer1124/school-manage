import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Build-entry guard (follow-up to Issue #217): the production
// build bundles only the entry points listed in build:server.
// setupLeaveColumn.ts was added with a setup:leave-column:prod
// script (node dist/setup/setupLeaveColumn.js) but no build
// entry, so the production build silently produced no file for
// it and the :prod command could not run. These checks pin the
// invariant instead of the one file: every source under
// src/setup/ is a build:server entry, and every script that runs
// a file out of dist/ has that file's source among the entries.
const packageJsonUrl = new URL("../package.json", import.meta.url);
const setupDirUrl = new URL("../src/setup/", import.meta.url);

interface PackageJson {
  scripts: Record<string, string>;
}

function buildServerEntries(scripts: Record<string, string>): string[] {
  const command = scripts["build:server"];
  if (!command) throw new Error("build:server script is missing");
  return command.split(/\s+/).filter((token) => token.endsWith(".ts"));
}

describe("build:server entries", () => {
  const pkg = JSON.parse(readFileSync(packageJsonUrl, "utf8")) as PackageJson;
  const entries = buildServerEntries(pkg.scripts);

  it("bundles every operator command under src/setup/", () => {
    const setupSources = readdirSync(fileURLToPath(setupDirUrl))
      .filter((name) => name.endsWith(".ts"))
      .map((name) => `src/setup/${name}`)
      .sort();
    expect(setupSources.length).toBeGreaterThan(0);
    for (const source of setupSources) {
      expect(entries, `${source} is missing from build:server`).toContain(source);
    }
  });

  it("bundles the source of every script that runs a file from dist/", () => {
    for (const [name, command] of Object.entries(pkg.scripts)) {
      const match = /^node (dist\/.+\.js)$/.exec(command.trim());
      if (!match) continue;
      const source = `${match[1]!.replace(/^dist\//, "src/").replace(/\.js$/, ".ts")}`;
      expect(
        entries,
        `${name} runs ${match[1]} but ${source} is not a build:server entry`,
      ).toContain(source);
    }
  });
});
