import { defineActions } from "@school-manage/platform-client";
import * as store from "../db/definitions.js";
import { tenantDb } from "../db/tenant.js";
import { scheduleAction } from "../permissions.js";
import { unwrapPlatformResult, type PlatformApiClient } from "../platformClient.js";
import {
  badgeDefinitionInputSchema,
  badgeUsageInputSchema,
  deleteBadgeDefinitionInputSchema,
} from "../definitions/types.js";

/** The database handle type, taken from tenantDb so this module
 *  never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof tenantDb>[0];

const BADGE_USAGE_PATH = "/platform/api/v1/calendar/badge-usage";
const BADGE_CLEAR_PATH = "/platform/api/v1/calendar/badges/clear";

/**
 * The badge definition actions (Issue #251). The definitions are
 * this product's own settings （論点6), kept in the definition
 * store with the locations and the item definitions; the entries
 * wearing a badge live on both sides — the daily values here, the
 * events and absences in the platform — so the usage count and
 * the delete reach across: the count adds the platform's two
 * numbers to this side's, and the delete has the platform take
 * the badge off its records (its badge clear endpoint) before
 * the definition row and this side's values are settled in one
 * transaction here. A definition is an Admin's to keep （論点4),
 * so every action is school.admin; the platform judges its own
 * half again behind its Admin guard, and its verdicts return
 * as-is through the relay.
 */
export function createBadgeActions(db: Db, platformClient: PlatformApiClient) {
  /** The platform's badge numbers for one badge: how many of
   *  its events and absences wear it. */
  async function platformUsage(
    cookie: string,
    badgeId: string,
  ): Promise<{ events: number; absences: number }> {
    const body = unwrapPlatformResult(
      await platformClient.getJson(
        `${BADGE_USAGE_PATH}?badgeId=${encodeURIComponent(badgeId)}`,
        cookie,
      ),
    ) as { events?: unknown; absences?: unknown } | null;
    return {
      events: typeof body?.events === "number" ? body.events : 0,
      absences: typeof body?.absences === "number" ? body.absences : 0,
    };
  }

  return defineActions({
    upsertBadgeDefinition: scheduleAction("school.admin", async ({ auth, request }) => {
      const input = badgeDefinitionInputSchema.parse(request);
      return store.upsertBadgeDefinition(db, auth.schoolId, input);
    }),

    /** How many entries wear the badge, across both products:
     *  the delete's confirmation names the count (Issue #251's
     *  終わりの条件). */
    getBadgeUsage: scheduleAction("school.admin", async ({ auth, request }) => {
      const input = badgeUsageInputSchema.parse(request);
      const [dailyValues, platform] = await Promise.all([
        store.countDailyValueBadgeUsage(db, auth.schoolId, input.id),
        platformUsage(input.cookie, input.id),
      ]);
      return {
        events: platform.events,
        absences: platform.absences,
        dailyValues,
        total: platform.events + platform.absences + dailyValues,
      };
    }),

    /** Deletes the definition and takes the badge off every
     *  entry wearing it: the platform clears its records first
     *  (a refusal there stops the delete with nothing changed),
     *  then this side clears its daily values and drops the
     *  definition in one transaction. */
    deleteBadgeDefinition: scheduleAction("school.admin", async ({ auth, request }) => {
      const input = deleteBadgeDefinitionInputSchema.parse(request);
      const cleared = unwrapPlatformResult(
        await platformClient.requestJson("POST", BADGE_CLEAR_PATH, input.cookie, {
          badgeId: input.id,
        }),
      ) as { events?: unknown; absences?: unknown } | null;
      const result = await store.deleteBadgeDefinition(db, auth.schoolId, input.id);
      if (!result.deleted) {
        throw new Error(`badge definition not found: ${input.id}`);
      }
      return {
        deleted: true,
        eventsCleared: typeof cleared?.events === "number" ? cleared.events : 0,
        absencesCleared: typeof cleared?.absences === "number" ? cleared.absences : 0,
        dailyValuesCleared: result.dailyValuesCleared,
      };
    }),
  });
}
