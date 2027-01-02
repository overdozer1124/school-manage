import { schoolTypeSchema, type SchoolType } from "@school-manage/calendar-types";
import type { AuthStore } from "../db/authStore.js";
import type { Membership, Person, Product, Role, School } from "../db/schema.js";
import type { AuthConfig } from "./config.js";
import { AuthError } from "./errors.js";
import type { GoogleAuthClient } from "./google.js";
import {
  candidateMemberships,
  isMembershipCandidate,
  todayString,
  UNCONFIRMED_SCHOOL_MEMBERSHIP_MESSAGE,
} from "./membership.js";
import { resolveOperatorEntry } from "./operatorEntry.js";
import { createLoginOAuthState, parseLoginOAuthState } from "./oauthState.js";
import {
  authMethodOf,
  hashPassword,
  signPasswordChangeToken,
  signSelectionToken,
  signSessionToken,
  verifyPassword,
  type AuthMethod,
  type SessionClaims,
} from "./tokens.js";

/**
 * The login flow itself (Issue #5), ported from school-timetable's
 * routers/auth.ts with tRPC replaced by plain function calls that throw
 * AuthError(status, message). The membership judgments are the source's:
 * only a confirmed (here: approved and in-period) membership may enter a
 * school, and an unconfirmed one is never handed a token or school data.
 *
 * Where the models differ, the Issue text wins: the person authenticates
 * first, then chooses a school (8-2-1). One candidate is chosen
 * automatically; several are returned for the selection step, completed
 * by selectSchool(). A signed-in person can also re-run selectSchool()
 * to switch schools.
 */

export interface SchoolSummary {
  schoolId: string;
  name: string;
  slug: string | null;
}

export interface PersonSummary {
  id: string;
  name: string;
  email: string;
}

export type LoginResult =
  | {
      kind: "session";
      token: string;
      user: PersonSummary;
      school: SchoolSummary;
    }
  | {
      kind: "selection";
      selectionToken: string;
      user: PersonSummary;
      schools: SchoolSummary[];
    }
  | {
      // The credentials were right, but the password was set by an
      // administrator (Issue #140): no session and no school choice
      // until the person changes it. The change token is the only
      // thing this login hands out.
      kind: "password-change";
      changeToken: string;
      user: PersonSummary;
    };

interface Ctx {
  store: AuthStore;
  config: AuthConfig;
}

function personSummary(person: Person): PersonSummary {
  return { id: person.id, name: person.displayName, email: person.email };
}

function schoolSummary(school: School): SchoolSummary {
  return { schoolId: school.schoolId, name: school.name, slug: school.slug };
}

async function audit(
  ctx: Ctx,
  entry: { schoolId?: string | null; personId?: string | null; action: string; summary: string },
): Promise<void> {
  // Auditing must never break the login itself; the record is a log, not
  // part of the credential check. Summaries carry reasons only — never a
  // password, a token or a Google code.
  try {
    await ctx.store.appendAudit({ ...entry, target: "auth" });
  } catch {
    /* best effort */
  }
}

async function issueForCandidates(
  ctx: Ctx,
  person: Person,
  candidates: Membership[],
  requestedSchoolId: string | undefined,
  successAction: string,
  authMethod: AuthMethod,
): Promise<LoginResult> {
  const bySchool = new Map<string, Membership>();
  for (const m of candidates) bySchool.set(m.schoolId, m);

  const issueSession = async (membership: Membership): Promise<LoginResult> => {
    const school = await ctx.store.findSchool(membership.schoolId);
    if (!school) throw new AuthError(500, "学校が見つかりません");
    const token = signSessionToken(ctx.config, {
      personId: person.id,
      schoolId: school.schoolId,
      email: person.email,
      authMethod,
    });
    await audit(ctx, {
      schoolId: school.schoolId,
      personId: person.id,
      action: successAction,
      summary: "ログイン成功",
    });
    return { kind: "session", token, user: personSummary(person), school: schoolSummary(school) };
  };

  if (requestedSchoolId) {
    const membership = bySchool.get(requestedSchoolId);
    if (!membership) {
      await audit(ctx, {
        personId: person.id,
        action: "auth.login.failure",
        summary: "指定された学校の所属が確認できない",
      });
      throw new AuthError(403, UNCONFIRMED_SCHOOL_MEMBERSHIP_MESSAGE);
    }
    return issueSession(membership);
  }

  if (candidates.length === 0) {
    await audit(ctx, {
      personId: person.id,
      action: "auth.login.failure",
      summary: "所属が確認できない",
    });
    throw new AuthError(403, UNCONFIRMED_SCHOOL_MEMBERSHIP_MESSAGE);
  }
  if (candidates.length === 1) {
    return issueSession(candidates[0] as Membership);
  }

  const schools = await ctx.store.findSchoolsByIds(candidates.map((m) => m.schoolId));
  const schoolById = new Map(schools.map((s) => [s.schoolId, s]));
  await audit(ctx, {
    personId: person.id,
    action: successAction,
    summary: "ログイン成功（学校の選択待ち）",
  });
  return {
    kind: "selection",
    selectionToken: signSelectionToken(ctx.config, person.id, authMethod),
    user: personSummary(person),
    schools: candidates
      .map((m) => schoolById.get(m.schoolId))
      .filter((s): s is School => s !== undefined)
      .map(schoolSummary),
  };
}

/**
 * The schools a login may open, given how the person proved who
 * they are. A Google login is the person's own proof and sees every
 * candidate. A password login is bound by the password's school
 * scope (Issue #140, the scope-limiting shape): while the scope is
 * restricted, only the school that scope names is a candidate —
 * a null scope school (an operator set the password) means no
 * school at all. Out-of-scope schools are not offered in the
 * selection step and cannot be picked or requested either: they
 * simply are not candidates, so every refusal downstream is the
 * ordinary unconfirmed-membership one.
 */
async function candidatesFor(
  ctx: Ctx,
  person: Person,
  authMethod: AuthMethod,
): Promise<Membership[]> {
  const memberships = await ctx.store.listMemberships(person.id);
  const candidates = candidateMemberships(memberships, todayString());
  if (authMethod === "google" || !person.passwordScopeRestricted) return candidates;
  return candidates.filter(
    (m) => person.passwordScopeSchoolId !== null && m.schoolId === person.passwordScopeSchoolId,
  );
}

export async function loginWithPassword(
  ctx: Ctx,
  input: { email: string; password: string; schoolId?: string },
): Promise<LoginResult> {
  const person = await ctx.store.findPersonByEmail(input.email);
  if (!person) {
    await audit(ctx, {
      action: "auth.login.failure",
      summary: "メールアドレスまたはパスワードが正しくない",
    });
    throw new AuthError(401, "メールアドレスまたはパスワードが正しくありません");
  }
  if (!person.passwordHash) {
    await audit(ctx, {
      personId: person.id,
      action: "auth.login.failure",
      summary: "パスワードが設定されていない",
    });
    throw new AuthError(401, "パスワードが設定されていません。管理者に連絡してください。");
  }
  const ok = await verifyPassword(input.password, person.passwordHash);
  if (!ok) {
    await audit(ctx, {
      personId: person.id,
      action: "auth.login.failure",
      summary: "メールアドレスまたはパスワードが正しくない",
    });
    throw new AuthError(401, "メールアドレスまたはパスワードが正しくありません");
  }

  // A password an administrator chose is a hand-over, not the
  // person's own credential (Issue #140): it authenticates the
  // person for exactly one purpose — changing it — and never
  // reaches a school, whichever school was requested. This is what
  // keeps it from opening another school the person later joins:
  // the administrator who set it gets no further than this step.
  if (person.passwordChangeRequired) {
    await audit(ctx, {
      personId: person.id,
      action: "auth.login.password_change_required",
      summary: "管理者が設定したパスワードのため、本人の変更が必要",
    });
    return {
      kind: "password-change",
      changeToken: signPasswordChangeToken(ctx.config, person.id),
      user: personSummary(person),
    };
  }

  // Past the forced change, the password's school scope still
  // binds (Issue #140): completing the change does not widen what
  // the password can open, because the administrator who set the
  // original knows the changed one just as well when they walk
  // the change step themselves.
  const candidates = await candidatesFor(ctx, person, "password");
  return issueForCandidates(
    ctx,
    person,
    candidates,
    input.schoolId?.trim() || undefined,
    "auth.login.success",
    "password",
  );
}

export function buildGoogleAuthUrl(
  ctx: Ctx,
  input: { redirectUri: string; schoolId?: string; binding?: string },
): { authUrl: string; state: string; schoolId: string | null } {
  const { googleClientId, googleClientSecret } = ctx.config;
  if (!googleClientId || !googleClientSecret) {
    const missing: string[] = [];
    if (!googleClientId) missing.push("GOOGLE_CLIENT_ID");
    if (!googleClientSecret) missing.push("GOOGLE_CLIENT_SECRET");
    throw new AuthError(
      500,
      `Google OAuth設定が完了していません。環境変数 ${missing.join(" と ")} が設定されていません。.envファイルを確認してください。`,
    );
  }
  if (!input.redirectUri.startsWith("http")) {
    throw new AuthError(400, `無効なリダイレクトURIです: ${input.redirectUri}`);
  }
  const schoolId = input.schoolId?.trim() || undefined;
  const state = createLoginOAuthState(ctx.config.jwtSecret, schoolId, input.binding);
  const params = new URLSearchParams({
    client_id: googleClientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  return {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
    schoolId: schoolId ?? null,
  };
}

export async function loginWithGoogle(
  ctx: Ctx & { google: GoogleAuthClient },
  input: { code: string; state: string; redirectUri: string; schoolId?: string },
  binding: string | null,
): Promise<LoginResult> {
  // The signed state is verified before anything else, so a tampered or
  // swapped school id is refused early (source order, R6). Issue #16
  // adds the age check inside the parse and the browser binding: the
  // state must have been created for the browser presenting it, which
  // the caller proves with the binding cookie it set at /google/url
  // time. No cookie, no login.
  if (!binding) {
    throw new AuthError(
      403,
      "認証 state がこのブラウザで作られたものではありません。再度ログインしてください。",
    );
  }
  const stateParts = parseLoginOAuthState(ctx.config.jwtSecret, input.state, {
    expectedBinding: binding,
  });
  const schoolIdFromState = stateParts.schoolId;
  if (input.schoolId?.trim() && schoolIdFromState && input.schoolId.trim() !== schoolIdFromState) {
    throw new AuthError(403, "学校の指定が認証 state と一致しません");
  }

  let profile;
  try {
    const { idToken } = await ctx.google.exchangeCode(input.code, input.redirectUri);
    profile = await ctx.google.verifyIdToken(idToken);
  } catch {
    await audit(ctx, { action: "auth.google_login.failure", summary: "Google認証に失敗" });
    throw new AuthError(500, "Googleログインに失敗しました");
  }
  if (!profile.googleId) {
    throw new AuthError(400, "Google IDが取得できませんでした");
  }

  // Registered and confirmed only (source: resolveConfirmedSchoolUser-
  // ForGoogleLogin). Look the person up by Google id (the stable
  // subject) first. The email address may only be used when Google has
  // verified the person owns it (email_verified): an unverified email
  // can belong to somebody else, and matching on it would hand over
  // that person's account.
  let person = await ctx.store.findPersonByGoogleId(profile.googleId);
  if (!person && (!profile.email || !profile.emailVerified)) {
    await audit(ctx, {
      action: "auth.google_login.failure",
      summary: "メールアドレスが確認されていない",
    });
    throw new AuthError(403, UNCONFIRMED_SCHOOL_MEMBERSHIP_MESSAGE);
  }
  if (!person) {
    person = await ctx.store.findPersonByEmail(profile.email as string);
  }
  if (!person) {
    await audit(ctx, {
      action: "auth.google_login.failure",
      summary: "登録されていないアカウント",
    });
    throw new AuthError(403, UNCONFIRMED_SCHOOL_MEMBERSHIP_MESSAGE);
  }

  // Platform operators do not use Google login (source rule), unless the
  // deployment explicitly allows it.
  if (!ctx.config.allowSuperAdminGoogleLogin && (await ctx.store.isPlatformAdmin(person.id))) {
    await audit(ctx, {
      personId: person.id,
      action: "auth.google_login.failure",
      summary: "運営者はGoogleログイン不可",
    });
    throw new AuthError(
      403,
      "スーパー管理者はGoogleログインを利用できません。メールアドレスとパスワードでログインしてください。通常の学校の画面でGoogleを使うには、その学校の管理者にあなたのメールでユーザーを追加してもらってください。",
    );
  }

  // Attach the Google id on first use; a failure here does not block the
  // login (source behaviour).
  if (!person.googleId && profile.googleId) {
    try {
      await ctx.store.linkGoogleId(person.id, profile.googleId);
    } catch {
      /* optional field */
    }
  }

  // The passwordChangeRequired mark (Issue #140) does not gate this
  // path: it restricts the password credential, and Google login is
  // the person's own identity proof — the administrator who set the
  // password holds nothing here. Neither does the password's school
  // scope bind this path, for the same reason; and a self-service
  // password re-set in the session this login opens is what clears
  // the mark and lifts the scope.
  const candidates = await candidatesFor(ctx, person, "google");
  return issueForCandidates(
    ctx,
    person,
    candidates,
    schoolIdFromState ?? (input.schoolId?.trim() || undefined),
    "auth.google_login.success",
    "google",
  );
}

/**
 * Exchanges a selection token (or an existing session) for a session in
 * the chosen school. The school must be one of the person's current
 * candidates; anything else is the unconfirmed-membership refusal.
 */
export async function selectSchool(
  ctx: Ctx,
  personId: string,
  schoolId: string,
  authMethod: AuthMethod,
): Promise<Extract<LoginResult, { kind: "session" }>> {
  const person = await ctx.store.findPersonById(personId);
  if (!person) throw new AuthError(401, "認証が必要です");
  // The choice is judged against the same candidates the login
  // itself saw: a selection (or a school switch) that rests on a
  // scoped password cannot reach an out-of-scope school by naming
  // it here even though it was never offered (Issue #140).
  const candidates = await candidatesFor(ctx, person, authMethod);
  const result = await issueForCandidates(
    ctx,
    person,
    candidates,
    schoolId,
    "auth.school_select",
    authMethod,
  );
  if (result.kind !== "session") throw new AuthError(403, UNCONFIRMED_SCHOOL_MEMBERSHIP_MESSAGE);
  return result;
}

export interface MeResult {
  user: PersonSummary;
  school: SchoolSummary;
  /**
   * Every school the person may open with this session's proof —
   * the same candidates the login's selection step offers (Issue
   * #131). The signed-in screens use the list to offer a school
   * switch when there is more than one; a scoped password sees
   * only its in-scope school, exactly as at login (Issue #140).
   */
  schools: SchoolSummary[];
  teacherId: string | null;
  /** Existing credential only. Google sign-in never requires password setup. */
  hasPassword: boolean;
  /**
   * Whether the person's password is scoped to one school (Issue
   * #140, lifted by Issue #143's route). The login screens use it
   * to show the scope notice on the signed-in screen and to place
   * the re-set entry there. Only the fact is exposed — never which
   * school the password is scoped to.
   */
  passwordScopeRestricted: boolean;
  /**
   * Whether this session itself came from a Google login. The
   * screens use it together with the scope flag: the re-set that
   * lifts the scope needs no current password only in a Google
   * session (Issue #143). The method itself is all that is
   * exposed.
   */
  googleSession: boolean;
  /**
   * The person's per-product roles at the session's school (D-4).
   * The screens use it to offer the membership administration
   * screen (Issue #130) to administrators only — a person holding
   * Admin in either product is a school administrator, the same
   * judgment requireSchoolAdmin makes on the members API. Only the
   * roles are exposed; the administration itself is checked again
   * by that API on every call.
   */
  roles: { product: Product; role: Role }[];
  /**
   * Whether the person is a platform operator (Issue #417). For
   * showing the operator's section only: every operator call is
   * judged again on its own.
   */
  isSuperAdmin: boolean;
  /**
   * Whether this session is an operator's entry that stands (Issue
   * #417). For showing the way back to an ordinary session only,
   * like isSuperAdmin: no judgment rests on it.
   */
  operatorEntry: boolean;
}

/**
 * The current session's identity. The membership is re-checked on every
 * call (source: getUserFromToken refuses a token whose membership is no
 * longer confirmed), so a suspension or a period end invalidates an
 * existing token without waiting for its expiry.
 *
 * An operator-entry session (Issue #417) names a school the person
 * need not belong to: it answers that school with the effective role,
 * while `schools` stays the person's own, the way back. An entry that
 * no longer stands is 401 here, like an ended membership, so the
 * screens offer a fresh login instead of an error.
 */
export async function getMe(ctx: Ctx, claims: SessionClaims): Promise<MeResult> {
  const person = await ctx.store.findPersonById(claims.personId);
  if (!person) throw new AuthError(401, "認証が必要です");
  const candidates = await candidatesFor(ctx, person, authMethodOf(claims));
  let school: School | undefined;
  let teacherId: string | null = null;
  const roles: MeResult["roles"] = [];
  const membership = candidates.find((m) => m.schoolId === claims.schoolId);
  if (claims.operatorEntry) {
    const entry = await resolveOperatorEntry(ctx.config, ctx.store, claims);
    if (!entry) throw new AuthError(401, "認証が必要です");
    school = entry.school;
    // As in getAuthContext, the entry covers the schedule only; any
    // other product shows the role the person's own membership has.
    for (const product of PRODUCTS) {
      if (product === "schedule") {
        roles.push({ product, role: entry.role });
      } else if (membership) {
        const roleRow = await ctx.store.findProductRole(membership.id, product);
        if (roleRow) roles.push({ product, role: roleRow.role });
      }
    }
  } else {
    if (!membership) throw new AuthError(401, "認証が必要です");
    school = await ctx.store.findSchool(claims.schoolId);
    if (!school) throw new AuthError(401, "認証が必要です");
    teacherId = membership.teacherId;
    for (const product of PRODUCTS) {
      const roleRow = await ctx.store.findProductRole(membership.id, product);
      if (roleRow) roles.push({ product, role: roleRow.role });
    }
  }
  const candidateSchools = await ctx.store.findSchoolsByIds(candidates.map((m) => m.schoolId));
  const schoolById = new Map(candidateSchools.map((s) => [s.schoolId, s]));
  return {
    user: personSummary(person),
    school: schoolSummary(school),
    schools: candidates
      .map((m) => schoolById.get(m.schoolId))
      .filter((s): s is School => s !== undefined)
      .map(schoolSummary),
    teacherId,
    hasPassword: person.passwordHash !== null,
    passwordScopeRestricted: person.passwordScopeRestricted,
    googleSession: authMethodOf(claims) === "google",
    roles,
    isSuperAdmin: await ctx.store.isPlatformAdmin(person.id),
    // An entry that no longer stands was refused above.
    operatorEntry: claims.operatorEntry === true,
  };
}

export interface AuthContextResult {
  /** The platform's person id (the products' userId). */
  userId: string;
  schoolId: string;
  product: Product;
  role: Role;
  isSuperAdmin: boolean;
  teacherId: string | null;
  /**
   * The school's 校種 (Issue #158), read from the school row for
   * every context answer: null when the school has none recorded.
   * The products receive it through platform-client's AuthContext.
   */
  schoolType: SchoolType | null;
  /** Present only when an operator entered the school (Issue #417). */
  operatorEntry?: true;
}

function schoolTypeOf(school: School | undefined): SchoolType | null {
  const parsed = schoolTypeSchema.safeParse(school?.schoolType);
  return parsed.success ? parsed.data : null;
}

const PRODUCTS: readonly Product[] = ["schedule", "timetable"];

/**
 * The authorization context a product service asks for (Issue #6,
 * DESIGN-AUTH-TENANCY 4.1): the caller has already verified the session
 * token, so an unknown person is 401, while everything the token is
 * not entitled to — an unapproved or out-of-period membership, a
 * missing product role, a stopped or out-of-period entitlement — is
 * 403. The client distinguishes the two (4.8): 401 sends the person to
 * the login page, 403 shows why — each cause below words its own
 * message (Issue #131).
 *
 * An operator-entry session (Issue #417) is judged by
 * resolveOperatorEntry alone: no membership, role or entitlement.
 * The entry covers the schedule only; for any other product the same
 * session is judged by the person's memberships like everyone's.
 */
export async function getAuthContext(
  ctx: Ctx,
  claims: SessionClaims,
  productParam: string,
): Promise<AuthContextResult> {
  if (!PRODUCTS.includes(productParam as Product)) {
    throw new AuthError(400, "製品の指定が正しくありません");
  }
  const product = productParam as Product;

  const person = await ctx.store.findPersonById(claims.personId);
  if (!person) throw new AuthError(401, "認証が必要です");

  if (claims.operatorEntry && product === "schedule") {
    const entry = await resolveOperatorEntry(ctx.config, ctx.store, claims);
    if (!entry) {
      throw new AuthError(
        403,
        "運営者としての入室が確認できませんでした。ログイン画面から自分の学校を選び直してください。",
      );
    }
    return {
      userId: person.id,
      schoolId: entry.school.schoolId,
      product,
      role: entry.role,
      isSuperAdmin: true,
      teacherId: null,
      schoolType: schoolTypeOf(entry.school),
      operatorEntry: true,
    };
  }

  const candidates = await candidatesFor(ctx, person, authMethodOf(claims));
  const membership = candidates.find((m) => m.schoolId === claims.schoolId);
  // Each refusal names its cause in words the person can act on
  // (Issue #131): the products carry this message to their
  // "cannot open" screen as-is, so a bare 「権限がありません」
  // would leave the person unable to tell a lapsed contract from
  // a missing role.
  const productLabel = product === "schedule" ? "行事予定" : "時間割";
  if (!membership) {
    throw new AuthError(
      403,
      "この学校への所属が確認できませんでした。所属の承認や在籍の期間について、学校の管理者に相談してください。",
    );
  }

  const roleRow = await ctx.store.findProductRole(membership.id, product);
  if (!roleRow) {
    throw new AuthError(
      403,
      `この学校では、${productLabel}を使う役割が割り当てられていません。学校の管理者に相談してください。`,
    );
  }

  // The store returns only an entitlement in force today (active and
  // in period); a school with no such row is not entitled, whatever
  // old or future rows it may also hold.
  const entitlement = await ctx.store.findValidEntitlement(claims.schoolId, product, todayString());
  if (!entitlement) {
    throw new AuthError(
      403,
      `この学校では、${productLabel}の契約が有効ではありません。契約の期間が過ぎている可能性があります。学校の管理者に相談してください。`,
    );
  }

  const school = await ctx.store.findSchool(claims.schoolId);

  return {
    userId: person.id,
    schoolId: claims.schoolId,
    product,
    role: roleRow.role,
    isSuperAdmin: await ctx.store.isPlatformAdmin(person.id),
    teacherId: membership.teacherId,
    schoolType: schoolTypeOf(school),
  };
}

export interface OperatorStatusResult {
  /** The platform's person id. */
  userId: string;
  email: string;
  isSuperAdmin: true;
}

/**
 * Whether the session's person is a platform operator (Issue #406).
 * Unlike getAuthContext this deliberately ignores the membership,
 * the product role, the entitlement and the session's school: an
 * operator works across schools, so only the platform_admins row
 * counts, and the answer names no school. The row is read on every
 * call, so removing an operator takes effect at once.
 */
export async function getOperatorStatus(
  ctx: Ctx,
  claims: SessionClaims,
): Promise<OperatorStatusResult> {
  const person = await ctx.store.findPersonById(claims.personId);
  if (!person) throw new AuthError(401, "認証が必要です");
  if (!(await ctx.store.isPlatformAdmin(person.id))) {
    throw new AuthError(
      403,
      "運営者の権限が確認できませんでした。この操作は運営者として登録された人だけが利用できます。",
    );
  }
  return { userId: person.id, email: person.email, isSuperAdmin: true };
}

export interface OperatorSchool extends SchoolSummary {
  slug: string;
  schoolType: SchoolType | null;
}

/**
 * Every school an operator may enter (Issue #417), by name. A school
 * without a slug has no schedule address to open, so it is left out.
 */
export async function listOperatorSchools(
  ctx: Ctx,
  claims: SessionClaims,
): Promise<{ schools: OperatorSchool[] }> {
  await getOperatorStatus(ctx, claims);
  const schools = await ctx.store.listSchools();
  return {
    schools: schools.flatMap((school) =>
      school.slug
        ? [
            {
              schoolId: school.schoolId,
              name: school.name,
              slug: school.slug,
              schoolType: schoolTypeOf(school),
            },
          ]
        : [],
    ),
  };
}

/**
 * Issues an operator's entry session for a school (Issue #417). It
 * replaces the session the operator holds, as a school switch does,
 * and writes nothing but the audit row: no membership and no role. An
 * unknown school is a 403 like the other refusals, not a 404.
 */
export async function enterSchoolAsOperator(
  ctx: Ctx,
  claims: SessionClaims,
  schoolId: string,
): Promise<Extract<LoginResult, { kind: "session" }>> {
  const person = await ctx.store.findPersonById(claims.personId);
  if (!person) throw new AuthError(401, "認証が必要です");

  const refuse = async (summary: string, message: string): Promise<never> => {
    await audit(ctx, {
      personId: person.id,
      action: "auth.operator_entry.failure",
      summary,
    });
    throw new AuthError(403, message);
  };
  if (!(await ctx.store.isPlatformAdmin(person.id))) {
    return refuse(
      "運営者ではない",
      "運営者の権限が確認できませんでした。この操作は運営者として登録された人だけが利用できます。",
    );
  }
  if (!ctx.config.allowOperatorScheduleEntry) {
    return refuse("運営者の入室が無効", "運営者としての入室は、現在止められています。");
  }
  const school = await ctx.store.findSchool(schoolId);
  if (!school) {
    return refuse("指定された学校が確認できない", "指定された学校に入室できません。");
  }

  const token = signSessionToken(ctx.config, {
    personId: person.id,
    schoolId: school.schoolId,
    email: person.email,
    authMethod: authMethodOf(claims),
    operatorEntry: true,
  });
  await audit(ctx, {
    schoolId: school.schoolId,
    personId: person.id,
    action: "auth.operator_entry",
    summary: "運営者として入室",
  });
  return { kind: "session", token, user: personSummary(person), school: schoolSummary(school) };
}

/**
 * Sets a person's password (Issue #128): the setPassword of
 * school-timetable's routers/auth.ts, ported to HTTP+JSON. This is
 * the last step of the invited person's first-login flow — they sign
 * in first (Google, once an administrator has approved the
 * membership), then set the password that the password login uses.
 *
 * The judgments are the source's, adapted to the person/membership
 * split (8-2-1), where the password belongs to the person, not to a
 * school row:
 * - A session is required; a person sets their own password.
 * - Another person's password may be reset only by an administrator
 *   of the session's school (Admin in either product) or by a
 *   platform operator, and never for a platform operator (the
 *   source's SuperAdmin rule). For a school administrator there is a
 *   further condition, because the password belongs to the person
 *   and not to a school row: the reset is allowed only when every
 *   membership the target holds — approved or not, current or long
 *   ended — is at the administrator's own school. A person who also
 *   belongs (or once belonged) to another school is refused,
 *   otherwise an invitation to this school would hand its
 *   administrator the person's password at the other school too.
 * - When a password already exists, changing it as its owner needs
 *   the current password; an administrator's reset may omit it (when
 *   one is supplied, it must verify). One exception (Issue #143):
 *   while the password is scoped, the owner's re-set in a
 *   Google-login session needs no current password — Google is the
 *   proof of the person themselves, and demanding the current
 *   password there would lock the person out of the one route that
 *   lifts the scope whenever the administrator has already walked
 *   the forced change and the person never learned the password.
 *   A password session is not exempt: it rests on the scoped
 *   password itself, so the current password is still required
 *   there, as before.
 * - A reset by somebody else marks the person
 *   passwordChangeRequired (Issue #140): the password belongs to
 *   the person, so the copy the administrator knows must not stay
 *   usable — the next password login may only change it (see
 *   loginWithPassword). A change by the person themselves clears
 *   the mark.
 * - The same reset also scopes the password (Issue #140, the
 *   scope-limiting shape): from then on the password — and any
 *   password chained from it through the forced change, which the
 *   administrator can walk themselves — opens only the resetting
 *   administrator's school. An operator has no school, so an
 *   operator's reset scopes the password to no school at all. The
 *   scope lifts, and the mark clears, only when the person re-sets
 *   the password in a Google-login session: Google is the one
 *   proof of the person themselves that the administrator who set
 *   the password does not hold. A self-service change in a
 *   password session clears the mark but keeps the scope, because
 *   that session itself rests on the scoped password.
 * The password itself is never audited or logged — only the fact.
 */
export async function setPassword(
  ctx: Ctx,
  claims: SessionClaims,
  input: { personId?: string; currentPassword?: string; newPassword: string },
): Promise<{ success: true }> {
  const targetId = input.personId ?? claims.personId;
  const target = await ctx.store.findPersonById(targetId);
  if (!target) throw new AuthError(404, "ユーザーが見つかりません");
  const isSelf = targetId === claims.personId;

  // Set when somebody else resets the password: the school the new
  // password is scoped to (Issue #140). A school administrator's
  // reset scopes it to their own school; an operator has no school,
  // so theirs scopes it to null — no school at all.
  let resetScopeSchoolId: string | null | undefined;
  let resetByOperator = false;
  if (!isSelf) {
    const callerIsOperator = await ctx.store.isPlatformAdmin(claims.personId);
    if (callerIsOperator) {
      resetScopeSchoolId = null;
      resetByOperator = true;
    }
    if (!callerIsOperator) {
      const today = todayString();
      const callerMemberships = await ctx.store.listMemberships(claims.personId);
      const callerMembership = callerMemberships.find(
        (m) => m.schoolId === claims.schoolId && isMembershipCandidate(m, today),
      );
      let callerIsAdmin = false;
      if (callerMembership) {
        for (const product of PRODUCTS) {
          const role = await ctx.store.findProductRole(callerMembership.id, product);
          if (role?.role === "Admin") {
            callerIsAdmin = true;
            break;
          }
        }
      }
      if (!callerIsAdmin) throw new AuthError(403, "この操作を実行する権限がありません");
      const targetMemberships = await ctx.store.listMemberships(targetId);
      if (!targetMemberships.some((m) => m.schoolId === claims.schoolId)) {
        throw new AuthError(404, "ユーザーが見つかりません");
      }
      // listMemberships returns every membership regardless of
      // status or period, which is exactly what this judgment needs:
      // the password is the person's alone (8-2-1), so a membership
      // anywhere else — an approved second post, an enrolment that
      // ended years ago, an invitation not yet approved — means a
      // reset here would reach that other school as well.
      if (targetMemberships.some((m) => m.schoolId !== claims.schoolId)) {
        throw new AuthError(403, "他の学校にも所属している人のパスワードは変更できません");
      }
      if (await ctx.store.isPlatformAdmin(targetId)) {
        throw new AuthError(403, "運営者のパスワードは運営者だけが変更できます");
      }
      resetScopeSchoolId = claims.schoolId;
    }
  }

  // Issue #143: while the password is scoped, the owner's re-set
  // in a Google-login session is exempt from the current-password
  // requirement — Google already proved the person themselves, and
  // the administrator who set the password may have completed the
  // forced change, leaving the person with no password they know.
  // The exemption is narrow on purpose: it needs all three of
  // self, a Google session and the scope; a password session (which
  // rests on the scoped password) and an unscoped password both
  // keep the requirement.
  const googleScopeLift =
    isSelf && target.passwordScopeRestricted && authMethodOf(claims) === "google";

  if (target.passwordHash && !googleScopeLift) {
    if (isSelf || input.currentPassword !== undefined) {
      if (input.currentPassword === undefined) {
        throw new AuthError(400, "現在のパスワードを入力してください");
      }
      const ok = await verifyPassword(input.currentPassword, target.passwordHash);
      if (!ok) throw new AuthError(401, "現在のパスワードが正しくありません");
    }
    // An administrator resetting another member's password may omit
    // the current password (source behaviour).
  }

  const newHash = await hashPassword(input.newPassword);
  if (resetScopeSchoolId !== undefined) {
    // Somebody else's reset: the mark goes on, and the password is
    // scoped to the resetting administrator's school (null — no
    // school — for an operator).
    await ctx.store.setPasswordHash(targetId, newHash, {
      passwordChangeRequired: true,
      passwordScopeRestricted: true,
      passwordScopeSchoolId: resetScopeSchoolId,
    });
  } else if (authMethodOf(claims) === "google") {
    // The person's own re-set in a Google-login session: Google is
    // the one proof the administrator who set the previous password
    // does not hold, so the mark clears and the scope lifts.
    await ctx.store.setPasswordHash(targetId, newHash, {
      passwordChangeRequired: false,
      passwordScopeRestricted: false,
      passwordScopeSchoolId: null,
    });
  } else {
    // The person's own change in a password session: the mark
    // clears, but the scope stays as it was — this session itself
    // rests on the scoped password, so it cannot be the proof that
    // lifts the scope.
    await ctx.store.setPasswordHash(targetId, newHash, {
      passwordChangeRequired: false,
      passwordScopeRestricted: target.passwordScopeRestricted,
      passwordScopeSchoolId: target.passwordScopeSchoolId,
    });
  }
  await audit(ctx, {
    schoolId: claims.schoolId,
    personId: claims.personId,
    action: "auth.password.set",
    summary: isSelf
      ? "自分のパスワードを設定"
      : resetByOperator
        ? "運営者がパスワードを再設定"
        : "管理者がパスワードを再設定",
  });
  return { success: true };
}

/**
 * Completes the forced change (Issue #140): the one call a
 * password-change token authorizes. The token itself is the proof —
 * it is issued only by a password login that presented the
 * administrator-set password — so no current password is asked
 * again. The change clears the mark and the password the
 * administrator originally set is dead — but the school scope does
 * NOT lift here: the administrator who set the original password
 * can walk this very step themselves, so the changed password
 * stays confined to the administrator's school until the person
 * re-sets it in a Google-login session (see setPassword).
 * A token presented when no change is outstanding (already changed
 * through a session, say) is refused rather than silently becoming
 * a password change without the current password.
 */
export async function completePasswordChange(
  ctx: Ctx,
  personId: string,
  newPassword: string,
): Promise<{ success: true }> {
  const person = await ctx.store.findPersonById(personId);
  if (!person) throw new AuthError(404, "ユーザーが見つかりません");
  if (!person.passwordChangeRequired) {
    throw new AuthError(400, "パスワードの変更は必要ありません");
  }
  await ctx.store.setPasswordHash(personId, await hashPassword(newPassword), {
    passwordChangeRequired: false,
    passwordScopeRestricted: person.passwordScopeRestricted,
    passwordScopeSchoolId: person.passwordScopeSchoolId,
  });
  await audit(ctx, {
    personId,
    action: "auth.password.set",
    summary: "変更が必要なパスワードを変更",
  });
  return { success: true };
}
