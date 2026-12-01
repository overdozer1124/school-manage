import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLagMonitor } from "../src/alerts/lag.js";
import type { Mailer, MailMessage } from "../src/alerts/mail.js";
import { appendChange } from "../src/db/changes.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { productEntitlements, schools } from "../src/db/schema.js";
import { createWebhookStore, type WebhookStore } from "../src/db/webhooks.js";

// Delivery-lag alerts (Issue #135): with a change left undelivered
// past the threshold, the monitor tells the operator once; while
// the lag lasts it stays quiet; once delivery catches up the alert
// stops, and a later lag is told again. Changes for schools the
// product does not serve never count as a lag. Runs only when
// PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const B = "school-b";
const actor = { userId: "person-1", via: "platform" } as const;

describe.skipIf(!url)("delivery lag alerts", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let store: WebhookStore;
  const sent: MailMessage[] = [];
  let mailFails = false;
  const mailer: Mailer = {
    async send(message) {
      if (mailFails) throw new Error("smtp down");
      sent.push(message);
    },
  };
  let now = new Date();
  const monitor = () =>
    createLagMonitor({
      store,
      products: ["schedule", "timetable"],
      mailer,
      config: { thresholdMs: 30 * 60_000, intervalMs: 60_000 },
      now: () => now,
    });

  async function recordChange(schoolId: string, entityId: string): Promise<void> {
    await db.transaction((tx) =>
      appendChange(tx, {
        schoolId,
        kind: "day_pattern",
        entityId,
        revision: 1,
        op: "upsert",
        actor,
      }),
    );
  }

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created = createDb(url);
    db = created.db;
    queryClient = created.queryClient;
    await runMigrations(db);

    await db.insert(schools).values([
      { schoolId: A, slug: "school-a", name: "A校" },
      { schoolId: B, slug: "school-b", name: "B校" },
    ]);
    // A is entitled to schedule only; B is entitled to nothing, so
    // B's changes must never count as a lag for either product.
    await db.insert(productEntitlements).values([
      {
        id: "ent-a-schedule",
        schoolId: A,
        product: "schedule",
        plan: "standard",
        status: "active",
        startsOn: "2020-01-01",
        endsOn: null,
      },
    ]);
    store = createWebhookStore(db);
    await store.ensureDestination("schedule");
    await store.ensureDestination("timetable");
    now = new Date();
  });

  afterAll(async () => {
    await queryClient.end();
  });

  it("tells the operator once when delivery falls behind, and again for a new lag", async () => {
    const check = monitor();
    await recordChange(A, "pattern-1");
    // Fresh: nothing is old enough to be a lag yet.
    await check.checkOnce();
    expect(sent).toHaveLength(0);
    const lag = await store.getLag("schedule", now);
    expect(lag?.pendingCount).toBe(1);
    expect(lag?.oldestPendingAt).not.toBeNull();

    // Past the threshold: one alert, carrying no school data.
    now = new Date(now.getTime() + 31 * 60_000);
    await check.checkOnce();
    expect(sent).toHaveLength(1);
    const message = sent[0] as MailMessage;
    expect(message.subject).toContain("schedule");
    expect(message.text).toContain("配送を待っている変更: 1 件");
    expect(message.text).not.toContain(A);
    expect(message.text).not.toContain("A校");

    // Still lagging: the alert is not repeated.
    await check.checkOnce();
    expect(sent).toHaveLength(1);

    // Delivery catches up: no further alert, and the episode ends.
    const outcome = await store.runDelivery("schedule", async () => null, now);
    expect(outcome.kind).toBe("delivered");
    await check.checkOnce();
    expect(sent).toHaveLength(1);
    expect((await store.getLag("schedule", now))?.pendingCount).toBe(0);

    // A new lag is a new episode: the operator is told again.
    await recordChange(A, "pattern-2");
    now = new Date(now.getTime() + 31 * 60_000);
    await check.checkOnce();
    expect(sent).toHaveLength(2);
  });

  it("never counts changes for schools the product does not serve", async () => {
    // Catch schedule up first (pattern-2 from the previous test is
    // still waiting), so the only waiting change is B's.
    await store.runDelivery("schedule", async () => null, now);
    const check = monitor();
    await recordChange(B, "pattern-b");
    now = new Date(now.getTime() + 60 * 60_000);
    await check.checkOnce();
    // B's change waits for nobody: B is entitled to nothing, and A
    // is not entitled to timetable. No new alert for either product.
    expect(sent.filter((m) => m.subject.includes("timetable"))).toHaveLength(0);
    expect(sent).toHaveLength(2);
    expect((await store.getLag("timetable", now))?.pendingCount).toBe(0);
    expect((await store.getLag("schedule", now))?.pendingCount).toBe(0);
  });

  it("a failed send neither throws nor marks the episode told", async () => {
    const check = monitor();
    mailFails = true;
    await recordChange(A, "pattern-3");
    now = new Date(now.getTime() + 31 * 60_000);
    await expect(check.checkOnce()).resolves.toBeUndefined();
    expect(sent).toHaveLength(2);
    // The mail route recovers: the next check tells the operator.
    mailFails = false;
    await check.checkOnce();
    expect(sent).toHaveLength(3);
  });
});
