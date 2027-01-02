import type { AuthStore } from "../db/authStore.js";
import type { Role, School } from "../db/schema.js";
import type { AuthConfig } from "./config.js";
import type { SessionClaims } from "./tokens.js";

/**
 * The operator's entry into a school (Issue #417): a platform
 * operator opens any school's schedule without a membership there.
 * The session carries a mark of its own (SessionClaims.operatorEntry)
 * and no membership or role row is ever made for it.
 *
 * Both gates an entry has to pass — the context lookup the product
 * servers make, and the guards of the platform's own data API — ask
 * resolveOperatorEntry, so the two can never judge differently.
 */

/**
 * What an operator may do in the school they entered: the same as
 * the school's administrator (ODN's decision N1, 2027-01-02),
 * membership administration included (N2). This is the only place
 * the role is decided.
 */
export const OPERATOR_ENTRY_ROLE: Role = "Admin";

export interface OperatorEntry {
  school: School;
  role: Role;
}

/**
 * The standing an operator-entry session has right now, or null when
 * it has none: the mark is absent, the switch is off, the person is
 * no longer an operator, or the school does not exist. Everything is
 * read on every call, so turning the switch off or removing the
 * operator stops sessions already issued.
 *
 * The school's entitlement is deliberately not looked at: an operator
 * may need to see a school before its contract starts or after it
 * lapsed. Should that change, the check belongs here.
 *
 * Where the entry applies — the schedule and the platform's data API —
 * a marked session that gets null must be refused, never judged as an
 * ordinary one by the person's memberships. Other products' contexts
 * do not know the entry at all and never ask here.
 */
export async function resolveOperatorEntry(
  config: AuthConfig,
  store: AuthStore,
  claims: SessionClaims,
): Promise<OperatorEntry | null> {
  if (claims.operatorEntry !== true) return null;
  if (!config.allowOperatorScheduleEntry) return null;
  if (!(await store.isPlatformAdmin(claims.personId))) return null;
  const school = await store.findSchool(claims.schoolId);
  if (!school) return null;
  return { school, role: OPERATOR_ENTRY_ROLE };
}
