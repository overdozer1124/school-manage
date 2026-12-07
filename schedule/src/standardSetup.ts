import { randomUUID } from "node:crypto";
import { defineActions, type AuthContext } from "@school-manage/platform-client";
import {
  defaultDayPatternsFor,
  defaultGradesFor,
  type SchoolType,
} from "@school-manage/calendar-types";
import { z } from "zod";
import * as store from "./db/standardSetup.js";
import { scheduleAction } from "./permissions.js";
import { unwrapPlatformResult, type PlatformApiClient } from "./platformClient.js";
import { resolvedSchoolType } from "./definitions/standardSetup.js";

/** The database handle type, taken from the store so this module
 *  never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof store.applyStandardSetup>[0];

const MASTERS_PATH = "/platform/api/v1/masters";
const SUBDIVISIONS_PATH = "/platform/api/v1/calendar/absence-subdivisions";

/** The `items` of a platform list answer, as opaque records (the
 *  same local helper the range and publication actions keep). */
async function platformItems(
  platformClient: PlatformApiClient,
  path: string,
  cookie: string,
): Promise<Record<string, unknown>[]> {
  const body: unknown = unwrapPlatformResult(await platformClient.getJson(path, cookie));
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
}

/**
 * The standard setup's orchestration (Issue #159): the schedule
 * database's half is the store's single transaction; the platform
 * half — the school type's grades and day patterns for a school
 * that has none yet, and the default leave subdivisions — goes
 * through the platform API with the caller's cookie, exactly like
 * the master relay (Issue #39): the platform judges the writes
 * itself and records its change events (Issue #158's rule), so a
 * master created here is indistinguishable from one the setup
 * command created. Ids are randomUUIDs, the shape Issue #158's
 * setupSchool stamps.
 *
 * The screen entry points share this module: getBootstrap's
 * automatic application and the applyStandardSetup action (the
 * settings and empty-screen buttons, Admin only). The operator
 * command (src/setup/setupStandard.ts) drives only the schedule
 * half through the store: a command has no caller's cookie, so
 * its platform half is the platform's own setup:school-masters
 * command, run first — the command here receives the school id
 * and type as arguments and never touches the platform database.
 */

export interface StandardSetupResult extends store.StandardSetupSummary {
  /** Grades / day patterns created on the platform by this run. */
  mastersCreated: { grades: number; dayPatterns: number };
}

/**
 * Creates the school type's grades and day patterns on the
 * platform when the school has none of that kind yet; a kind the
 * school already has is left exactly as it is.
 */
export async function ensureStandardMasters(
  platformClient: PlatformApiClient,
  cookie: string,
  schoolType: SchoolType,
): Promise<{ grades: number; dayPatterns: number }> {
  const [grades, dayPatterns] = await Promise.all([
    platformItems(platformClient, `${MASTERS_PATH}/grades`, cookie),
    platformItems(platformClient, `${MASTERS_PATH}/day-patterns`, cookie),
  ]);
  let createdGrades = 0;
  if (grades.length === 0) {
    for (const grade of defaultGradesFor(schoolType)) {
      unwrapPlatformResult(
        await platformClient.requestJson("POST", `${MASTERS_PATH}/grades`, cookie, {
          id: randomUUID(),
          name: grade.name,
          sortOrder: grade.sortOrder,
          stage: grade.stage,
        }),
      );
      createdGrades += 1;
    }
  }
  let createdDayPatterns = 0;
  if (dayPatterns.length === 0) {
    for (const pattern of defaultDayPatternsFor(schoolType)) {
      unwrapPlatformResult(
        await platformClient.requestJson("POST", `${MASTERS_PATH}/day-patterns`, cookie, {
          id: randomUUID(),
          code: pattern.code,
          name: pattern.name,
          kind: pattern.kind,
          periods: pattern.periods,
        }),
      );
      createdDayPatterns += 1;
    }
  }
  return { grades: createdGrades, dayPatterns: createdDayPatterns };
}

/** Seeds the school's missing default leave subdivisions (the platform's own apply-defaults). */
async function applyDefaultSubdivisions(
  platformClient: PlatformApiClient,
  cookie: string,
): Promise<void> {
  unwrapPlatformResult(
    await platformClient.requestJson("POST", `${SUBDIVISIONS_PATH}/apply-defaults`, cookie, {}),
  );
}

/**
 * Runs one full application for a signed-in caller: platform
 * masters first (so the dismissal columns have grades to expand
 * over), then the schedule transaction, then the subdivisions.
 * `entry` and `onlyIfEmpty` are the store's audit/guard inputs.
 */
export async function runStandardSetup(
  db: Db,
  platformClient: PlatformApiClient,
  auth: AuthContext,
  cookie: string,
  options: { entry: store.StandardSetupEntry; onlyIfEmpty?: boolean },
): Promise<StandardSetupResult | null> {
  const type = resolvedSchoolType(auth.schoolType);
  const mastersCreated = await ensureStandardMasters(platformClient, cookie, type);
  const summary = await store.applyStandardSetup(db, auth.schoolId, auth.schoolType, {
    entry: options.entry,
    actorPersonId: auth.userId,
    ...(options.onlyIfEmpty ? { onlyIfEmpty: true } : {}),
  });
  if (!summary) return null;
  await applyDefaultSubdivisions(platformClient, cookie);
  return { ...summary, mastersCreated };
}

/**
 * Per-process, per-school serialization of first opens: two
 * screens opening an empty school at the same moment queue here
 * instead of racing (the store's advisory lock is the second,
 * cross-process line). Entries are dropped once settled, so the
 * map holds only schools with an application in flight.
 */
const schoolLocks = new Map<string, Promise<unknown>>();

export function withSchoolLock<T>(schoolId: string, run: () => Promise<T>): Promise<T> {
  const previous = schoolLocks.get(schoolId) ?? Promise.resolve();
  const current = previous.then(run, run);
  schoolLocks.set(
    schoolId,
    current.then(
      () => undefined,
      () => undefined,
    ),
  );
  return current;
}

/**
 * getBootstrap's automatic application (Issue #157 判断1): when a
 * school has no item definitions and no views at all, the
 * standard setup lands before the bootstrap answers. Best effort
 * by design — a bootstrap must never fail because the setup
 * could not run: a Viewer opening first cannot write the
 * platform masters (the platform judges writers), so the
 * platform half is skipped for Viewers and refused writes are
 * swallowed; the schedule half still lands, and an Admin's later
 * explicit application fills whatever is missing.
 */
export async function maybeAutoApplyStandardSetup(
  db: Db,
  platformClient: PlatformApiClient,
  auth: AuthContext,
  cookie: string,
): Promise<void> {
  const counts = await store.countDefinitions(db, auth.schoolId);
  if (counts.items > 0 || counts.views > 0) return;
  await withSchoolLock(auth.schoolId, async () => {
    const again = await store.countDefinitions(db, auth.schoolId);
    if (again.items > 0 || again.views > 0) return;
    const type = resolvedSchoolType(auth.schoolType);
    if (auth.role !== "Viewer") {
      try {
        await ensureStandardMasters(platformClient, cookie, type);
      } catch {
        // The schedule half below still applies; the masters are
        // filled by a later explicit application.
      }
    }
    const summary = await store.applyStandardSetup(db, auth.schoolId, auth.schoolType, {
      entry: "auto",
      actorPersonId: auth.userId,
      onlyIfEmpty: true,
    });
    if (summary && auth.role !== "Viewer") {
      try {
        await applyDefaultSubdivisions(platformClient, cookie);
      } catch {
        // Same reasoning as the masters above.
      }
    }
  });
}

const applyStandardSetupInputSchema = z.object({ cookie: z.string() });

/**
 * The explicit application (the empty screen's and the settings
 * screen's button): school.admin, like preset application. The
 * platform half is strict here — an Admin applying on purpose
 * sees the platform's refusal as-is.
 */
export function createStandardSetupActions(db: Db, platformClient: PlatformApiClient) {
  return defineActions({
    applyStandardSetup: scheduleAction("school.admin", async ({ auth, request }) => {
      const input = applyStandardSetupInputSchema.parse(request);
      const result = await withSchoolLock(auth.schoolId, () =>
        runStandardSetup(db, platformClient, auth, input.cookie, { entry: "manual" }),
      );
      // The manual entry always applies (fill-missing), so the
      // store cannot refuse; the null arm is only the type's.
      if (!result) throw new Error("standard setup did not apply");
      return result;
    }),
  });
}
