import type { Server } from "node:http";
import { afterAll, describe, expect, it } from "vitest";
import { createApp, type AppDeps } from "../src/app.js";

const servers: Server[] = [];

async function startApp(deps: AppDeps = {}): Promise<string> {
  const server = createApp(deps).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("server has no port");
  }
  return `http://127.0.0.1:${address.port}`;
}

afterAll(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

describe("GET /healthz", () => {
  it("answers ok without a database check", async () => {
    const baseUrl = await startApp();
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: "ok" });
  });

  it("answers ok when the database check passes (Issue #135)", async () => {
    const baseUrl = await startApp({ checkDatabase: async () => {} });
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: "ok" });
  });

  it("does not answer 200 when the database cannot be reached (Issue #135)", async () => {
    const baseUrl = await startApp({
      checkDatabase: async () => {
        throw new Error("connection refused");
      },
    });
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ status: "error" });
  });
});
