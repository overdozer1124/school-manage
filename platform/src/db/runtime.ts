import { sql } from "drizzle-orm";
import {
  createAbsenceStore,
  createAbsenceSubdivisionStore,
  type AbsenceStore,
  type AbsenceSubdivisionStore,
} from "./absences.js";
import { createAttachmentStore, type AttachmentStore } from "./attachments.js";
import { createAuthStore, type AuthStore } from "./authStore.js";
import { createChangeStore, type ChangeStore } from "./changes.js";
import { createDb } from "./client.js";
import { createDayStore, createHolidayStore, type DayStore, type HolidayStore } from "./days.js";
import { createEventStore, type EventStore } from "./events.js";
import { createMasterStore, type MasterStore } from "./masters.js";
import { createMembershipAdminStore, type MembershipAdminStore } from "./membershipAdmin.js";
import { runMigrations } from "./migrate.js";
import {
  migrateTimetableUsers,
  setupPlatformAdmin,
  setupRegisterSchool,
  setupSchool,
  setupSchoolMasters,
  setupSchoolType,
  SetupError,
  type MigrateTimetableUsersResult,
  type SetupPlatformAdminInput,
  type SetupPlatformAdminResult,
  type SetupRegisterSchoolInput,
  type SetupRegisterSchoolResult,
  type SetupSchoolInput,
  type SetupSchoolMastersInput,
  type SetupSchoolMastersResult,
  type SetupSchoolResult,
  type SetupSchoolTypeInput,
  type SetupSchoolTypeResult,
} from "./setup.js";
import { readTimetableUsers } from "./timetableSource.js";
import { createWebhookStore, type WebhookStore } from "./webhooks.js";

/**
 * Composition helpers for the process entry point: build the stores
 * from the environment connection string. They live in src/db so the
 * raw client stays behind the tenancy guard (see eslint.config.mjs);
 * the entry point itself never imports the client module.
 */
export function createAuthStoreFromEnv(): AuthStore {
  const { db } = createDb();
  return createAuthStore(db);
}

export function createChangeStoreFromEnv(): ChangeStore {
  const { db } = createDb();
  return createChangeStore(db);
}

export function createMasterStoreFromEnv(): MasterStore {
  const { db } = createDb();
  return createMasterStore(db);
}

export function createEventStoreFromEnv(): EventStore {
  const { db } = createDb();
  return createEventStore(db);
}

export function createAttachmentStoreFromEnv(): AttachmentStore {
  const { db } = createDb();
  return createAttachmentStore(db);
}

export function createDayStoreFromEnv(): DayStore {
  const { db } = createDb();
  return createDayStore(db);
}

export function createHolidayStoreFromEnv(): HolidayStore {
  const { db } = createDb();
  return createHolidayStore(db);
}

export function createAbsenceStoreFromEnv(): AbsenceStore {
  const { db } = createDb();
  return createAbsenceStore(db);
}

export function createAbsenceSubdivisionStoreFromEnv(): AbsenceSubdivisionStore {
  const { db } = createDb();
  return createAbsenceSubdivisionStore(db);
}

export function createWebhookStoreFromEnv(): WebhookStore {
  const { db } = createDb();
  return createWebhookStore(db);
}

/**
 * The /healthz database probe (Issue #135): one connection of its
 * own, answering a trivial query per call. It lives here so the
 * entry point never imports the raw client (see the module comment).
 */
export function createDatabaseHealthCheckFromEnv(): () => Promise<void> {
  const { db } = createDb();
  return async () => {
    await db.execute(sql`select 1`);
  };
}

export function createMembershipAdminStoreFromEnv(): MembershipAdminStore {
  const { db } = createDb();
  return createMembershipAdminStore(db);
}

/**
 * Production startup (Issue #132): applies pending migrations on the
 * platform database, then closes the connection again. The entry
 * point calls this before it starts listening when
 * NODE_ENV=production, so a deployed process never serves against an
 * unmigrated schema. The migrations folder is passed in by the entry
 * point: its location relative to the entry file is the same in the
 * src/ layout and in the bundled dist/ layout, while this module's
 * own location differs between the two.
 */
export async function runMigrationsFromEnv(migrationsFolder: string): Promise<void> {
  const { db, queryClient } = createDb();
  try {
    await runMigrations(db, migrationsFolder);
  } finally {
    await queryClient.end();
  }
}

/**
 * The operator setup commands (Issue #127, src/setup/cli.ts): one
 * runner owns the connection, applies pending migrations first (an
 * empty database is a valid starting point), and closes the client
 * when the command finishes.
 */
export interface SetupRunner {
  setupSchool(input: SetupSchoolInput): Promise<SetupSchoolResult>;
  setupPlatformAdmin(input: SetupPlatformAdminInput): Promise<SetupPlatformAdminResult>;
  setupSchoolType(input: SetupSchoolTypeInput): Promise<SetupSchoolTypeResult>;
  setupSchoolMasters(input: SetupSchoolMastersInput): Promise<SetupSchoolMastersResult>;
  setupRegisterSchool(input: SetupRegisterSchoolInput): Promise<SetupRegisterSchoolResult>;
  migrateTimetableUsers(input: { apply: boolean }): Promise<MigrateTimetableUsersResult>;
  close(): Promise<void>;
}

export function createSetupRunnerFromEnv(): SetupRunner {
  const { db, queryClient } = createDb();
  return {
    async setupSchool(input) {
      await runMigrations(db);
      return setupSchool(db, input);
    },
    async setupPlatformAdmin(input) {
      await runMigrations(db);
      return setupPlatformAdmin(db, input);
    },
    async setupSchoolType(input) {
      await runMigrations(db);
      return setupSchoolType(db, input);
    },
    async setupSchoolMasters(input) {
      await runMigrations(db);
      return setupSchoolMasters(db, input);
    },
    async setupRegisterSchool(input) {
      await runMigrations(db);
      return setupRegisterSchool(db, input);
    },
    async migrateTimetableUsers({ apply }) {
      const timetableUrl = process.env.TIMETABLE_DATABASE_URL;
      if (!timetableUrl) {
        throw new SetupError(
          "環境変数 TIMETABLE_DATABASE_URL（時間割 DB への読み取り接続）が設定されていません",
        );
      }
      const rows = await readTimetableUsers(timetableUrl);
      // A dry run writes nothing at all, pending migrations included.
      if (apply) await runMigrations(db);
      return migrateTimetableUsers(db, { rows, apply });
    },
    async close() {
      await queryClient.end();
    },
  };
}
