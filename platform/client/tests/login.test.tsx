import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import {
  ApiError,
  createLoginApi,
  type LoginApi,
  type LoginOutcome,
  type MeResult,
  type OperatorSchool,
  type SchoolSummary,
  type UserSummary,
} from "../src/api";

// The login screens (Issue #129) against a fake API口: the flow's
// steps — password login, the Google start and callback, the
// school choice, the unconfirmed-membership notice, passwordless Google login, and the change an
// administrator-set password demands (Issue #140) — are walked
// here without a server.

const user: UserSummary = { id: "p-1", name: "山田先生", email: "yamada@example.jp" };
const schoolA: SchoolSummary = { schoolId: "s-a", name: "A学校", slug: "school-a" };
const schoolB: SchoolSummary = { schoolId: "s-b", name: "B学校", slug: "school-b" };

const sessionA: LoginOutcome = { kind: "session", user, school: schoolA };
const meWithPassword: MeResult = {
  user,
  school: schoolA,
  schools: [schoolA],
  teacherId: null,
  hasPassword: true,
  passwordScopeRestricted: false,
  googleSession: false,
  roles: [],
  isSuperAdmin: false,
  operatorEntry: false,
};
const meTwoSchools: MeResult = { ...meWithPassword, schools: [schoolA, schoolB] };

function fakeApi(overrides: Partial<LoginApi> = {}): LoginApi {
  return {
    login: vi.fn(async () => {
      throw new Error("login is not scripted");
    }),
    googleAuthUrl: vi.fn(async () => "https://accounts.google.com/o/oauth2/v2/auth?fake=1"),
    googleCallback: vi.fn(async () => {
      throw new Error("googleCallback is not scripted");
    }),
    selectSchool: vi.fn(async () => {
      throw new Error("selectSchool is not scripted");
    }),
    setPassword: vi.fn(async () => {}),
    me: vi.fn(async () => null),
    logout: vi.fn(async () => {}),
    operatorSchools: vi.fn(async () => []),
    enterAsOperator: vi.fn(async () => {}),
    ...overrides,
  };
}

/**
 * The /me the flow sees after a login: the page's first probe (on
 * load, before any login) must find no session, and the check
 * after a session is issued finds the person.
 */
function meAfterLogin(me: MeResult) {
  return vi.fn().mockResolvedValueOnce(null).mockResolvedValue(me);
}

function renderApp(api: LoginApi, url = "/platform/login") {
  window.history.pushState({}, "", url);
  const navigate = vi.fn();
  render(<App api={api} navigate={navigate} />);
  return { navigate };
}

async function fillAndSubmitLogin() {
  fireEvent.change(await screen.findByLabelText("メールアドレス"), {
    target: { value: "yamada@example.jp" },
  });
  fireEvent.change(screen.getByLabelText("パスワード"), {
    target: { value: "password-1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "ログイン" }));
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.pushState({}, "", "/platform/login");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Makes the login screens believe the person followed a link there. */
function arriveFrom(path: string) {
  vi.spyOn(document, "referrer", "get").mockReturnValue(`${window.location.origin}${path}`);
}

it("shows the public privacy policy without a session", () => {
  const api = fakeApi();
  const { navigate } = renderApp(api, "/platform/privacy-policy");

  expect(screen.getByRole("heading", { name: "プライバシーポリシー" })).toBeVisible();
  expect(screen.getByText("問い合わせ先：overdozer@gmail.com")).toBeVisible();
  expect(screen.getByText("制定日：2026年12月21日")).toBeVisible();
  expect(api.me).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

describe("password login", () => {
  it("logs in and returns to the page the person came from", async () => {
    const api = fakeApi({
      login: vi.fn(async () => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(api, "/platform/login?return=/school-a/schedule/");
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(api.login).toHaveBeenCalledWith("yamada@example.jp", "password-1");
  });

  it("falls back to the school's page when no return path was given", async () => {
    const api = fakeApi({
      login: vi.fn(async () => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(api);
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
  });

  it("returns to the top page's choice when the login began there (Issue #370)", async () => {
    arriveFrom("/");
    const api = fakeApi({
      login: vi.fn(async () => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(api);
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
  });

  it("keeps an explicit return path even when the top page is the referrer", async () => {
    arriveFrom("/");
    const api = fakeApi({
      login: vi.fn(async () => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(api, "/platform/login?return=/school-a/schedule/");
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
  });

  it("ignores a return path that names another domain", async () => {
    const api = fakeApi({
      login: vi.fn(async () => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(
      api,
      `/platform/login?return=${encodeURIComponent("https://evil.example/phish")}`,
    );
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(navigate).not.toHaveBeenCalledWith(expect.stringContaining("evil.example"));
  });

  it("ignores a return path with a hidden tab before a second slash", async () => {
    // The crafted link's %09 decodes to a tab; a browser strips
    // it on navigation and would read the value as
    // "//evil.example". The login must fall back to the school's
    // own page instead.
    const api = fakeApi({
      login: vi.fn(async () => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(api, "/platform/login?return=/%09/evil.example");
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(navigate).not.toHaveBeenCalledWith(expect.stringContaining("evil.example"));
  });

  it("shows the server's wording for a wrong password and stays on the form", async () => {
    // The server words a wrong password and an unknown email
    // identically; the screen shows what it was given, as an
    // inline error, not the notice.
    const api = fakeApi({
      login: vi.fn(async () => {
        throw new ApiError(401, "メールアドレスまたはパスワードが正しくありません");
      }),
    });
    renderApp(api);
    await fillAndSubmitLogin();
    expect(
      await screen.findByText("メールアドレスまたはパスワードが正しくありません"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("メールアドレス")).toBeInTheDocument();
  });
});

describe("the unconfirmed-membership notice", () => {
  it("shows the notice when no membership can be used", async () => {
    // Invited (not yet approved), suspended and out-of-period
    // memberships all arrive as this one 403 message.
    const message =
      "このアカウントは学校への所属が確認されていません。学校の管理者にユーザー登録を依頼してください。生徒用の公開時間割は公開用 URL からご覧ください。";
    const api = fakeApi({
      login: vi.fn(async () => {
        throw new ApiError(403, message);
      }),
    });
    renderApp(api);
    await fillAndSubmitLogin();
    expect(
      await screen.findByRole("heading", { name: "ログインできませんでした" }),
    ).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ログイン画面に戻る" }));
    expect(await screen.findByLabelText("メールアドレス")).toBeInTheDocument();
  });
});

describe("school selection", () => {
  it("offers the schools, then completes the login with the chosen one", async () => {
    const api = fakeApi({
      login: vi.fn(async (): Promise<LoginOutcome> => ({
        kind: "selection",
        user,
        schools: [schoolA, schoolB],
      })),
      selectSchool: vi.fn(async (): Promise<LoginOutcome> => ({
        kind: "session",
        user,
        school: schoolB,
      })),
      me: meAfterLogin({ ...meWithPassword, school: schoolB }),
    });
    const { navigate } = renderApp(api, "/platform/login?return=/school-b/schedule/");
    await fillAndSubmitLogin();
    expect(await screen.findByRole("heading", { name: "学校の選択" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "B学校" }));
    await waitFor(() => expect(api.selectSchool).toHaveBeenCalledWith("s-b"));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-b/schedule/"));
  });
});

describe("school selection under a scoped password (Issue #140)", () => {
  it("offers only the schools the server returns, never more", async () => {
    // A password an administrator set is scoped to that
    // administrator's school: the server answers the login with
    // just that school, and the screen offers exactly what it was
    // given — the other school the person belongs to never shows.
    const api = fakeApi({
      login: vi.fn(async (): Promise<LoginOutcome> => ({
        kind: "selection",
        user,
        schools: [schoolA],
      })),
      selectSchool: vi.fn(async (): Promise<LoginOutcome> => sessionA),
      me: meAfterLogin(meWithPassword),
    });
    const { navigate } = renderApp(api);
    await fillAndSubmitLogin();
    expect(await screen.findByRole("heading", { name: "学校の選択" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A学校" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "B学校" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "A学校" }));
    await waitFor(() => expect(api.selectSchool).toHaveBeenCalledWith("s-a"));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
  });

  it("shows the notice when the chosen school is refused", async () => {
    // Naming a school the password may not open — an out-of-scope
    // school, or a membership that changed mid-flow — is refused
    // with the server's 403 wording, shown as the notice.
    const message =
      "このアカウントは学校への所属が確認されていません。学校の管理者にユーザー登録を依頼してください。生徒用の公開時間割は公開用 URL からご覧ください。";
    const api = fakeApi({
      login: vi.fn(async (): Promise<LoginOutcome> => ({
        kind: "selection",
        user,
        schools: [schoolA, schoolB],
      })),
      selectSchool: vi.fn(async () => {
        throw new ApiError(403, message);
      }),
    });
    renderApp(api);
    await fillAndSubmitLogin();
    expect(await screen.findByRole("heading", { name: "学校の選択" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "B学校" }));
    expect(
      await screen.findByRole("heading", { name: "ログインできませんでした" }),
    ).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
  });
});

describe("Google login", () => {
  it("starts by asking the API for the Google URL and going there", async () => {
    const api = fakeApi();
    const { navigate } = renderApp(api, "/platform/login?return=/school-a/schedule/");
    fireEvent.click(await screen.findByRole("button", { name: "Googleでログイン" }));
    await waitFor(() =>
      expect(api.googleAuthUrl).toHaveBeenCalledWith(`${window.location.origin}/platform/login`),
    );
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?fake=1"),
    );
    // The return path rides in sessionStorage across the round
    // trip: Google returns to a bare /platform/login.
    expect(window.sessionStorage.getItem("platform-login-return")).toBe("/school-a/schedule/");
  });

  it("completes the callback and returns to the stashed page", async () => {
    window.sessionStorage.setItem("platform-login-return", "/school-a/schedule/");
    const api = fakeApi({
      googleCallback: vi.fn(async () => sessionA),
      me: vi.fn(async () => meWithPassword),
    });
    const { navigate } = renderApp(api, "/platform/login?code=fake-code&state=fake-state");
    await waitFor(() =>
      expect(api.googleCallback).toHaveBeenCalledWith(
        "fake-code",
        "fake-state",
        `${window.location.origin}/platform/login`,
      ),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
  });
});

describe("Google sessions (Issue #281)", () => {
  it("continues directly after the callback without a password", async () => {
    const api = fakeApi({
      googleCallback: vi.fn(async () => sessionA),
      me: vi.fn(async () => ({ ...meWithPassword, googleSession: true, hasPassword: false })),
    });
    const { navigate } = renderApp(api, "/platform/login?code=fake-code&state=fake-state");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(screen.queryByText(/パスワード/)).not.toBeInTheDocument();
    expect(api.setPassword).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "shows no setup prompt on return with hasPassword=%s",
    async (hasPassword) => {
      renderApp(
        fakeApi({
          me: vi.fn(async () => ({ ...meWithPassword, googleSession: true, hasPassword })),
        }),
      );
      expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeVisible();
      if (hasPassword) expect(screen.getByText("パスワードを設定し直す")).not.toBeVisible();
      expect(screen.queryByText(/入れる学校が限られています/)).toBeNull();
      if (!hasPassword) expect(screen.queryByText(/パスワード/)).toBeNull();
    },
  );
});

describe("the change an administrator-set password demands (Issue #140)", () => {
  it("shows the change form before any school choice, then returns to the login form", async () => {
    const api = fakeApi({
      login: vi.fn(async (): Promise<LoginOutcome> => ({ kind: "password-change-required", user })),
    });
    renderApp(api);
    await fillAndSubmitLogin();
    expect(
      await screen.findByRole("heading", { name: "パスワードの変更が必要です" }),
    ).toBeInTheDocument();
    // No school selection and no skipping: the change is the only
    // way forward.
    expect(screen.queryByRole("heading", { name: "学校の選択" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "後で設定する" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("新しいパスワード"), {
      target: { value: "my-own-password" },
    });
    fireEvent.change(screen.getByLabelText("新しいパスワード（確認）"), {
      target: { value: "my-own-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "変更する" }));
    await waitFor(() => expect(api.setPassword).toHaveBeenCalledWith("my-own-password"));
    expect(
      await screen.findByText("パスワードを変更しました。新しいパスワードでログインしてください。"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("メールアドレス")).toBeInTheDocument();
  });

  it("after the change, a fresh login with the new password reaches the administrator's school", async () => {
    // The scope-limiting shape (Issue #140): the changed password
    // opens the school of the administrator who set the original,
    // so the fresh login the screen returns to is answered with
    // that school's session directly — no wider choice appears.
    const login = vi
      .fn()
      .mockResolvedValueOnce({ kind: "password-change-required", user } satisfies LoginOutcome)
      .mockResolvedValue(sessionA);
    const api = fakeApi({ login, me: meAfterLogin(meWithPassword) });
    const { navigate } = renderApp(api);
    await fillAndSubmitLogin();
    expect(
      await screen.findByRole("heading", { name: "パスワードの変更が必要です" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/変更後のパスワードで入れる学校は限られます/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("新しいパスワード"), {
      target: { value: "my-own-password" },
    });
    fireEvent.change(screen.getByLabelText("新しいパスワード（確認）"), {
      target: { value: "my-own-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "変更する" }));
    expect(
      await screen.findByText("パスワードを変更しました。新しいパスワードでログインしてください。"),
    ).toBeInTheDocument();
    await fillAndSubmitLogin();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(screen.queryByRole("heading", { name: "学校の選択" })).not.toBeInTheDocument();
  });
});

describe("the signed-in screen's password re-set (Issue #143)", () => {
  it("offers the re-set entry, and an ordinary change asks for the current password", async () => {
    const api = fakeApi({ me: vi.fn(async () => meWithPassword) });
    renderApp(api);
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    // No scope, no notice: just the entry.
    expect(screen.queryByText(/入れる学校が限られています/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "パスワードを設定し直す" }));
    expect(
      await screen.findByRole("heading", { name: "パスワードの設定し直し" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("今のパスワード"), {
      target: { value: "password-1" },
    });
    fireEvent.change(screen.getByLabelText("新しいパスワード"), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.change(screen.getByLabelText("新しいパスワード（確認）"), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.click(screen.getByRole("button", { name: "設定し直す" }));
    await waitFor(() =>
      expect(api.setPassword).toHaveBeenCalledWith("brand-new-pass", "password-1"),
    );
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(screen.getByText("パスワードを設定し直しました。")).toBeInTheDocument();
  });

  it("keeps scope lifting available on request without prompting Google users", async () => {
    const scopedGoogle: MeResult = {
      ...meWithPassword,
      passwordScopeRestricted: true,
      googleSession: true,
    };
    const me = vi.fn().mockResolvedValueOnce(scopedGoogle).mockResolvedValue(meWithPassword);
    const api = fakeApi({ me });
    renderApp(api);
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(screen.queryByText(/入れる学校が限られています/)).toBeNull();
    expect(screen.getByText("パスワードを設定し直す")).not.toBeVisible();
    fireEvent.click(screen.getByText("アカウント設定"));
    fireEvent.click(screen.getByRole("button", { name: "パスワードを設定し直す" }));
    expect(
      await screen.findByRole("heading", { name: "パスワードの設定し直し" }),
    ).toBeInTheDocument();
    // Google is the proof: no current-password field is offered.
    expect(screen.queryByLabelText("今のパスワード")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("新しいパスワード"), {
      target: { value: "my-own-pass-1" },
    });
    fireEvent.change(screen.getByLabelText("新しいパスワード（確認）"), {
      target: { value: "my-own-pass-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "設定し直す" }));
    await waitFor(() => expect(api.setPassword).toHaveBeenCalledWith("my-own-pass-1"));
    // Back on the signed-in screen, the refreshed /me shows the
    // scope gone.
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(screen.queryByText(/入れる学校が限られています/)).not.toBeInTheDocument();
    expect(screen.getByText("パスワードを設定し直しました。")).toBeInTheDocument();
  });

  it("in a password session the notice says the scope lifts only through Google, and the re-set asks for the current password", async () => {
    const scopedPassword: MeResult = { ...meWithPassword, passwordScopeRestricted: true };
    const api = fakeApi({ me: vi.fn(async () => scopedPassword) });
    renderApp(api);
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(
      screen.getByText(/限りは、Googleでログインしたときにパスワードを設定し直すと外れます/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "パスワードを設定し直す" }));
    expect(
      await screen.findByRole("heading", { name: "パスワードの設定し直し" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/今設定し直しても限りは外れません/)).toBeInTheDocument();
    expect(screen.getByLabelText("今のパスワード")).toBeInTheDocument();
  });
});

describe("the signed-in screen's school switch (Issue #131)", () => {
  it("offers the switch only at several schools, and choosing switches the session", async () => {
    const sessionB: LoginOutcome = { kind: "session", user, school: schoolB };
    const api = fakeApi({
      me: vi.fn(async () => meTwoSchools),
      selectSchool: vi.fn(async () => sessionB),
    });
    const { navigate } = renderApp(api);
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "学校を選び直す" }));
    expect(await screen.findByRole("heading", { name: "学校の選択" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "B学校" }));
    await waitFor(() => expect(api.selectSchool).toHaveBeenCalledWith("s-b"));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-b/schedule/"));
  });

  it("does not offer the switch to a person at one school", async () => {
    const api = fakeApi({ me: vi.fn(async () => meWithPassword) });
    renderApp(api);
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "学校を選び直す" })).not.toBeInTheDocument();
  });
});

describe("the operator's section (Issue #417)", () => {
  const heading = "運営者として入室する学校";
  const operatorMe: MeResult = { ...meWithPassword, isSuperAdmin: true };
  const schools: OperatorSchool[] = [
    { ...schoolA, slug: "school-a", schoolType: "elementary" },
    { schoolId: "s-c", name: "C学校", slug: "school-c", schoolType: "junior_high" },
    { schoolId: "s-d", name: "D学校", slug: "school-d", schoolType: null },
  ];
  const openC = { name: "C学校の行事予定表を開く" };

  function operatorApi(overrides: Partial<LoginApi> = {}) {
    return fakeApi({
      me: vi.fn(async () => operatorMe),
      operatorSchools: vi.fn(async () => schools),
      ...overrides,
    });
  }

  it("lists every school with its type under a heading of its own", async () => {
    renderApp(operatorApi());
    const section = await screen.findByRole("region", { name: heading });
    const items = await within(section).findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "A学校小学校行事予定表を開く",
      "C学校中学校行事予定表を開く",
      "D学校行事予定表を開く",
    ]);
  });

  it("shows nothing to others, and does not ask for the schools", async () => {
    const api = operatorApi({ me: vi.fn(async () => meTwoSchools) });
    renderApp(api);
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(screen.queryByText(heading)).not.toBeInTheDocument();
    expect(api.operatorSchools).not.toHaveBeenCalled();
  });

  it("enters the chosen school and opens its schedule, whatever the return path", async () => {
    const api = operatorApi();
    const { navigate } = renderApp(api, "/platform/login?return=/school-a/schedule/");
    fireEvent.click(await screen.findByRole("button", openC));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-c/schedule/"));
    expect(api.enterAsOperator).toHaveBeenCalledWith("s-c");
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("shows the server's reason when the entry is refused, and stays", async () => {
    const api = operatorApi({
      enterAsOperator: vi.fn(async () => {
        throw new ApiError(403, "運営者としての入室は、現在止められています。");
      }),
    });
    const { navigate } = renderApp(api);
    fireEvent.click(await screen.findByRole("button", openC));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "C学校に入室できませんでした。運営者としての入室は、現在止められています。",
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", openC)).toBeEnabled();
  });

  it("explains a lost connection in its own words", async () => {
    const api = operatorApi({
      enterAsOperator: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    });
    renderApp(api);
    fireEvent.click(await screen.findByRole("button", openC));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("通信できませんでした");
    expect(alert).not.toHaveTextContent("Failed to fetch");
  });

  it("keeps a failed list inside the section and reads it again on request", async () => {
    const operatorSchools = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(500, "サーバーエラーが発生しました"))
      .mockResolvedValue(schools);
    renderApp(operatorApi({ operatorSchools }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "学校の一覧を読み込めませんでした。サーバーエラーが発生しました",
    );
    expect(screen.getByRole("button", { name: "A学校の画面を開く" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    expect(await screen.findByRole("button", openC)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers the way back to the operator's only school while inside another", async () => {
    const api = operatorApi({
      me: vi.fn(async () => ({
        ...operatorMe,
        school: { schoolId: "s-c", name: "C学校", slug: "school-c" },
        operatorEntry: true,
      })),
      selectSchool: vi.fn(async () => sessionA),
    });
    const { navigate } = renderApp(api);
    fireEvent.click(await screen.findByRole("button", { name: "学校を選び直す" }));
    fireEvent.click(await screen.findByRole("button", { name: "A学校" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(api.selectSchool).toHaveBeenCalledWith("s-a");
  });

  it("offers the way back after entering the operator's own only school", async () => {
    const api = operatorApi({
      me: vi.fn(async () => ({ ...operatorMe, operatorEntry: true })),
      selectSchool: vi.fn(async () => sessionA),
    });
    const { navigate } = renderApp(api);
    fireEvent.click(await screen.findByRole("button", { name: "学校を選び直す" }));
    fireEvent.click(await screen.findByRole("button", { name: "A学校" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/school-a/schedule/"));
    expect(api.selectSchool).toHaveBeenCalledWith("s-a");
  });

  it("does not offer the switch in an operator's ordinary session at one school", async () => {
    renderApp(operatorApi());
    expect(await screen.findByRole("button", openC)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "学校を選び直す" })).not.toBeInTheDocument();
  });

  it("calls the operator endpoints with the session cookie", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ schools }))
      .mockResolvedValueOnce(Response.json({ user, school: schools[1] }));
    const api = createLoginApi(fetchImpl);
    expect(await api.operatorSchools()).toEqual(schools);
    await api.enterAsOperator("s-c");
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      "/platform/api/v1/auth/operator/schools",
      expect.objectContaining({ credentials: "same-origin" }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "/platform/api/v1/auth/operator-entry",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ schoolId: "s-c" }),
      }),
    );
  });
});
