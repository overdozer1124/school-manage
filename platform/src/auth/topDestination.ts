import type { Request } from "express";
import { readSessionToken, type AuthRouterDeps } from "./routes.js";
import { getMe } from "./service.js";
import { isPasswordChangeClaims, isSelectionClaims, verifyAuthToken } from "./tokens.js";

/**
 * Where the top page (Issue #366) sends the person behind this
 * request, or null when they should read the introduction. The
 * judgment is /me's own — a valid session whose membership can still
 * be used — so an expired cookie or an ended membership reads the
 * page instead of bouncing between it and the products.
 *
 * The destination is the login screens' afterLoginPath without a
 * return path: the session's school's schedule. A school without a
 * slug has no such page, and afterLoginPath's "/" is the top page
 * itself, so that person goes to the login screens' signed-in view.
 *
 * A failure to judge (the database is away, the cookie is
 * malformed) also answers null: the introduction needs neither, and
 * the front door should not be an error page.
 */
export async function topDestination(deps: AuthRouterDeps, req: Request): Promise<string | null> {
  try {
    const token = readSessionToken(req);
    const claims = token ? verifyAuthToken(deps.config, token) : null;
    if (!claims || isSelectionClaims(claims) || isPasswordChangeClaims(claims)) return null;
    const { school } = await getMe({ store: deps.store, config: deps.config }, claims);
    return school.slug ? `/${school.slug}/schedule/` : "/platform/login";
  } catch {
    return null;
  }
}
