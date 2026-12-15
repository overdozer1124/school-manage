import { defineActions } from "@school-manage/platform-client";
import { scheduleAction } from "../permissions.js";
import { unwrapPlatformResult, type PlatformApiClient } from "../platformClient.js";
import {
  addDays,
  applyRoleReassignmentsInputSchema,
  getRoleReassignmentsInputSchema,
  roleReassignmentCandidates,
  todayInJapan,
  type RoleReassignmentCandidate,
} from "./types.js";

const ABSENCES_PATH = "/platform/api/v1/calendar/absences";
const MASTERS_PATH = "/platform/api/v1/masters";

/**
 * The role re-assignment actions (Issue #204): when a role's
 * holder changes, the settings screen offers to re-point the
 * future absences that were entered under the role at the new
 * holder. The past is never touched (Araki's decision B), and
 * "the future" starts tomorrow in Japan time (decision G).
 *
 * The gate is school.admin, like the subdivisions relay: the
 * settings screens are the Admin's, and re-pointing rewrites
 * other people's absences. The platform still judges every
 * relayed write itself — its verdicts return as-is — and each
 * re-pointing is an ordinary absence update there, so the
 * platform's change record holds the re-assignment, with no
 * second store of it here.
 */
export function createRoleAssignmentActions(platformClient: PlatformApiClient) {
  async function relay(
    method: "GET" | "PUT",
    path: string,
    cookie: string,
    body?: unknown,
  ): Promise<unknown> {
    return unwrapPlatformResult(await platformClient.requestJson(method, path, cookie, body));
  }

  function itemsOf(body: unknown): Record<string, unknown>[] {
    const items = (body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) return [];
    return items.filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    );
  }

  return defineActions({
    /**
     * The absences a holder change leaves pointing at someone
     * who no longer holds the role, from tomorrow onward. The
     * read horizon is generous (three school years): an absence
     * entered further ahead than that is not offered, which no
     * school entry reaches in practice.
     */
    getRoleReassignments: scheduleAction("school.admin", async ({ request }) => {
      const input = getRoleReassignmentsInputSchema.parse(request);
      const tomorrow = addDays(todayInJapan(), 1);
      const horizonEnd = addDays(tomorrow, 366 * 3);
      const [absencesBody, assignmentsBody] = await Promise.all([
        relay("GET", `${ABSENCES_PATH}?from=${tomorrow}&to=${horizonEnd}`, input.cookie),
        relay("GET", `${MASTERS_PATH}/role-assignments`, input.cookie),
      ]);
      const absences = itemsOf(absencesBody) as unknown as Parameters<
        typeof roleReassignmentCandidates
      >[0];
      const assignments = itemsOf(assignmentsBody) as unknown as Parameters<
        typeof roleReassignmentCandidates
      >[1];
      const candidates: RoleReassignmentCandidate[] = roleReassignmentCandidates(
        absences,
        assignments,
        tomorrow,
      );
      return { horizon: tomorrow, candidates };
    }),

    /**
     * Re-points the chosen absences at their new holders, one
     * ordinary absence update each (the moveAbsence arrangement:
     * read the current record, replace the person, keep the rest
     * — roleId and groupId ride along untouched). Each change
     * answers for itself: a row that changed underneath (the
     * platform's 409) or was refused is reported in `failed` and
     * the rest still go through, so the screen can show exactly
     * which rows moved.
     */
    applyRoleReassignments: scheduleAction("school.admin", async ({ request }) => {
      const input = applyRoleReassignmentsInputSchema.parse(request);
      const applied: string[] = [];
      const failed: { absenceId: string; message: string }[] = [];
      for (const change of input.changes) {
        const path = `${ABSENCES_PATH}/${encodeURIComponent(change.absenceId)}`;
        try {
          const current = await relay("GET", path, input.cookie);
          if (!current || typeof current !== "object" || Array.isArray(current)) {
            throw new Error("platform returned an unexpected absence record");
          }
          await relay("PUT", path, input.cookie, {
            ...(current as Record<string, unknown>),
            staffId: change.toStaffId,
            revision: change.revision,
          });
          applied.push(change.absenceId);
        } catch (error) {
          failed.push({
            absenceId: change.absenceId,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { applied, failed };
    }),
  });
}
