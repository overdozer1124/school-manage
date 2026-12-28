import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

// The login screens' delivery (Issue #129): the platform server
// serves the built platform/client under /platform/login, like
// the schedule server serves its screens. The path moved off
// /login with Issue #149: the timetable v4 uses a bare /login as
// its sign-in entry on the same domain, so the platform answers
// nothing there. No database is involved — a fixture directory
// stands in for the build output.
const INDEX_HTML = '<!doctype html><html lang="ja"><body>ログイン画面</body></html>\n';
const TOP_HTML = '<!doctype html><html lang="ja"><body>紹介ページ</body></html>\n';
const FAVICON = "icon bytes";
const APP_JS = "console.log('login');\n";

let fixtureDir: string;
let server: Server;
let baseUrl: string;
let bareServer: Server;
let bareBaseUrl: string;

async function listen(
  app: ReturnType<typeof createApp>,
): Promise<{ server: Server; baseUrl: string }> {
  const s = app.listen(0);
  await new Promise<void>((resolve) => s.once("listening", resolve));
  const address = s.address();
  if (!address || typeof address === "string") throw new Error("server has no port");
  return { server: s, baseUrl: `http://127.0.0.1:${address.port}` };
}

beforeAll(async () => {
  fixtureDir = mkdtempSync(path.join(tmpdir(), "login-client-"));
  writeFileSync(path.join(fixtureDir, "index.html"), INDEX_HTML);
  writeFileSync(path.join(fixtureDir, "top.html"), TOP_HTML);
  writeFileSync(path.join(fixtureDir, "favicon.ico"), FAVICON);
  mkdirSync(path.join(fixtureDir, "assets"));
  writeFileSync(path.join(fixtureDir, "assets", "app.js"), APP_JS);

  ({ server, baseUrl } = await listen(createApp({ loginClientDistDir: fixtureDir })));
  // An app whose build output does not exist (a checkout that never
  // built the client) leaves /platform/login unserved.
  ({ server: bareServer, baseUrl: bareBaseUrl } = await listen(
    createApp({ loginClientDistDir: path.join(fixtureDir, "missing") }),
  ));
});

afterAll(async () => {
  for (const s of [server, bareServer]) {
    await new Promise<void>((resolve, reject) => s.close((err) => (err ? reject(err) : resolve())));
  }
  rmSync(fixtureDir, { recursive: true, force: true });
});

it("serves the public privacy policy entry without redirecting", async () => {
  const response = await fetch(`${baseUrl}/platform/privacy-policy`, { redirect: "error" });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(INDEX_HTML);
});

it("serves the top page at / and nowhere else (Issue #366)", async () => {
  const response = await fetch(`${baseUrl}/`, { redirect: "error" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/html");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe(TOP_HTML);
  expect((await fetch(`${baseUrl}/anything`)).status).toBe(404);
  expect((await fetch(`${bareBaseUrl}/`)).status).toBe(404);
});

it("answers the browser's own request for /favicon.ico (Issue #385)", async () => {
  for (const url of [`${baseUrl}/favicon.ico`, `${baseUrl}/platform/login/favicon.ico`]) {
    const response = await fetch(url, { redirect: "error" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^image\//);
    expect(await response.text()).toBe(FAVICON);
  }
  expect((await fetch(`${bareBaseUrl}/favicon.ico`)).status).toBe(404);
});

describe("the login screens under /platform/login", () => {
  it("serves the entry page at /platform/login, query string included", async () => {
    // The Google callback returns to
    // /platform/login?code=…&state=…; the page itself must answer
    // there, not a redirect.
    for (const url of [
      `${baseUrl}/platform/login`,
      `${baseUrl}/platform/login?code=fake&state=fake`,
    ]) {
      const res = await fetch(url);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(INDEX_HTML);
    }
  });

  it("serves the built assets beside the entry page", async () => {
    const res = await fetch(`${baseUrl}/platform/login/assets/app.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(APP_JS);
  });

  it("answers an unknown path under /platform/login with the entry page", async () => {
    const res = await fetch(`${baseUrl}/platform/login/anything/at/all`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(INDEX_HTML);
  });

  it("answers nothing at /login (Issue #149: the timetable v4 owns it)", async () => {
    for (const url of [`${baseUrl}/login`, `${baseUrl}/login?code=fake&state=fake`]) {
      const res = await fetch(url);
      expect(res.status).toBe(404);
    }
  });

  it("leaves /platform/login unserved when the build output does not exist", async () => {
    const res = await fetch(`${bareBaseUrl}/platform/login`);
    expect(res.status).toBe(404);
  });
});
