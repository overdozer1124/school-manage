import { parseRoster } from "../src/BulkMembers";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import {
  ApiError,
  type LoginApi,
  type MeResult,
  type MembersApi,
  type MemberView,
  type SchoolSummary,
  type UserSummary,
} from "../src/api";

// The membership administration screens (Issue #130) against fake
// API口: an administrator walks an invitation to an approval on
// screen, a non-administrator is refused with the no-permission
// view, and the server's refusal to remove the school's last
// administrator is shown with its wording.

const user: UserSummary = { id: "p-1", name: "山田先生", email: "yamada@example.jp" };
const schoolA: SchoolSummary = { schoolId: "s-a", name: "A学校", slug: "school-a" };

const adminMe: MeResult = {
  user,
  school: schoolA,
  schools: [schoolA],
  teacherId: null,
  hasPassword: true,
  passwordScopeRestricted: false,
  googleSession: false,
  roles: [{ product: "schedule", role: "Admin" }],
};
const editorMe: MeResult = {
  ...adminMe,
  roles: [{ product: "schedule", role: "Editor" }],
};

const adminMember: MemberView = {
  membershipId: "m-admin",
  personId: "p-1",
  email: "yamada@example.jp",
  displayName: "山田先生",
  status: "approved",
  approvedAt: "2026-04-01T00:00:00.000Z",
  approvedBy: null,
  startsOn: "2026-04-01",
  endsOn: null,
  teacherId: null,
  roles: [{ product: "schedule", role: "Admin" }],
};

const invitedMember: MemberView = {
  membershipId: "m-invited",
  personId: "p-2",
  email: "suzuki@example.jp",
  displayName: "suzuki",
  status: "invited",
  approvedAt: null,
  approvedBy: null,
  startsOn: "2026-04-01",
  endsOn: null,
  teacherId: null,
  roles: [{ product: "schedule", role: "Editor" }],
};

function fakeLoginApi(me: MeResult): LoginApi {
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
    me: vi.fn(async () => me),
    logout: vi.fn(async () => {}),
  };
}

function fakeMembersApi(overrides: Partial<MembersApi> = {}): MembersApi {
  return {
    list: vi.fn(async () => [adminMember]),
    bulk: vi.fn(async () => ({ items: [], startsOn: "2026-01-01" })),
    invite: vi.fn(async () => invitedMember),
    approve: vi.fn(async (id: string) => ({
      ...invitedMember,
      membershipId: id,
      status: "approved" as const,
    })),
    suspend: vi.fn(async (id: string) => ({
      ...adminMember,
      membershipId: id,
      status: "suspended" as const,
    })),
    unsuspend: vi.fn(async (id: string) => ({
      ...adminMember,
      membershipId: id,
      status: "approved" as const,
    })),
    end: vi.fn(async (id: string, endsOn: string) => ({
      ...adminMember,
      membershipId: id,
      endsOn,
    })),
    setRole: vi.fn(async (id: string, product, role) => ({
      ...adminMember,
      membershipId: id,
      roles: role ? [{ product, role }] : [],
    })),
    setTeacher: vi.fn(async (id: string, teacherId: string | null) => ({
      ...adminMember,
      membershipId: id,
      teacherId,
    })),
    ...overrides,
  };
}

function renderApp(me: MeResult, membersApi: MembersApi, url = "/platform/login") {
  window.history.pushState({}, "", url);
  const navigate = vi.fn();
  render(<App api={fakeLoginApi(me)} membersApi={membersApi} navigate={navigate} />);
  return { navigate };
}

afterEach(() => {
  cleanup();
});

describe("membership administration (Issue #130)", () => {
  it("walks an invitation to an approval on screen", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce([adminMember])
      .mockResolvedValue([adminMember, invitedMember]);
    const membersApi = fakeMembersApi({ list });
    renderApp(adminMe, membersApi);

    // The signed-in screen offers the administration entry to an
    // administrator.
    fireEvent.click(await screen.findByRole("button", { name: "所属の管理" }));
    expect(await screen.findByRole("heading", { name: "所属の管理" })).toBeInTheDocument();
    expect(await screen.findByText("yamada@example.jp")).toBeInTheDocument();

    // Invite with a per-product role. (Scoped to the form: the
    // member rows carry same-named role labels of their own.)
    const form = screen.getByRole("button", { name: "招待する" }).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("メールアドレス"), {
      target: { value: "suzuki@example.jp" },
    });
    fireEvent.change(within(form).getByLabelText("行事予定の役割"), {
      target: { value: "Editor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "招待する" }));
    await waitFor(() => expect(membersApi.invite).toHaveBeenCalledTimes(1));
    expect(membersApi.invite).toHaveBeenCalledWith({
      email: "suzuki@example.jp",
      roles: [{ product: "schedule", role: "Editor" }],
    });

    // The login URL to hand to the invitee is shown, with a copy
    // button.
    expect(await screen.findByText(/を招待しました/)).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/platform/login`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "URLをコピー" })).toBeInTheDocument();

    // The invited member appears as 招待中 and is approved on
    // screen.
    const row = (await screen.findByText("suzuki@example.jp")).closest("li");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("招待中")).toBeInTheDocument();
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "承認する" }));
    await waitFor(() => expect(membersApi.approve).toHaveBeenCalledWith("m-invited"));
    await waitFor(() =>
      expect(within(row as HTMLElement).getByText("承認済み")).toBeInTheDocument(),
    );
  });

  it("manages a member: suspend and resume, teacher link, role change and enrolment end", async () => {
    const membersApi = fakeMembersApi();
    renderApp(adminMe, membersApi, "/platform/login?members=1");
    const row = (await screen.findByText("yamada@example.jp")).closest("li") as HTMLElement;
    expect(row).not.toBeNull();

    fireEvent.click(within(row).getByRole("button", { name: "停止する" }));
    await waitFor(() => expect(membersApi.suspend).toHaveBeenCalledWith("m-admin"));
    await waitFor(() => expect(within(row).getByText("停止中")).toBeInTheDocument());

    fireEvent.click(within(row).getByRole("button", { name: "停止を解除する" }));
    await waitFor(() => expect(membersApi.unsuspend).toHaveBeenCalledWith("m-admin"));
    await waitFor(() => expect(within(row).getByText("承認済み")).toBeInTheDocument());

    fireEvent.change(within(row).getByLabelText("山田先生の教員ID"), {
      target: { value: "teacher-9" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "教員と紐付ける" }));
    await waitFor(() => expect(membersApi.setTeacher).toHaveBeenCalledWith("m-admin", "teacher-9"));
    await waitFor(() => expect(within(row).getByText(/教員ID：teacher-9/)).toBeInTheDocument());

    fireEvent.change(within(row).getByLabelText("山田先生の時間割の役割"), {
      target: { value: "Viewer" },
    });
    await waitFor(() =>
      expect(membersApi.setRole).toHaveBeenCalledWith("m-admin", "timetable", "Viewer"),
    );

    fireEvent.change(within(row).getByLabelText("山田先生の在籍の終了日"), {
      target: { value: "2027-03-31" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "在籍を終了する" }));
    await waitFor(() => expect(membersApi.end).toHaveBeenCalledWith("m-admin", "2027-03-31"));
    await waitFor(() => expect(within(row).getByText(/2027-03-31/)).toBeInTheDocument());
  });

  it("shows the server's refusal when the last administrator would be removed", async () => {
    const refusal = new ApiError(
      409,
      "この学校の最後の管理者のため、この操作はできません。先に別の管理者を用意してください。",
    );
    const membersApi = fakeMembersApi({
      setRole: vi.fn(async () => {
        throw refusal;
      }),
    });
    renderApp(adminMe, membersApi, "/platform/login?members=1");
    const row = (await screen.findByText("yamada@example.jp")).closest("li") as HTMLElement;
    fireEvent.change(within(row).getByLabelText("山田先生の行事予定の役割"), {
      target: { value: "Editor" },
    });
    expect(await within(row).findByRole("alert")).toHaveTextContent("この学校の最後の管理者");
  });

  it("does not open for a non-administrator", async () => {
    const membersApi = fakeMembersApi({
      list: vi.fn(async () => {
        throw new ApiError(403, "権限がありません");
      }),
    });
    // A direct arrival (?members=1, the schedule header's link
    // shape) meets the refusal view, not the member list.
    renderApp(editorMe, membersApi, "/platform/login?members=1");
    expect(await screen.findByText("権限がありません")).toBeInTheDocument();
    expect(screen.getByText(/学校の管理者だけが開けます/)).toBeInTheDocument();
    expect(screen.queryByText("所属の一覧")).not.toBeInTheDocument();

    cleanup();

    // And the signed-in screen offers no entry to a
    // non-administrator.
    renderApp(editorMe, fakeMembersApi());
    expect(await screen.findByRole("heading", { name: "ログインしています" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "所属の管理" })).not.toBeInTheDocument();
  });
});

it("applies common roles, allows overrides and sends only selected links and eligible rows", async () => {
  const bulk = vi
    .fn()
    .mockResolvedValueOnce({
      startsOn: "2027-04-01",
      items: [
        { candidates: [{ id: "t", name: "山田", shortName: "山" }] },
        { reason: "所属済み" },
        { reason: "形式不正" },
        { candidates: [] },
      ],
    })
    .mockResolvedValueOnce({ items: [{ member: invitedMember }, { member: invitedMember }] });
  renderApp(adminMe, fakeMembersApi({ bulk }));
  fireEvent.click(await screen.findByRole("button", { name: "所属の管理" }));
  const panel = (await screen.findByText("名簿から一括登録")).parentElement!;
  const ui = within(panel);
  fireEvent.click(ui.getByText("名簿から一括登録"));
  const change = (element: HTMLElement, value: string) =>
    fireEvent.change(element, { target: { value } });
  change(
    ui.getByLabelText(/貼り付け/),
    "a@example.jp\t山田\nyamada@example.jp\t山田先生\nbad\t不正\nb@example.jp\t鈴木",
  );
  change(ui.getByLabelText(/^行事予定/), "Viewer");
  change(ui.getByLabelText(/^時間割/), "Editor");
  fireEvent.click(ui.getByText("一覧で確認"));
  expect(await ui.findByText("対象外（所属済み）")).toBeVisible();
  expect(ui.getByText("対象外（形式不正）")).toBeVisible();
  const select = ui.getByLabelText(/紐付け候補/);
  expect(select).toHaveValue("");
  change(select, "t");
  change(ui.getAllByLabelText(/^時間割/)[1]!, "Viewer");
  change(ui.getByLabelText(/登録後/), "approved");
  fireEvent.click(ui.getByText("2人を登録"));
  await ui.findByText(/登録済み 2人/);
  expect(bulk).toHaveBeenLastCalledWith({
    preview: false,
    approve: true,
    startsOn: "2027-04-01",
    rows: [
      {
        email: "a@example.jp",
        name: "山田",
        teacherId: "t",
        roles: [
          { product: "schedule", role: "Viewer" },
          { product: "timetable", role: "Editor" },
        ],
      },
      {
        email: "b@example.jp",
        name: "鈴木",
        roles: [
          { product: "schedule", role: "Viewer" },
          { product: "timetable", role: "Viewer" },
        ],
      },
    ],
  });
});

it("reads quoted CSV, flags extra columns and rejects unterminated fields", () => {
  expect(
    parseRoster(
      '\uFEFFメールアドレス,名前\r\na@example.jp,"佐藤, ""太郎"""\r\nb@example.jp,次郎,余分\r\n',
      ",",
    ),
  ).toEqual([
    { email: "a@example.jp", name: '佐藤, "太郎"' },
    { email: "b@example.jp", name: "次郎", extraColumns: true },
  ]);
  expect(() => parseRoster('a@example.jp,"未完', ",")).toThrow("引用符");
});
