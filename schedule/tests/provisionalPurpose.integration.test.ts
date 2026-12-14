import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { upsertKindTemplate } from "../src/db/kindTemplates.js";
import { DEFAULT_KIND_TEMPLATES } from "../src/events/templates.js";
import { extractProvisionalPurpose } from "../src/db/provisionalPurpose.js";
import { runProvisionalPurpose } from "../src/setup/setupProvisionalPurpose.js";

// Operator command tests (Issue #200): the extraction rule as a
// pure function, and the migration itself against both databases
// — the school's kind templates in the schedule database decide
// which events are candidates; the events, their assignees and
// the outbox live in the platform database. The platform tables
// are built here in the platform schema's own shape (only the
// columns the command touches); the platform package's own tests
// cover the real schema end to end. Runs only when both test
// database URLs are set.
//
// The platform side runs against its own database, derived from
// the configured platform test database's name: this test drops
// and rebuilds the events tables in its fixture shape, and the
// platform package's suite — which may be running at the same
// time under a root-level parallel `pnpm test` — owns the real
// platform test database. The derived database is created here
// when the login role may create databases; where it may not, the
// database is provisioned next to the other test databases (the
// same pattern as the *_test databases themselves) and this test
// simply finds it.
const scheduleUrl = process.env.SCHEDULE_DATABASE_URL;
const platformBaseUrl = process.env.PLATFORM_TEST_DATABASE_URL ?? process.env.PLATFORM_DATABASE_URL;

async function platformCommandUrl(): Promise<string> {
  const base = new URL(platformBaseUrl as string);
  const dbName = `${base.pathname.replace(/^\//, "")}_purpose_cmd`;
  const admin = postgres(platformBaseUrl as string, { max: 1 });
  const exists = async () =>
    (await admin`select 1 from pg_database where datname = ${dbName}`).length > 0;
  if (!(await exists())) {
    try {
      await admin.unsafe(`create database "${dbName}"`);
    } catch {
      // A login role without CREATEDB: fall through to the
      // existence check — the database may have been provisioned.
      if (!(await exists())) throw new Error(`database ${dbName} does not exist`);
    }
  }
  await admin.end();
  base.pathname = `/${dbName}`;
  return base.toString();
}

const SCHOOL = "school-pp";

describe("extractProvisionalPurpose (Issue #200)", () => {
  it("reads the automatic title and a bare name as no purpose", () => {
    expect(extractProvisionalPurpose("山田太郎（出張）", "山田太郎", "出張")).toBeNull();
    expect(extractProvisionalPurpose("山田太郎", "山田太郎", "出張")).toBeNull();
    expect(extractProvisionalPurpose(" 山田太郎 （出張） ", "山田太郎", "出張")).toBeNull();
  });

  it("takes what follows the name and a separator", () => {
    expect(extractProvisionalPurpose("山田太郎 県教委研修", "山田太郎", "出張")).toBe("県教委研修");
    expect(extractProvisionalPurpose("山田太郎：県教委研修", "山田太郎", "出張")).toBe(
      "県教委研修",
    );
    expect(extractProvisionalPurpose("山田太郎／県教委研修", "山田太郎", "出張")).toBe(
      "県教委研修",
    );
    // A remainder that is only the kind label in brackets is the
    // automatic title in another dress: no purpose.
    expect(extractProvisionalPurpose("山田太郎 （出張）", "山田太郎", "出張")).toBeNull();
  });

  it("takes the whole title when it does not start with the name", () => {
    expect(extractProvisionalPurpose("県教委研修（山田太郎）", "山田太郎", "出張")).toBe(
      "県教委研修（山田太郎）",
    );
  });

  it("leaves a title that runs on from the name without a separator", () => {
    expect(extractProvisionalPurpose("山田太郎子", "山田太郎", "出張")).toBeNull();
  });
});

describe.skipIf(!scheduleUrl || !platformBaseUrl)("setup:provisional-purpose (Issue #200)", () => {
  let scheduleDb: Db;
  let platformDb: Db;
  let closeSchedule: () => Promise<void>;
  let closePlatform: () => Promise<void>;
  let raw: ReturnType<typeof postgres>;

  async function seedEvent(
    id: string,
    kindLabel: string,
    title: string,
    name: string | null,
    purpose: string | null = null,
  ): Promise<void> {
    await raw`
      insert into events (school_id, id, title, kind, kind_label, purpose,
        revision, updated_by, updated_via)
      values (${SCHOOL}, ${id}, ${title}, 'other', ${kindLabel}, ${purpose},
        1, 'person-admin', 'platform')
    `;
    if (name !== null) {
      await raw`
        insert into event_assignees (school_id, id, event_id, position, free_text_name)
        values (${SCHOOL}, ${`asg-${id}`}, ${id}, 0, ${name})
      `;
    }
  }

  async function purposeOf(id: string): Promise<string | null> {
    const rows = await raw`
      select purpose, revision, title from events where school_id = ${SCHOOL} and id = ${id}
    `;
    return (rows[0]?.purpose as string | null) ?? null;
  }

  beforeAll(async () => {
    const admin = postgres(scheduleUrl as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const schedule = createDb(scheduleUrl);
    scheduleDb = schedule.db;
    closeSchedule = () => schedule.queryClient.end();
    await runMigrations(scheduleDb);
    for (const template of DEFAULT_KIND_TEMPLATES) {
      await upsertKindTemplate(scheduleDb, SCHOOL, template);
    }

    const platformUrl = await platformCommandUrl();
    const platform = createDb(platformUrl);
    platformDb = platform.db;
    closePlatform = () => platform.queryClient.end();
    raw = postgres(platformUrl, { max: 1 });
    await raw.unsafe(`
      drop table if exists outbox, event_assignees, events, product_roles, memberships cascade;
      drop type if exists updated_via cascade;
      create type updated_via as enum ('platform', 'schedule', 'timetable');
      create table events (
        school_id text not null, id text not null, title text not null,
        kind text not null, kind_label text, purpose text,
        revision integer not null, updated_by text not null,
        updated_via updated_via not null,
        primary key (school_id, id)
      );
      create table event_assignees (
        school_id text not null, id text not null, event_id text not null,
        position integer not null, free_text_name text,
        primary key (school_id, id)
      );
      create table outbox (
        seq bigserial primary key, school_id text not null, kind text not null,
        entity_id text not null, revision integer not null, op text not null,
        occurred_at timestamptz not null default now(),
        actor_user_id text not null, actor_via updated_via not null
      );
      create table memberships (
        id text primary key, school_id text not null,
        person_id text not null, status text not null
      );
      create table product_roles (
        id text primary key, school_id text not null,
        membership_id text not null, product text not null, role text not null
      );
      insert into memberships (id, school_id, person_id, status)
        values ('mem-admin', '${SCHOOL}', 'person-admin', 'approved');
      insert into product_roles (id, school_id, membership_id, product, role)
        values ('role-admin', '${SCHOOL}', 'mem-admin', 'schedule', 'Admin');
    `);

    await seedEvent("ev-auto", "出張", "山田太郎（出張）", "山田太郎");
    await seedEvent("ev-spaced", "出張", "山田太郎 県教委研修", "山田太郎");
    await seedEvent("ev-other-start", "出張", "県教委研修（山田太郎）", "山田太郎");
    await seedEvent("ev-role", "出張", "生徒指導 市教委研修", "生徒指導");
    await seedEvent("ev-title-only", "出張", "生徒指導担当者部会", null);
    await seedEvent("ev-leave", "休暇", "山田太郎 年休", "山田太郎");
    await seedEvent("ev-done", "出張", "山田太郎 県教委研修", "山田太郎", "既にある件名");
  });

  afterAll(async () => {
    await raw?.end();
    await closeSchedule?.();
    await closePlatform?.();
  });

  it("a dry run lists what it would move and writes nothing", async () => {
    const result = await runProvisionalPurpose(scheduleDb, platformDb, SCHOOL, { dryRun: true });
    expect(result.examined).toBe(4);
    expect(result.items.map((i) => i.eventId).sort()).toEqual([
      "ev-other-start",
      "ev-role",
      "ev-spaced",
    ]);
    expect(result.items.find((i) => i.eventId === "ev-spaced")?.purpose).toBe("県教委研修");
    expect(result.items.find((i) => i.eventId === "ev-role")?.purpose).toBe("市教委研修");
    expect(await purposeOf("ev-spaced")).toBeNull();
    const outbox = await raw`select count(*)::int as n from outbox`;
    expect(outbox[0]?.n).toBe(0);
  });

  it("moves the purposes, keeps the titles, and is idempotent", async () => {
    const result = await runProvisionalPurpose(scheduleDb, platformDb, SCHOOL);
    expect(result.items).toHaveLength(3);
    expect(await purposeOf("ev-spaced")).toBe("県教委研修");
    expect(await purposeOf("ev-other-start")).toBe("県教委研修（山田太郎）");
    expect(await purposeOf("ev-role")).toBe("市教委研修");
    // Untouched: the automatic title, the title-only entry, the
    // leave entry, and the entry that already had a purpose.
    expect(await purposeOf("ev-auto")).toBeNull();
    expect(await purposeOf("ev-title-only")).toBeNull();
    expect(await purposeOf("ev-leave")).toBeNull();
    expect(await purposeOf("ev-done")).toBe("既にある件名");

    const rows = await raw`
      select title, revision, updated_via from events
      where school_id = ${SCHOOL} and id = 'ev-spaced'
    `;
    expect(rows[0]?.title).toBe("山田太郎 県教委研修");
    expect(rows[0]?.revision).toBe(2);
    expect(rows[0]?.updated_via).toBe("schedule");

    const outbox = await raw`
      select entity_id, kind, op, revision from outbox order by seq
    `;
    expect(outbox).toHaveLength(3);
    expect(outbox.map((r) => r.entity_id).sort()).toEqual([
      "ev-other-start",
      "ev-role",
      "ev-spaced",
    ]);
    expect(outbox.every((r) => r.kind === "event" && r.op === "upsert" && r.revision === 2)).toBe(
      true,
    );

    const again = await runProvisionalPurpose(scheduleDb, platformDb, SCHOOL);
    expect(again.items).toHaveLength(0);
    expect(again.examined).toBe(1);
  });
});
