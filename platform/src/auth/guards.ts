import type { Request } from "express";
import type { AuthStore } from "../db/authStore.js";
import type { Membership, Product, Role } from "../db/schema.js";
import type { AuthConfig } from "./config.js";
import { AuthError } from "./errors.js";
import { isMembershipCandidate, todayString } from "./membership.js";
import { resolveOperatorEntry } from "./operatorEntry.js";
import { readSessionToken } from "./routes.js";
import {
  isPasswordChangeClaims,
  isSelectionClaims,
  verifyAuthToken,
  type SessionClaims,
} from "./tokens.js";

/**
 * The session / membership / writer guards shared by the platform
 * API routers (masters, events, calendar days and holidays, and the
 * changes refetch endpoint). They used to be copied into each
 * router; the copies were identical, so they live here now (PR #60
 * review recommendation) and the permission judgments cannot drift
 * apart between routers.
 *
 * Reads need a current membership of the session's school; writes
 * need Editor or more in either product （連携5). A missing or
 * pre-selection session is 401, a session without a current
 * membership (or without the writer role) is 403.
 *
 * A platform operator's entry session (Issue #417) is judged by
 * resolveOperatorEntry instead of a membership, and its effective
 * role stands in for the product roles in every guard here.
 */

/** The slice of the router deps the guards read. Every platform API
 *  router's deps carry at least these two fields. */
export interface GuardDeps {
  config: AuthConfig;
  authStore: AuthStore;
}

/**
 * Who passed a guard: a member of the school, or an operator who
 * entered it and holds an effective role instead of a membership.
 * Routers ask memberRoles and memberTeacherId rather than reading the
 * membership, so neither case can be forgotten.
 */
export type AuthedMember =
  | { claims: SessionClaims; membership: Membership }
  | { claims: SessionClaims; membership: null; operatorRole: Role };

const PRODUCTS: readonly Product[] = ["schedule", "timetable"];

/** The roles the caller holds at the school, in either product. */
export async function memberRoles(authStore: AuthStore, authed: AuthedMember): Promise<Role[]> {
  if (authed.membership === null) return [authed.operatorRole];
  const roles: Role[] = [];
  for (const product of PRODUCTS) {
    const row = await authStore.findProductRole(authed.membership.id, product);
    if (row) roles.push(row.role);
  }
  return roles;
}

/** The staff member the caller is at the school; an operator is none. */
export function memberTeacherId(authed: AuthedMember): string | null {
  return authed.membership?.teacherId ?? null;
}

export function requireSession(deps: GuardDeps, req: Request): SessionClaims {
  const token = readSessionToken(req);
  const claims = token ? verifyAuthToken(deps.config, token) : null;
  if (!claims || isSelectionClaims(claims) || isPasswordChangeClaims(claims)) {
    throw new AuthError(401, "認証が必要です");
  }
  return claims;
}

export async function requireMember(deps: GuardDeps, req: Request): Promise<AuthedMember> {
  const claims = requireSession(deps, req);
  if (claims.operatorEntry) {
    const entry = await resolveOperatorEntry(deps.config, deps.authStore, claims);
    if (!entry) throw new AuthError(403, "権限がありません");
    return { claims, membership: null, operatorRole: entry.role };
  }
  const memberships = await deps.authStore.listMemberships(claims.personId);
  const today = todayString();
  const membership = memberships.find(
    (m) => m.schoolId === claims.schoolId && isMembershipCandidate(m, today),
  );
  if (!membership) throw new AuthError(403, "権限がありません");
  return { claims, membership };
}

/** Editor or more in either product may write （連携5). */
export async function requireWriter(deps: GuardDeps, req: Request): Promise<AuthedMember> {
  const authed = await requireMember(deps, req);
  const roles = await memberRoles(deps.authStore, authed);
  if (roles.includes("Admin") || roles.includes("Editor")) return authed;
  throw new AuthError(403, "権限がありません");
}

/**
 * Admin in either product of the session's school (Issue #128):
 * membership administration — inviting, approving, roles, teacher
 * links, enrolment ends — is an administrator's work (D-2/D-4), not
 * a writer's. The school administered is always the session's own.
 */
export async function requireSchoolAdmin(deps: GuardDeps, req: Request): Promise<AuthedMember> {
  const authed = await requireMember(deps, req);
  const roles = await memberRoles(deps.authStore, authed);
  if (roles.includes("Admin")) return authed;
  throw new AuthError(403, "権限がありません");
}
