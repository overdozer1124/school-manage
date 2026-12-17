import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AuthContext, type Role } from "@school-manage/platform-client";
import { defaultLeaveSubdivisions, type SchoolType } from "@school-manage/calendar-types";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import * as standardStore from "../src/db/standardSetup.js";
import { createDefinitionActions } from "../src/definitions/actions.js";
import { createRangeActions } from "../src/range/actions.js";
import { createStandardSetupActions } from "../src/standardSetup.js";
import { createViewActions } from "../src/views/actions.js";
import { createPlatformApiClient } from "../src/platformClient.js";
import { runSetupStandard } from "../src/setup/setupStandard.js";

// Standard-setup tests (Issue #159): the automatic application at
// getBootstrap, the explicit action, and the operator command.
// The platform is a fake with state: the masters and subdivisions
// the setup creates land in it, so a test can watch the platform
// half happen (and not happen twice). The command test drives
// the schedule half from a school id and a school type — the
// shape of the platform's setup:school-masters output — and never
// touches the platform database; the command path's platform
// half is covered by the platform's own integration tests.
const url = process.env.SCHEDULE_DATABASE_URL;

const COOKIE = "platform_session=test-token";

type Record_ = Record<string, unknown>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

class FakePlatform {
  masters: Record<string, Record_[]> = { staff: [], grades: [], "day-patterns": [] };
  subdivisions: Record_[] = [];
  masterCreates = 0;

  fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw = String(input).replace("http://platform.test", "");
    const [path] = raw.split("?");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record_) : null;
    return Promise.resolve(this.route(method, path as string, body));
  };

  private route(method: string, path: string, body: Record_ | null): Response {
    if (method === "GET" && path === "/platform/api/v1/auth/me") {
      return jsonResponse(200, {
        user: { id: "user-1", name: "先生", email: "a@example.test" },
        school: { schoolId: "school-x", name: "テスト学校", slug: "test" },
        schools: [],
        teacherId: null,
        roles: [{ product: "schedule", role: "Admin" }],
      });
    }
    const masters = /^\/platform\/api\/v1\/masters\/(.+)$/.exec(path);
    if (masters) {
      const segment = masters[1] as string;
      if (method === "GET") return jsonResponse(200, { items: this.masters[segment] ?? [] });
      if (method === "POST" && body) {
        this.masterCreates += 1;
        const record = { ...body, revision: 1, updatedBy: "user-1", updatedVia: "schedule" };
        (this.masters[segment] ??= []).push(record);
        return jsonResponse(201, record);
      }
    }
    if (path === "/platform/api/v1/calendar/absence-subdivisions") {
      if (method === "GET") return jsonResponse(200, { items: this.subdivisions });
      if (method === "POST" && path.endsWith("apply-defaults")) {
        return jsonResponse(200, { items: this.subdivisions });
      }
    }
    if (
      method === "POST" &&
      path === "/platform/api/v1/calendar/absence-subdivisions/apply-defaults"
    ) {
      const have = new Set(this.subdivisions.map((s) => `${s.code}/${s.key}`));
      for (const def of defaultLeaveSubdivisions) {
        if (have.has(`${def.code}/${def.key}`)) continue;
        this.subdivisions.push({
          id: `default-${def.code}-${def.key}`,
          code: def.code,
          key: def.key,
          label: def.label,
          sort: 0,
          revision: 1,
          updatedBy: "user-1",
          updatedVia: "platform",
        });
      }
      return jsonResponse(201, { items: this.subdivisions });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/earliest") {
      return jsonResponse(200, { earliest: null });
    }
    if (method === "GET" && path.startsWith("/platform/api/v1/calendar/")) {
      return jsonResponse(200, { items: [] });
    }
    return jsonResponse(404, { error: "見つかりません" });
  }
}

function auth(schoolId: string, schoolType: SchoolType | null, role: Role = "Admin"): AuthContext {
  return {
    userId: `user-${schoolId}`,
    schoolId,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId: null,
    schoolType,
  };
}

interface BootstrapLike {
  views: {
    id: string;
    name: string;
    layout?: string;
    audience?: string;
    columns: {
      sourceKind: string;
      itemDefinitionId: string | null;
      dutyDefinitionId: string | null;
      targetGroupId: string | null;
    }[];
  }[];
  itemDefinitions: { id: string; key: string; name: string; defaultVisibility?: string }[];
  targetGroups: { id: string; key: string; targets: { name: string }[] }[];
  masters: { grades: Record_[]; dayPatterns: Record_[] };
  absenceSubdivisions: Record_[];
}

/** A view's columns as item keys (events for the category column, duty for the duty column). */
function columnKeys(bootstrap: BootstrapLike, viewName: string): string[] {
  const view = bootstrap.views.find((v) => v.name === viewName);
  if (!view) throw new Error(`view not found: ${viewName}`);
  const keyById = new Map(bootstrap.itemDefinitions.map((i) => [i.id, i.key]));
  return view.columns.map((c) =>
    c.sourceKind === "event_category"
      ? "events"
      : c.sourceKind === "duty"
        ? "duty"
        : (keyById.get(c.itemDefinitionId as string) ?? "?"),
  );
}

describe.skipIf(!url)("schedule standard setup (Issue #159)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let defs: ReturnType<typeof createDefinitionActions>;
  let views: ReturnType<typeof createViewActions>;

  /** Actions over a fresh fake platform: each test's school
   *  starts with an empty platform, as a new school would. */
  function wire(fake: FakePlatform) {
    const client = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: fake.fetch,
    });
    return {
      range: createRangeActions(db, client),
      standard: createStandardSetupActions(db, client),
    };
  }

  async function auditRows(schoolId: string): Promise<{ action: string; summary: string }[]> {
    const rows = await queryClient<{ action: string; summary: string }[]>`
      select action, summary from audit_log where school_id = ${schoolId}`;
    return rows;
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

    defs = createDefinitionActions(db);
    views = createViewActions(db);
  });

  afterAll(async () => {
    await queryClient.end();
  });

  it("sets up an empty elementary school at first open, staff month table first", async () => {
    const { range } = wire(new FakePlatform());
    const a = auth("school-elem", "elementary");
    const bootstrap = (await range.getBootstrap.run(a, { cookie: COOKIE })) as BootstrapLike;
    // 職員用月表 first (the opening view); the rest follow the
    // store's name order, as getViews has always returned them.
    expect(bootstrap.views.map((v) => v.name)).toEqual([
      "職員用月表",
      "保護者用月表",
      "生徒用月表",
      "職員用カレンダー",
      "職員用年間表",
      "職員用週表（2週間）",
    ]);
    expect(columnKeys(bootstrap, "職員用月表")).toEqual([
      "events",
      "lunch",
      "dismissal",
      "bus",
      "cleaning",
      "duty",
      "deadline",
      "staff_movement",
      // Issue #217: the leave column stands right of 職員動静.
      "leave",
    ]);
    expect(columnKeys(bootstrap, "保護者用月表")).toEqual(["events", "lunch", "dismissal", "bus"]);
    // Issue #163 （判断1・2): the two family month tables share
    // the one family audience and the same columns — bus
    // included — and differ only in layout.
    expect(columnKeys(bootstrap, "生徒用月表")).toEqual(["events", "lunch", "dismissal", "bus"]);
    const guardianView = bootstrap.views.find((v) => v.name === "保護者用月表");
    const studentView = bootstrap.views.find((v) => v.name === "生徒用月表");
    expect(guardianView?.audience).toBe("family");
    expect(studentView?.audience).toBe("family");
    expect(guardianView?.layout).toBe("month_rows");
    expect(studentView?.layout).toBe("two_column");
    // The standard items carry the preset's family reach, so
    // their values render in both family tables as they are.
    const visibilityOf = (key: string) =>
      bootstrap.itemDefinitions.find((i) => i.key === key)?.defaultVisibility;
    expect(visibilityOf("lunch")).toBe("family");
    expect(visibilityOf("dismissal")).toBe("family");
    expect(visibilityOf("bus")).toBe("family");
    // The platform half: the type's grades and day patterns were
    // created through the API, and the subdivisions seeded.
    expect(bootstrap.masters.grades).toHaveLength(6);
    expect(bootstrap.masters.dayPatterns).toHaveLength(2);
    expect(bootstrap.absenceSubdivisions).toHaveLength(8);
    const audit = await auditRows("school-elem");
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe("standard_setup.apply");
    expect(JSON.parse(audit[0]?.summary ?? "{}").entry).toBe("auto");
  });

  it("sets up a junior-high school with the club table and the staff items", async () => {
    const { range } = wire(new FakePlatform());
    const a = auth("school-junior", "junior_high");
    const bootstrap = (await range.getBootstrap.run(a, { cookie: COOKIE })) as BootstrapLike;
    expect(bootstrap.views.map((v) => v.name)).toContain("部活動表");
    expect(bootstrap.views).toHaveLength(7);
    expect(columnKeys(bootstrap, "職員用月表")).toEqual([
      "events",
      "lunch",
      "club_day",
      "final_dismissal",
      "duty",
      "deadline",
      "staff_movement",
      "leave",
    ]);
    // Issue #163: the family tables share columns and audience.
    expect(columnKeys(bootstrap, "保護者用月表")).toEqual([
      "events",
      "lunch",
      "club_day",
      "final_dismissal",
    ]);
    expect(columnKeys(bootstrap, "生徒用月表")).toEqual([
      "events",
      "lunch",
      "club_day",
      "final_dismissal",
    ]);
    expect(bootstrap.views.find((v) => v.name === "生徒用月表")?.audience).toBe("family");
    expect(bootstrap.itemDefinitions.map((i) => i.key)).toContain("staff_movement");
    expect(bootstrap.itemDefinitions.map((i) => i.key)).toContain("deadline");
    // Issue #217: the leave item ships with the staff items.
    expect(bootstrap.itemDefinitions.map((i) => i.key)).toContain("leave");
    expect(bootstrap.masters.grades).toHaveLength(3);
  });

  it("sets up a compulsory-education school with the 課程 axis and a club column", async () => {
    const { range } = wire(new FakePlatform());
    const a = auth("school-comp", "compulsory");
    const bootstrap = (await range.getBootstrap.run(a, { cookie: COOKIE })) as BootstrapLike;
    expect(bootstrap.views).toHaveLength(6);
    expect(columnKeys(bootstrap, "職員用月表")).toEqual([
      "events",
      "lunch",
      "dismissal",
      "bus",
      "cleaning",
      "club_day",
      "duty",
      "deadline",
      "staff_movement",
      "leave",
    ]);
    // Issue #163: the family tables share columns and audience.
    expect(columnKeys(bootstrap, "保護者用月表")).toEqual(["events", "lunch", "dismissal", "bus"]);
    expect(columnKeys(bootstrap, "生徒用月表")).toEqual(["events", "lunch", "dismissal", "bus"]);
    expect(bootstrap.views.find((v) => v.name === "保護者用月表")?.audience).toBe("family");
    expect(bootstrap.views.find((v) => v.name === "生徒用月表")?.audience).toBe("family");
    const stage = bootstrap.targetGroups.find((g) => g.key === "stage");
    expect(stage?.targets.map((t) => t.name)).toEqual(["前期課程", "後期課程"]);
    expect(bootstrap.masters.grades).toHaveLength(9);
  });

  it("treats a school with no recorded type as elementary", async () => {
    const { range } = wire(new FakePlatform());
    const a = auth("school-null", null);
    const bootstrap = (await range.getBootstrap.run(a, { cookie: COOKIE })) as BootstrapLike;
    expect(bootstrap.views).toHaveLength(6);
    expect(bootstrap.views.map((v) => v.name)).not.toContain("部活動表");
    expect(bootstrap.itemDefinitions.map((i) => i.key)).toContain("bus");
  });

  it("applies nothing when the school already has one item or one view", async () => {
    const { range } = wire(new FakePlatform());
    const withItem = auth("school-has-item", "elementary");
    await defs.upsertItemDefinition.run(withItem, {
      id: "item-own",
      key: "own",
      name: "独自項目",
      valueType: "text",
      granularity: "day",
      defaultVisibility: "staff_only",
    });
    const b1 = (await range.getBootstrap.run(withItem, { cookie: COOKIE })) as BootstrapLike;
    expect(b1.views).toHaveLength(0);
    expect(b1.itemDefinitions).toHaveLength(1);

    const withView = auth("school-has-view", "elementary");
    await views.upsertViewDefinition.run(withView, {
      id: "view-own",
      name: "独自ビュー",
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
      columns: [],
    });
    const b2 = (await range.getBootstrap.run(withView, { cookie: COOKIE })) as BootstrapLike;
    expect(b2.views).toHaveLength(1);
    expect(b2.itemDefinitions).toHaveLength(0);
  });

  it("does not create masters the school already has", async () => {
    // A fresh fake whose masters are already in place, wired to a
    // second set of actions over the same database.
    const seeded = new FakePlatform();
    seeded.masters.grades = [{ id: "grade-x" }];
    seeded.masters["day-patterns"] = [{ id: "pattern-x" }];
    const seededRange = wire(seeded).range;
    const a = auth("school-has-masters", "elementary");
    const bootstrap = (await seededRange.getBootstrap.run(a, { cookie: COOKIE })) as BootstrapLike;
    expect(seeded.masterCreates).toBe(0);
    expect(bootstrap.views).toHaveLength(6);
    expect(bootstrap.masters.grades).toHaveLength(1);
  });

  it("is idempotent across two explicit applications", async () => {
    const { standard } = wire(new FakePlatform());
    const a = auth("school-twice", "junior_high");
    const first = await standard.applyStandardSetup.run(a, { cookie: COOKIE });
    const countsAfterFirst = await standardStore.countDefinitions(db, "school-twice");
    const second = await standard.applyStandardSetup.run(a, { cookie: COOKIE });
    const countsAfterSecond = await standardStore.countDefinitions(db, "school-twice");
    expect(first.insertedViews).toBe(7);
    expect(second.insertedViews).toBe(0);
    expect(second.insertedItemDefinitions).toBe(0);
    expect(countsAfterSecond).toEqual(countsAfterFirst);
  });

  it("does not double-apply when two screens open an empty school at once", async () => {
    const { range } = wire(new FakePlatform());
    const a = auth("school-concurrent", "elementary");
    const [b1, b2] = await Promise.all([
      range.getBootstrap.run(a, { cookie: COOKIE }) as Promise<BootstrapLike>,
      range.getBootstrap.run(a, { cookie: COOKIE }) as Promise<BootstrapLike>,
    ]);
    expect(b1.views).toHaveLength(6);
    expect(b2.views).toHaveLength(6);
    const counts = await standardStore.countDefinitions(db, "school-concurrent");
    expect(counts.views).toBe(6);
    const audit = await auditRows("school-concurrent");
    expect(audit).toHaveLength(1);
  });

  it("never overwrites a renamed or home-made definition on explicit application", async () => {
    const { range, standard } = wire(new FakePlatform());
    const a = auth("school-custom", "elementary");
    await standard.applyStandardSetup.run(a, { cookie: COOKIE });
    // Rename the standard lunch item and the staff month view,
    // and add one home-made item and view.
    await defs.upsertItemDefinition.run(a, {
      id: "item-lunch",
      key: "lunch",
      name: "給食（改名）",
      valueType: "symbol",
      granularity: "day",
      defaultVisibility: "family",
      options: [
        { id: "opt-lunch-yes", code: "yes", label: "○", sort: 1 },
        { id: "opt-lunch-no", code: "no", label: "×", sort: 2 },
      ],
    });
    await views.upsertViewDefinition.run(a, {
      id: "view-month-staff",
      name: "職員用月表（改名）",
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
      columns: [],
    });
    await defs.upsertItemDefinition.run(a, {
      id: "item-custom",
      key: "custom",
      name: "独自",
      valueType: "text",
      granularity: "day",
      defaultVisibility: "staff_only",
    });
    const result = await standard.applyStandardSetup.run(a, { cookie: COOKIE });
    expect(result.insertedItemDefinitions).toBe(0);
    expect(result.insertedViews).toBe(0);
    const after = (await range.getBootstrap.run(a, { cookie: COOKIE })) as BootstrapLike;
    expect(after.itemDefinitions.find((i) => i.id === "item-lunch")?.name).toBe("給食（改名）");
    expect(after.views.find((v) => v.id === "view-month-staff")?.name).toBe("職員用月表（改名）");
    expect(after.itemDefinitions.map((i) => i.key)).toContain("custom");
  });

  it("keeps schools apart: applying to one school leaves the other empty", async () => {
    const { standard } = wire(new FakePlatform());
    const a = auth("school-iso-a", "elementary");
    await standard.applyStandardSetup.run(a, { cookie: COOKIE });
    const countsB = await standardStore.countDefinitions(db, "school-iso-b");
    expect(countsB).toEqual({ items: 0, views: 0 });
  });

  describe("the operator command", () => {
    it("applies from a school id and type, and a second run inserts nothing", async () => {
      const first = await runSetupStandard(db, "school-cli", "junior_high");
      expect(first.schoolId).toBe("school-cli");
      expect(first.schoolType).toBe("junior_high");
      expect(first.summary.insertedViews).toBe(7);

      const second = await runSetupStandard(db, "school-cli", "junior_high");
      expect(second.summary.insertedViews).toBe(0);
      expect(second.summary.insertedItemDefinitions).toBe(0);
      const counts = await standardStore.countDefinitions(db, "school-cli");
      expect(counts.views).toBe(7);
    });

    it("refuses an unknown school type and a missing school id", async () => {
      await expect(runSetupStandard(db, "school-cli-bad", "high_school")).rejects.toThrow(/校種/);
      await expect(runSetupStandard(db, "", "elementary")).rejects.toThrow(/--school-id/);
      const counts = await standardStore.countDefinitions(db, "school-cli-bad");
      expect(counts).toEqual({ items: 0, views: 0 });
    });
  });
});
