import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthContext, Role } from "@school-manage/platform-client";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDefinitionActions } from "../src/definitions/actions.js";
import { createDailyValueActions } from "../src/dailyValues/actions.js";
import { createBadgeActions } from "../src/badges/actions.js";
import type {
  PlatformApiClient,
  PlatformApiMethod,
  PlatformApiResult,
} from "../src/platformClient.js";

// Entry badges (Issue #251), the schedule side: the school's
// badge definitions live in this product's settings （論点6),
// seeded once with 「確認」「重要！」; a daily value wears a badge
// by id, under the same keep-when-omitted rule as its text
// style; the usage count and the delete reach into the platform
// by the cookie relay, and a platform refusal stops the delete
// with nothing changed. Runs only when SCHEDULE_DATABASE_URL
// is set (vitest.config.ts points it at the test database).
const url = process.env.SCHEDULE_DATABASE_URL;

const COOKIE = "platform_session=test-cookie";

function auth(schoolId: string, role: Role, userId = `user-${schoolId}`): AuthContext {
  return {
    userId,
    schoolId,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId: null,
    schoolType: null,
  };
}

/** The platform half of the badge counts, as a stand-in client:
 *  two events and three absences wear whatever is asked about,
 *  and the clear answers the same — unless `refuse` is set,
 *  when every call answers 403, as the platform does for a
 *  caller who is not a school admin there. */
class FakePlatformClient implements PlatformApiClient {
  paths: string[] = [];
  cookies: string[] = [];
  refuse = false;

  requestJson(
    _method: PlatformApiMethod,
    path: string,
    cookie: string,
  ): Promise<PlatformApiResult> {
    this.paths.push(path);
    this.cookies.push(cookie);
    if (this.refuse) {
      return Promise.resolve({ status: 403, body: { error: "権限がありません" } });
    }
    return Promise.resolve({ status: 200, body: { events: 2, absences: 3 } });
  }

  getJson(path: string, cookie: string): Promise<PlatformApiResult> {
    return this.requestJson("GET", path, cookie);
  }
}

const A = "school-a";
const DATE = "2027-04-10";

describe.skipIf(!url)("schedule badges (Issue #251)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let platform: FakePlatformClient;
  let badges: ReturnType<typeof createBadgeActions>;
  let definitions: ReturnType<typeof createDefinitionActions>;
  let dailyValues: ReturnType<typeof createDailyValueActions>;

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

    platform = new FakePlatformClient();
    badges = createBadgeActions(db, platform);
    definitions = createDefinitionActions(db);
    dailyValues = createDailyValueActions(db);

    await definitions.upsertItemDefinition.run(auth(A, "Admin"), {
      id: "item-lunch",
      key: "lunch",
      name: "給食",
      valueType: "symbol",
      granularity: "day",
      defaultVisibility: "family",
      options: [
        { id: "opt-lunch-yes", code: "yes", label: "○" },
        { id: "opt-lunch-no", code: "no", label: "×" },
      ],
    });
  });

  afterAll(async () => {
    await queryClient.end();
  });

  it("seeds the two shipped words on first read, and only once", async () => {
    const set = await definitions.getDefinitions.run(auth(A, "Viewer"), {});
    expect(set.badges?.map((b) => [b.id, b.label, b.color, b.sort])).toEqual([
      ["badge-confirm", "確認", "blue", 1],
      ["badge-important", "重要！", "red", 2],
    ]);
    const again = await definitions.getDefinitions.run(auth(A, "Viewer"), {});
    expect(again.badges).toHaveLength(2);
  });

  it("lets an Admin register, restyle and reorder words; an Editor may not", async () => {
    const adminA = auth(A, "Admin");
    const created = await badges.upsertBadgeDefinition.run(adminA, {
      id: "badge-check",
      label: "要確認",
      color: "orange",
      sort: 3,
      cookie: COOKIE,
    });
    expect(created.label).toBe("要確認");

    const restyled = await badges.upsertBadgeDefinition.run(adminA, {
      id: "badge-check",
      label: "要確認",
      color: "purple",
      sort: 1,
      cookie: COOKIE,
    });
    expect(restyled.color).toBe("purple");
    expect(restyled.sort).toBe(1);

    await expect(
      badges.upsertBadgeDefinition.run(auth(A, "Editor"), {
        id: "badge-nope",
        label: "だめ",
        color: "red",
        sort: 9,
        cookie: COOKIE,
      }),
    ).rejects.toThrow();

    await expect(
      badges.upsertBadgeDefinition.run(adminA, {
        id: "badge-bad-color",
        label: "色なし",
        color: "magenta",
        sort: 9,
        cookie: COOKIE,
      }),
    ).rejects.toThrow();
  });

  it("stores a daily value's badge, keeps it when a write sends none, and clears it on null", async () => {
    const editor = auth(A, "Editor");
    const row = await dailyValues.setDailyValue.run(editor, {
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "yes",
      badgeId: "badge-important",
    });
    expect(row.badgeId).toBe("badge-important");

    const kept = await dailyValues.setDailyValue.run(editor, {
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "no",
    });
    expect(kept.id).toBe(row.id);
    expect(kept.badgeId).toBe("badge-important");

    const cleared = await dailyValues.setDailyValue.run(editor, {
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "yes",
      badgeId: null,
    });
    expect(cleared.badgeId).toBeNull();
  });

  it("refuses a badge id that names no definition of the school", async () => {
    await expect(
      dailyValues.setDailyValue.run(auth(A, "Editor"), {
        date: DATE,
        itemDefinitionId: "item-lunch",
        value: "yes",
        badgeId: "badge-not-registered",
      }),
    ).rejects.toThrow();
  });

  it("counts usage across the daily values here and the platform's entries", async () => {
    const editor = auth(A, "Editor");
    await dailyValues.setDailyValue.run(editor, {
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "yes",
      badgeId: "badge-confirm",
    });
    const usage = await badges.getBadgeUsage.run(auth(A, "Admin"), {
      id: "badge-confirm",
      cookie: COOKIE,
    });
    expect(usage.dailyValues).toBe(1);
    expect(usage.events).toBe(2);
    expect(usage.absences).toBe(3);
    expect(usage.total).toBe(6);
    expect(platform.paths.some((p) => p.includes("badge-usage"))).toBe(true);
  });

  it("deleting a badge takes it off the daily values and drops the definition", async () => {
    const result = await badges.deleteBadgeDefinition.run(auth(A, "Admin"), {
      id: "badge-confirm",
      cookie: COOKIE,
    });
    expect(result.deleted).toBe(true);
    expect(result.dailyValuesCleared).toBe(1);
    expect(result.eventsCleared).toBe(2);
    expect(result.absencesCleared).toBe(3);
    expect(platform.paths.some((p) => p.includes("badges/clear"))).toBe(true);

    const rows = await dailyValues.getDailyValues.run(auth(A, "Viewer"), {
      from: DATE,
      to: DATE,
    });
    expect(rows.find((r) => r.itemDefinitionId === "item-lunch")?.badgeId).toBeNull();

    const set = await definitions.getDefinitions.run(auth(A, "Viewer"), {});
    expect(set.badges?.map((b) => b.id)).not.toContain("badge-confirm");
  });

  it("a platform refusal stops the delete with nothing changed", async () => {
    const editor = auth(A, "Editor");
    await dailyValues.setDailyValue.run(editor, {
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "no",
      badgeId: "badge-important",
    });
    platform.refuse = true;
    try {
      await expect(
        badges.deleteBadgeDefinition.run(auth(A, "Admin"), {
          id: "badge-important",
          cookie: COOKIE,
        }),
      ).rejects.toThrow();
    } finally {
      platform.refuse = false;
    }
    const set = await definitions.getDefinitions.run(auth(A, "Viewer"), {});
    expect(set.badges?.map((b) => b.id)).toContain("badge-important");
    const rows = await dailyValues.getDailyValues.run(auth(A, "Viewer"), {
      from: DATE,
      to: DATE,
    });
    expect(rows.find((r) => r.itemDefinitionId === "item-lunch")?.badgeId).toBe("badge-important");
  });

  it("deleting every word does not bring the seeds back", async () => {
    for (const id of ["badge-important", "badge-check"]) {
      await badges.deleteBadgeDefinition.run(auth(A, "Admin"), { id, cookie: COOKIE });
    }
    const set = await definitions.getDefinitions.run(auth(A, "Viewer"), {});
    expect(set.badges).toEqual([]);
  });
});
