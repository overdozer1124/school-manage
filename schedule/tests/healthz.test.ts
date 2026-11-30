import type { Server } from "node:http";
import { afterAll, describe, expect, it } from "vitest";
import { createApp, type ScheduleAppDeps } from "../src/app.js";

// The health check the external monitoring pings (8-3-3). With no
// database check wired it answers on its own; with one (the entry
// point's shape, Issue #135) it answers 503 while the database
// cannot be reached, so monitoring notices more than a stopped
// process.
const servers: Server[] = [];

async function startApp(deps?: ScheduleAppDeps): Promise<string> {
  const server = await new Promise<Server>((resolve) => {
    const s = createApp(deps).listen(0, () => resolve(s));
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no server address");
  return `http://127.0.0.1:${address.port}`;
}

/** The least deps that satisfy the app: the routes behind them are
 *  never called by these tests, only /healthz is. */
function depsWith(checkDatabase: () => Promise<void>): ScheduleAppDeps {
  return {
    auth: {
      verifyRequest: async () => {
        throw new Error("not used by the health check");
      },
    },
    createActions: () => ({}),
    checkDatabase,
  };
}

afterAll(() => {
  for (const server of servers) server.close();
});

describe("healthz", () => {
  it("answers ok", async () => {
    const baseUrl = await startApp();
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("answers ok when the database check passes (Issue #135)", async () => {
    const baseUrl = await startApp(depsWith(async () => {}));
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("does not answer 200 when the database cannot be reached (Issue #135)", async () => {
    const baseUrl = await startApp(
      depsWith(async () => {
        throw new Error("connection refused");
      }),
    );
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "error" });
  });
});
