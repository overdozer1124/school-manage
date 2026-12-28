import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");

// The icons (Issue #385): both clients are built the way the
// deployment builds them, and every icon a built page names must be
// a file of that build.
describe.each([
  { name: "platform", base: "/platform/login/", pages: ["index.html", "top.html", "choose.html"] },
  { name: "schedule", base: "./", pages: ["index.html"] },
])("the $name build's icons", ({ name, base, pages }) => {
  let outDir: string;

  beforeAll(async () => {
    outDir = mkdtempSync(path.join(tmpdir(), `${name}-icons-`));
    const cwd = path.join(root, name);
    await execFileAsync(
      process.execPath,
      [
        path.join(cwd, "node_modules/vite/bin/vite.js"),
        "build",
        "client",
        "--outDir",
        outDir,
        "--emptyOutDir",
      ],
      { cwd, env: { ...process.env, NODE_ENV: "production" }, timeout: 120_000 },
    );
  }, 180_000);

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true });
  });

  it.each(pages)("are named by %s and are in the build", (page) => {
    const html = readFileSync(path.join(outDir, page), "utf8");
    const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]*)"/g)].map(
      (match) => match[1] as string,
    );
    expect(hrefs).toEqual(
      ["favicon.ico", "favicon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"].map(
        (file) => base + file,
      ),
    );
    for (const href of hrefs) {
      expect(existsSync(path.join(outDir, href.slice(base.length)))).toBe(true);
    }
  });
});

describe("the icon files", () => {
  const read = (file: string) => readFileSync(path.join(root, "assets/favicon", file));

  it("draw the letter as an outline, so no font decides its shape", () => {
    const svg = read("favicon.svg").toString("utf8");
    expect(svg).not.toContain("<text");
    expect(svg).toContain("<path");
  });

  it.each([
    ["icon-16.png", 16],
    ["icon-32.png", 32],
    ["icon-48.png", 48],
    ["apple-touch-icon.png", 180],
    ["icon-192.png", 192],
    ["icon-512.png", 512],
  ])("%s is %i pixels square", (file, size) => {
    const png = read(file);
    expect(png.toString("latin1", 1, 4)).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  });

  it("favicon.ico holds 16, 32 and 48 pixels", () => {
    const ico = read("favicon.ico");
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16]);
    expect(sizes).toEqual([16, 32, 48]);
  });
});
