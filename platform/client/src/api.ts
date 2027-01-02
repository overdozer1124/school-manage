import type { SchoolType } from "@school-manage/calendar-types";

/**
 * The login screens' API口 (Issue #129): the only place the client
 * talks to the platform server. The endpoints are the login API of
 * Issue #5 / #128 under /platform/api/v1/auth, on the same domain
 * the page itself was delivered from (DESIGN-INTEGRATION 8-3-1), so
 * the session cookie rides along untouched.
 *
 * A login answer has three shapes, told apart by the body:
 * - { user, school } — a session was issued (cookie set).
 * - { schoolSelectionRequired: true, user, schools } — the person
 *   belongs to several schools and chooses one (selectSchool).
 * - { passwordChangeRequired: true, user } — Issue #140: an
 *   administrator or operator set this person's password, and it
 *   may not be used until the person changes it. No session and no
 *   school selection are offered; the server sets a restricted
 *   cookie (platform_change, scoped to the auth API, ten minutes)
 *   that authorizes only the change, and the only way forward is
 *   setPassword with { newPassword } — no currentPassword, the
 *   cookie itself is the proof. The server clears the cookie on
 *   success, and the person logs in again with the new password.
 *   The changed password is still scoped (Issue #140, the
 *   scope-limiting shape): it opens only the school of the
 *   administrator who set the original — no school at all when an
 *   operator set it — so the selection step after the fresh login
 *   lists only the schools in scope, a login that names an
 *   out-of-scope school is refused with the 403 notice below, and
 *   the scope lifts only when the person re-sets the password in
 *   a Google-login session. The screens need no branch for any of
 *   this: they render the schools the server returns, and show
 *   the server's 403 wording as the notice. The signed-in screen
 *   adds the re-set entry (Issue #143): /me reports whether the
 *   password is scoped and whether the session is Google's, and
 *   only in a Google session under a scope may the re-set omit
 *   the current password — the server judges the rest.
 * Failures are { error } with the status: 401 is a credential
 * failure (the server words a wrong password and an unknown email
 * identically), 403 is the unconfirmed-membership notice (invited,
 * suspended or out of period — the server folds them into one
 * message), anything else is shown as it came.
 */

export interface UserSummary {
  id: string;
  name: string;
  email: string;
}

export interface SchoolSummary {
  schoolId: string;
  name: string;
  slug: string | null;
}

/** A school an operator may enter (Issue #417): the server lists
 *  only schools with a slug, so each has a schedule to open. */
export interface OperatorSchool extends SchoolSummary {
  slug: string;
  schoolType: SchoolType | null;
}

export type LoginOutcome =
  | { kind: "session"; user: UserSummary; school: SchoolSummary }
  | { kind: "selection"; user: UserSummary; schools: SchoolSummary[] }
  | { kind: "password-change-required"; user: UserSummary };

export interface MeResult {
  user: UserSummary;
  school: SchoolSummary;
  /**
   * Every school the person may open with this session (Issue
   * #131): the signed-in screen offers the school switch when
   * there is more than one. A scoped password's list holds only
   * its in-scope school, as at login (Issue #140).
   */
  schools: SchoolSummary[];
  teacherId: string | null;
  hasPassword: boolean;
  /**
   * Whether the person's password is scoped to one school (Issue
   * #140). The signed-in screen shows the scope notice and the
   * re-set entry from this; which school it is scoped to never
   * reaches the client.
   */
  passwordScopeRestricted: boolean;
  /** Whether this session came from a Google login (Issue #143). */
  googleSession: boolean;
  /**
   * The person's per-product roles at the session's school. The
   * signed-in screen offers the membership administration screen
   * (Issue #130) only to a school administrator — Admin in either
   * product, the server's own judgment on the members API.
   */
  roles: MemberRoleView[];
  /**
   * Whether the person is a platform operator (Issue #417). Only
   * for showing the operator's section: the server judges every
   * operator call again.
   */
  isSuperAdmin: boolean;
  /**
   * Whether this session is an operator's entry (Issue #417). Only
   * for offering the way back to an ordinary session.
   */
  operatorEntry: boolean;
}

/** One product's role for a member (D-4: roles are per product). */
export interface MemberRoleView {
  product: "schedule" | "timetable";
  role: "Admin" | "Editor" | "Viewer";
}

/** Whether the /me describes a school administrator (Issue #130). */
export function isSchoolAdmin(me: MeResult): boolean {
  return me.roles.some((entry) => entry.role === "Admin");
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const AUTH_BASE = "/platform/api/v1/auth";
const API_BASE = "/platform/api/v1";

/**
 * One membership as the administration API returns it (Issue
 * #128's MemberView): the person, the membership's state and
 * enrolment period, the shared staff-master link, and the
 * per-product roles.
 */
export interface MemberView {
  membershipId: string;
  personId: string;
  email: string;
  displayName: string;
  status: "invited" | "approved" | "suspended";
  approvedAt: string | null;
  approvedBy: string | null;
  startsOn: string | null;
  endsOn: string | null;
  teacherId: string | null;
  roles: MemberRoleView[];
}

export interface BulkInput {
  preview: boolean;
  startsOn?: string;
  approve: boolean;
  rows: (InviteMemberInput & { name: string; extraColumns?: boolean; teacherId?: string })[];
}
export type StaffChoice = { id: string; shortName: string; name: string };
export interface BulkResult {
  reason?: string;
  member?: MemberView;
  candidates?: StaffChoice[];
}

export interface InviteMemberInput {
  email: string;
  name?: string;
  roles: MemberRoleView[];
  startsOn?: string;
}

/**
 * The membership administration screens' API口 (Issue #130): the
 * members API of Issue #128 under /platform/api/v1/members. Every
 * call is checked again by the server — only an administrator of
 * the session's school may use it, and the school is always the
 * session's own. A refusal arrives as an ApiError whose message is
 * the server's wording (403 権限がありません, 409 for a state
 * conflict such as removing the school's last administrator), and
 * the screens show it as it came.
 */
export interface MembersApi {
  staff(): Promise<StaffChoice[]>;
  bulk(input: BulkInput): Promise<{ items: BulkResult[]; startsOn: string }>;
  list(): Promise<MemberView[]>;
  invite(input: InviteMemberInput): Promise<MemberView>;
  approve(membershipId: string): Promise<MemberView>;
  suspend(membershipId: string): Promise<MemberView>;
  unsuspend(membershipId: string): Promise<MemberView>;
  end(membershipId: string, endsOn: string): Promise<MemberView>;
  setRole(
    membershipId: string,
    product: MemberRoleView["product"],
    role: MemberRoleView["role"] | null,
  ): Promise<MemberView>;
  setTeacher(membershipId: string, teacherId: string | null): Promise<MemberView>;
}

async function callApi<T>(
  fetchImpl: typeof fetch,
  base: string,
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: T }> {
  const res = await fetchImpl(`${base}${path}`, {
    ...init,
    // The session cookie is the credential; it must ride along.
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new ApiError(res.status, body.error ?? "サーバーエラーが発生しました");
  }
  return { status: res.status, body };
}

export function createMembersApi(fetchImpl: typeof fetch = fetch): MembersApi {
  async function memberCall(path: string, init?: RequestInit): Promise<MemberView> {
    const { body } = await callApi<MemberView>(fetchImpl, API_BASE, path, init);
    return body;
  }
  const post = (payload?: unknown): RequestInit => ({
    method: "POST",
    body: JSON.stringify(payload ?? {}),
  });
  return {
    async staff() {
      return (await callApi<{ items: StaffChoice[] }>(fetchImpl, API_BASE, "/masters/staff")).body
        .items;
    },
    async list() {
      const { body } = await callApi<{ items: MemberView[] }>(fetchImpl, API_BASE, "/members");
      return body.items;
    },
    async bulk(input) {
      return (
        await callApi<{ items: BulkResult[]; startsOn: string }>(
          fetchImpl,
          API_BASE,
          "/members/bulk",
          post(input),
        )
      ).body;
    },
    invite: (input) => memberCall("/members/invite", post(input)),
    approve: (membershipId) => memberCall(`/members/${membershipId}/approve`, post()),
    suspend: (membershipId) => memberCall(`/members/${membershipId}/suspend`, post()),
    unsuspend: (membershipId) => memberCall(`/members/${membershipId}/unsuspend`, post()),
    end: (membershipId, endsOn) => memberCall(`/members/${membershipId}/end`, post({ endsOn })),
    async setRole(membershipId, product, role) {
      return memberCall(`/members/${membershipId}/roles`, {
        method: "PUT",
        body: JSON.stringify({ product, role }),
      });
    },
    async setTeacher(membershipId, teacherId) {
      return memberCall(`/members/${membershipId}/teacher`, {
        method: "PUT",
        body: JSON.stringify({ teacherId }),
      });
    },
  };
}

/** The URL an invited person is handed: the login page itself
 *  (Issue #128 — the administrator passes it to the invitee; the
 *  invitee signs in there with the invited address). */
export function loginPageUrl(): string {
  return `${window.location.origin}/platform/login`;
}

interface RawLoginBody {
  user?: UserSummary;
  school?: SchoolSummary;
  schools?: SchoolSummary[];
  schoolSelectionRequired?: boolean;
  passwordChangeRequired?: boolean;
  error?: string;
}

function toOutcome(body: RawLoginBody): LoginOutcome {
  if (body.passwordChangeRequired && body.user) {
    return { kind: "password-change-required", user: body.user };
  }
  if (body.schoolSelectionRequired && body.user && body.schools) {
    return { kind: "selection", user: body.user, schools: body.schools };
  }
  if (body.user && body.school) {
    return { kind: "session", user: body.user, school: body.school };
  }
  throw new ApiError(500, "サーバーからの応答が正しくありません");
}

export interface LoginApi {
  login(email: string, password: string): Promise<LoginOutcome>;
  googleAuthUrl(redirectUri: string): Promise<string>;
  googleCallback(code: string, state: string, redirectUri: string): Promise<LoginOutcome>;
  selectSchool(schoolId: string): Promise<LoginOutcome>;
  setPassword(newPassword: string, currentPassword?: string): Promise<void>;
  /** The current session's identity, or null when there is none. */
  me(): Promise<MeResult | null>;
  logout(): Promise<void>;
  /** Every school an operator may enter (Issue #417). */
  operatorSchools(): Promise<OperatorSchool[]>;
  /** Replaces the session with an operator's entry to the school. */
  enterAsOperator(schoolId: string): Promise<void>;
}

export function createLoginApi(fetchImpl: typeof fetch = fetch): LoginApi {
  async function call<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
    const res = await fetchImpl(`${AUTH_BASE}${path}`, {
      ...init,
      // The session, selection and password-change cookies are
      // the credentials; they must ride along on every call.
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new ApiError(res.status, body.error ?? "サーバーエラーが発生しました");
    }
    return { status: res.status, body };
  }

  async function loginCall(path: string, payload: unknown): Promise<LoginOutcome> {
    const { body } = await call<RawLoginBody>(path, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return toOutcome(body);
  }

  return {
    login: (email, password) => loginCall("/login", { email, password }),
    async googleAuthUrl(redirectUri) {
      const { body } = await call<{ authUrl?: string }>("/google/url", {
        method: "POST",
        body: JSON.stringify({ redirectUri }),
      });
      if (!body.authUrl) throw new ApiError(500, "サーバーからの応答が正しくありません");
      return body.authUrl;
    },
    googleCallback: (code, state, redirectUri) =>
      loginCall("/google/callback", { code, state, redirectUri }),
    selectSchool: (schoolId) => loginCall("/select-school", { schoolId }),
    async setPassword(newPassword, currentPassword) {
      await call("/set-password", {
        method: "POST",
        body: JSON.stringify({
          newPassword,
          ...(currentPassword !== undefined ? { currentPassword } : {}),
        }),
      });
    },
    async me() {
      try {
        const { body } = await call<MeResult>("/me");
        return body;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    async logout() {
      await call("/logout", { method: "POST", body: JSON.stringify({}) });
    },
    async operatorSchools() {
      const { body } = await call<{ schools?: OperatorSchool[] }>("/operator/schools");
      if (!body.schools) throw new ApiError(500, "サーバーからの応答が正しくありません");
      return body.schools;
    },
    async enterAsOperator(schoolId) {
      await call("/operator-entry", { method: "POST", body: JSON.stringify({ schoolId }) });
    },
  };
}

/**
 * The page a login returns to. Only a path on this domain is
 * accepted: an absolute URL, a protocol-relative //host path, or a
 * backslash trick would send the freshly signed-in person to
 * another site (an open redirect), so anything of the sort is
 * ignored and the caller falls back to the school's own page. The
 * login page itself is never a destination — returning there after
 * a login would loop.
 *
 * The judgment is made on the parsed URL, not on the string's
 * shape: browsers strip tab and newline characters out of a URL
 * before interpreting it, so a value like "/\t/evil.example" looks
 * like a same-domain path as a string but is read as
 * "//evil.example" when navigated to. Parsing the value against
 * this origin and comparing origins judges the value the way the
 * browser will read it, whatever characters it hides.
 */
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value.startsWith("/")) return null;
  let url: URL;
  try {
    url = new URL(value, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === "/platform/login" || url.pathname.startsWith("/platform/login/")) {
    return null;
  }
  return url.pathname + url.search + url.hash;
}

/**
 * "/" when the person came to the login screens from the top page,
 * else null. The top page's login links carry no return path; a login
 * begun there goes back to "/", which offers the signed-in person the
 * schedule and the timetable (Issue #370). A browser that hides the
 * referrer lands on the schedule, as a login begun elsewhere does.
 */
export function topReturnPath(referrer: string): string | null {
  if (!URL.canParse(referrer)) return null;
  const url = new URL(referrer);
  return url.origin === window.location.origin && url.pathname === "/" ? "/" : null;
}

/** Where a completed login lands: the return path when one was
 *  given (and accepted), else the chosen school's schedule page. */
export function afterLoginPath(returnPath: string | null, school: SchoolSummary): string {
  if (returnPath) return returnPath;
  return school.slug ? `/${school.slug}/schedule/` : "/";
}
