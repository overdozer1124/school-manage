import { z } from "zod";

/**
 * Payload shapes for the role re-assignment actions (Issue #204).
 * When a role's holder changes, the absences entered under the
 * role in the future may need re-pointing at the new holder; the
 * candidates are computed here on the server from the platform's
 * own records (the absences and the role assignments), and the
 * apply step relays each chosen re-pointing as an ordinary
 * absence update, so the platform's change record is the record
 * of the re-assignment, as the Issue prescribes （付け替えの記録
 * は不在の変更記録と同じ所に残る).
 */
const nonEmptyString = z.string().min(1);

export const getRoleReassignmentsInputSchema = z.object({
  cookie: nonEmptyString,
});
export type GetRoleReassignmentsInput = z.infer<typeof getRoleReassignmentsInputSchema>;

export const roleReassignmentChangeSchema = z.object({
  absenceId: nonEmptyString,
  /** The revision the candidate list was computed from: a
   *  change since then answers with the platform's 409. */
  revision: z.number().int().min(1),
  toStaffId: nonEmptyString,
});
export type RoleReassignmentChange = z.infer<typeof roleReassignmentChangeSchema>;

export const applyRoleReassignmentsInputSchema = z.object({
  cookie: nonEmptyString,
  changes: z.array(roleReassignmentChangeSchema).min(1),
});
export type ApplyRoleReassignmentsInput = z.infer<typeof applyRoleReassignmentsInputSchema>;

/** One absence the re-assignment confirmation offers: entered
 *  under a role, starting on or after the horizon, whose named
 *  person held that role once but no longer holds it on the
 *  absence's first day. */
export interface RoleReassignmentCandidate {
  absenceId: string;
  revision: number;
  roleId: string;
  groupId: string | null;
  fromStaffId: string;
  fromDate: string;
  toDate: string;
  kind: string;
  /** The absence's purpose （件名）, so the confirmation can name
   *  the row it offers to move; may be hidden from a reader the
   *  platform serves a restricted shape to — then null. */
  purpose: string | null;
  /** The staff who hold the role on the absence's first day —
   *  the people the row can be re-pointed at. Never empty: a row
   *  nobody can take is not offered. */
  candidateStaffIds: string[];
}

interface AbsenceLike {
  id: string;
  revision: number;
  staffId: string;
  roleId?: unknown;
  groupId?: unknown;
  fromDate: string;
  toDate: string;
  kind: string;
  purpose?: unknown;
}

interface AssignmentLike {
  roleId: string;
  staffId: string;
  fromDate: string;
  toDate: string | null;
}

function covers(assignment: AssignmentLike, date: string): boolean {
  return assignment.fromDate <= date && (assignment.toDate === null || date <= assignment.toDate);
}

/**
 * The re-assignment candidates, judged from the platform's
 * records alone (pure, so the judgment is testable without a
 * server). A row is a candidate when all of these hold:
 *
 * - it was entered under a role (roleId is set) — an absence
 *   entered by name is never re-pointed, and an undecided role
 *   row is an event, not an absence, so it never appears here;
 * - it starts on or after the horizon (Araki's decision G: the
 *   future is tomorrow onward, in the school's — Japan — time;
 *   the caller passes the horizon date);
 * - its named person held the role once — a link between the
 *   person and the role exists — but no link of theirs covers
 *   the absence's first day (a multi-day absence is judged by
 *   its first day: the period it was entered for starts
 *   there). A substitute, picked to join for the day without
 *   ever holding the role, has no link at all: their row is
 *   never offered, because re-pointing it at the holder would
 *   give the holder two absences in the same group;
 * - someone does hold the role on that day to take it over —
 *   and is not already in the same group over the same days,
 *   for the same reason.
 */
export function roleReassignmentCandidates(
  absences: readonly AbsenceLike[],
  assignments: readonly AssignmentLike[],
  horizon: string,
): RoleReassignmentCandidate[] {
  const candidates: RoleReassignmentCandidate[] = [];
  for (const absence of absences) {
    const roleId = typeof absence.roleId === "string" ? absence.roleId : null;
    if (roleId === null) continue;
    if (absence.fromDate < horizon) continue;
    const ownLinks = assignments.filter(
      (a) => a.roleId === roleId && a.staffId === absence.staffId,
    );
    if (ownLinks.length === 0) continue;
    if (ownLinks.some((a) => covers(a, absence.fromDate))) continue;
    const holders = assignments
      .filter((a) => a.roleId === roleId && covers(a, absence.fromDate))
      .map((a) => a.staffId);
    const groupId = typeof absence.groupId === "string" ? absence.groupId : null;
    const alreadyInGroup = new Set(
      absences
        .filter(
          (other) =>
            other.id !== absence.id &&
            groupId !== null &&
            other.groupId === groupId &&
            other.fromDate <= absence.toDate &&
            absence.fromDate <= other.toDate,
        )
        .map((other) => other.staffId),
    );
    const candidateStaffIds = [...new Set(holders)].filter(
      (id) => id !== absence.staffId && !alreadyInGroup.has(id),
    );
    if (candidateStaffIds.length === 0) continue;
    candidates.push({
      absenceId: absence.id,
      revision: absence.revision,
      roleId,
      groupId,
      fromStaffId: absence.staffId,
      fromDate: absence.fromDate,
      toDate: absence.toDate,
      kind: absence.kind,
      purpose: typeof absence.purpose === "string" ? absence.purpose : null,
      candidateStaffIds,
    });
  }
  return candidates.sort(
    (a, b) =>
      a.fromDate.localeCompare(b.fromDate) ||
      a.roleId.localeCompare(b.roleId) ||
      a.absenceId.localeCompare(b.absenceId),
  );
}

/** The date `days` after a YYYY-MM-DD date, in UTC arithmetic. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today in Japan (the school's time), as YYYY-MM-DD. */
export function todayInJapan(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
