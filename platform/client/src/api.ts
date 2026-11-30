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
  if (url.pathname === "/login" || url.pathname.startsWith("/login/")) return null;
  return url.pathname + url.search + url.hash;
}

/** Where a completed login lands: the return path when one was
 *  given (and accepted), else the chosen school's schedule page. */
export function afterLoginPath(returnPath: string | null, school: SchoolSummary): string {
  if (returnPath) return returnPath;
  return school.slug ? `/${school.slug}/schedule/` : "/";
}
