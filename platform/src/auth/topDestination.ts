import type { Request } from "express";
import { readSessionToken, type AuthRouterDeps } from "./routes.js";
import { getMe } from "./service.js";
import { isPasswordChangeClaims, isSelectionClaims, verifyAuthToken } from "./tokens.js";

/** The school whose schedule and timetable the chooser offers. */
export interface ChooserSchool {
  name: string;
  slug: string;
}

export type TopDestination =
  | { kind: "introduction" }
  | { kind: "choose"; school: ChooserSchool }
  | { kind: "redirect"; path: string };

/**
 * What the top page (Issue #366) answers the person behind this
 * request: the introduction, or, when they are signed in, the choice
 * between their school's schedule and timetable (Issue #370). The
 * judgment is /me's own — a valid session whose membership can still
 * be used — so an expired cookie or an ended membership reads the
 * page instead of bouncing between it and the products.
 *
 * The choice is about the session's school, so a person at several
 * schools who has not picked one yet still reads the introduction. A
 * school without a slug has neither page to offer, so that person
 * goes to the login screens' signed-in view.
 *
 * A failure to judge (the database is away, the cookie is
 * malformed) also answers the introduction: it needs neither, and
 * the front door should not be an error page.
 */
export async function topDestination(deps: AuthRouterDeps, req: Request): Promise<TopDestination> {
  try {
    const token = readSessionToken(req);
    const claims = token ? verifyAuthToken(deps.config, token) : null;
    if (!claims || isSelectionClaims(claims) || isPasswordChangeClaims(claims)) {
      return { kind: "introduction" };
    }
    const { school } = await getMe({ store: deps.store, config: deps.config }, claims);
    return school.slug
      ? { kind: "choose", school: { name: school.name, slug: school.slug } }
      : { kind: "redirect", path: "/platform/login" };
  } catch {
    return { kind: "introduction" };
  }
}
