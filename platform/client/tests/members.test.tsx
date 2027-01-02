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
  isSuperAdmin: false,
  operatorEntry: false,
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
    operatorSchools: vi.fn(async () => []),
    enterAsOperator: vi.fn(async () => {}),
  };
}

function fakeMembersApi(overrides: Partial<MembersApi> = {}): MembersApi {
  return {
    staff: vi.fn(async () => [
      { id: "t2", name: "佐藤", shortName: "佐" },
      { id: "teacher-9", name: "山田先生", shortName: "山" },
    ]),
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
  vi.unstubAllGlobals();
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
    expect(await screen.findByText("yamada@example.jp")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "所属の管理" })).toBeInTheDocument();

    // Invite with a per-product role. (Scoped to the form: the
    // member rows carry same-named role labels of their own.)
    fireEvent.click(screen.getByText("教職員を招待"));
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

    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    click("URLをコピー");
    await screen.findByText("コピーしました");
    expect(writeText).toHaveBeenCalledWith(window.location.origin + "/platform/login");
    click("一覧に戻る");
    const row = (await screen.findByText("suzuki@example.jp")).closest("tr")!;
    expect(within(row).getByText("招待中")).toBeVisible();
    fireEvent.click(within(row).getByText("編集"));
    click("承認する");
    expect(membersApi.approve).not.toHaveBeenCalled();
    click("保存する");
    await screen.findByText("承認済み");
    expect(membersApi.approve).toHaveBeenCalledWith("m-invited");
  });
  function click(text: string) {
    fireEvent.click(screen.getByText(text));
  }
  function change(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  it("combines each status with name or email and restores the list", async () => {
    const suspended = {
      ...adminMember,
      status: "suspended" as const,
      membershipId: "stop",
      displayName: "佐藤",
      email: "stop@example.jp",
    };
    renderApp(
      adminMe,
      fakeMembersApi({ list: async () => [adminMember, invitedMember, suspended] }),
      "/platform/login?members",
    );
    await screen.findByRole("table");
    const filter = "名前・メールアドレスで検索";
    change(filter, "山田");
    expect(screen.getAllByText("編集")).toHaveLength(1);
    for (const [name, email] of [
      ["招待中", invitedMember.email],
      ["停止中", suspended.email],
      ["承認済み", adminMember.email],
    ] as const) {
      change(filter, "EXAMPLE");
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getAllByText("編集")).toHaveLength(1);
      expect(screen.getByText(email)).toBeVisible();
      change(filter, "missing");
      expect(screen.queryByText("編集")).toBeNull();
    }
    change(filter, "YAMADA");
    vi.stubGlobal("scrollY", 345);
    click("編集");
    click("一覧に戻る");
    expect(document.documentElement.scrollTop).toBe(345);
    document.documentElement.scrollTop = 0;
    expect(screen.getByLabelText(filter)).toHaveValue("YAMADA");
    expect(screen.getByRole("button", { name: "承認済み" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    click("すべて");
    expect(screen.getAllByText("編集")).toHaveLength(1);
  });
  it("suspends, resumes and saves staff, roles and end date explicitly", async () => {
    const api = fakeMembersApi();
    renderApp(adminMe, api, "/platform/login?members=1");
    fireEvent.click(await screen.findByText("編集"));
    click("停止する");
    expect(api.suspend).not.toHaveBeenCalled();
    click("保存する");
    await screen.findByText("停止中");
    expect(api.suspend).toHaveBeenCalledWith("m-admin");
    click("停止を解除する");
    expect(api.unsuspend).not.toHaveBeenCalled();
    click("保存する");
    await screen.findByText("承認済み");
    expect(api.unsuspend).toHaveBeenCalledWith("m-admin");
    const select = screen.getByLabelText("教員との紐付け");
    // The roster candidate whose name matches the member comes first.
    expect(within(select).getAllByRole("option")[1]).toHaveValue("teacher-9");
    expect(within(select).getAllByRole("option")[1]).toHaveTextContent("名前一致");
    // Anyone else on the roster can be found by searching.
    change("職員名簿を検索", "佐");
    expect(within(select).queryByText(/名前一致/)).toBeNull();
    expect(within(select).getByRole("option", { name: /佐藤/ })).toHaveValue("t2");
    change("職員名簿を検索", "存在しない");
    expect(screen.getByText("一致する職員はいません。")).toBeInTheDocument();
    change("職員名簿を検索", "");
    change("教員との紐付け", "t2");
    expect(api.setTeacher).not.toHaveBeenCalled();
    click("保存する");
    await waitFor(() => expect(api.setTeacher).toHaveBeenCalledWith("m-admin", "t2"));
    await screen.findByText("保存しました");
    change("教員との紐付け", "");
    click("保存する");
    await waitFor(() => expect(api.setTeacher).toHaveBeenLastCalledWith("m-admin", null));
    change("時間割の役割", "Viewer");
    change("在籍の終了日", "2027-03-31");
    expect(api.setRole).not.toHaveBeenCalled();
    expect(api.end).not.toHaveBeenCalled();
    click("保存する");
    await screen.findByText(/2027-03-31/);
    expect(api.setRole).toHaveBeenCalledWith("m-admin", "timetable", "Viewer");
    expect(api.end).toHaveBeenCalledWith("m-admin", "2027-03-31");
    expect(screen.queryByLabelText("在籍の終了日")).toBeNull();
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
    fireEvent.click(await screen.findByText("編集"));
    change("行事予定の役割", "Editor");
    click("保存する");
    expect(await screen.findByRole("alert")).toHaveTextContent("この学校の最後の管理者");
    // The refusal is shown inside the editor, which stays open.
    expect(screen.getByRole("heading", { name: "所属の編集" })).toBeInTheDocument();
    expect(screen.getByLabelText("行事予定の役割")).toHaveValue("Editor");
  });

  it("leaves the list untouched when the editor is left without saving", async () => {
    const membersApi = fakeMembersApi();
    renderApp(adminMe, membersApi, "/platform/login?members");
    fireEvent.click(await screen.findByText("編集"));
    change("行事予定の役割", "Viewer");
    change("教員との紐付け", "t2");
    change("在籍の終了日", "2027-03-31");
    click("一覧に戻る");
    // (The list now shows the saved values in its in-place
    // controls, Issue #318.)
    expect(screen.getByLabelText("山田先生の行事予定の役割")).toHaveValue("Admin");
    expect(screen.getByLabelText("山田先生の時間割の役割")).toHaveValue("");
    expect(screen.getByLabelText("山田先生の教員との紐付け")).toHaveValue("");
    expect(membersApi.setRole).not.toHaveBeenCalled();
    expect(membersApi.setTeacher).not.toHaveBeenCalled();
    expect(membersApi.end).not.toHaveBeenCalled();
    // Opening the editor again starts from the saved values.
    click("編集");
    expect(screen.getByLabelText("行事予定の役割")).toHaveValue("Admin");
    expect(screen.getByLabelText("教員との紐付け")).toHaveValue("");
  });

  it("does not open for a non-administrator", async () => {
    const membersApi = fakeMembersApi({
      staff: vi.fn(async () => [
        { id: "t2", name: "佐藤", shortName: "佐" },
        { id: "teacher-9", name: "山田先生", shortName: "山" },
      ]),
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

describe("in-place changes in the member list (Issue #318)", () => {
  const editorMember: MemberView = {
    ...invitedMember,
    membershipId: "m-editor",
    personId: "p-3",
    email: "tanaka@example.jp",
    displayName: "田中",
    status: "approved",
    roles: [{ product: "schedule", role: "Editor" }],
  };
  const otherAdmin: MemberView = {
    ...adminMember,
    membershipId: "m-admin2",
    personId: "p-4",
    email: "kato@example.jp",
    displayName: "加藤",
    roles: [
      { product: "schedule", role: "Admin" },
      { product: "timetable", role: "Admin" },
    ],
  };
  const select = (label: string) => screen.getByLabelText(label);
  const choose = (label: string, value: string) =>
    fireEvent.change(select(label), { target: { value } });

  // A fake whose saves answer with the member's own row changed.
  function liveApi(members: MemberView[]) {
    const rows = new Map(members.map((m) => [m.membershipId, m]));
    const keep = (m: MemberView) => {
      rows.set(m.membershipId, m);
      return m;
    };
    return fakeMembersApi({
      list: vi.fn(async () => [...rows.values()]),
      setRole: vi.fn(async (id: string, product: "schedule" | "timetable", role) => {
        const m = rows.get(id)!;
        const others = m.roles.filter((r) => r.product !== product);
        return keep({ ...m, roles: role ? [...others, { product, role }] : others });
      }),
      setTeacher: vi.fn(async (id: string, teacherId: string | null) =>
        keep({ ...rows.get(id)!, teacherId }),
      ),
    });
  }

  function openList(api: MembersApi) {
    renderApp(adminMe, api, "/platform/login?members");
    return screen.findByRole("table");
  }

  it("saves a role at once and replaces only that row", async () => {
    const api = liveApi([adminMember, editorMember]);
    await openList(api);
    choose("田中の時間割の役割", "Viewer");
    // No confirmation for a change that takes no Admin away.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() =>
      expect(api.setRole).toHaveBeenCalledWith("m-editor", "timetable", "Viewer"),
    );
    const status = await screen.findByText("保存しました");
    const row = screen.getByText("tanaka@example.jp").closest("tr")!;
    expect(row.nextElementSibling).toContainElement(status);
    expect(select("田中の時間割の役割")).toHaveValue("Viewer");
    expect(select("田中の行事予定の役割")).toHaveValue("Editor");
    // The other rows are left as they were; the list is not reloaded.
    expect(select("山田先生の行事予定の役割")).toHaveValue("Admin");
    expect(api.list).toHaveBeenCalledTimes(1);
    // Clearing a role is saved as no role, also without asking.
    choose("田中の行事予定の役割", "");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(api.setRole).toHaveBeenLastCalledWith("m-editor", "schedule", null));
    // The editor stays for the state and the enrolment end.
    expect(screen.getAllByText("編集")).toHaveLength(2);
  });

  it("shows the server's refusal beside the row and puts the choice back", async () => {
    const refusal = new ApiError(
      409,
      "この学校の最後の管理者のため、この操作はできません。先に別の管理者を用意してください。",
    );
    let reject!: (cause: unknown) => void;
    const setRole = vi.fn(() => new Promise<MemberView>((_resolve, fail) => (reject = fail)));
    const api = fakeMembersApi({ setRole });
    await openList(api);
    choose("山田先生の行事予定の役割", "Viewer");
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByText("変更する"));
    // While the save is in flight the choice is shown and the row is held.
    await waitFor(() => expect(setRole).toHaveBeenCalledWith("m-admin", "schedule", "Viewer"));
    expect(select("山田先生の行事予定の役割")).toHaveValue("Viewer");
    expect(select("山田先生の行事予定の役割")).toBeDisabled();
    reject(refusal);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("この学校の最後の管理者");
    // Beside the row: on the note line right below it.
    const row = screen.getByText("yamada@example.jp").closest("tr")!;
    expect(row.nextElementSibling).toContainElement(alert);
    expect(select("山田先生の行事予定の役割")).toHaveValue("Admin");
    expect(select("山田先生の行事予定の役割")).toBeEnabled();
    // The staff link's refusal is shown and undone the same way.
    const setTeacher = vi.fn(async () => {
      throw new ApiError(409, "紐付けできませんでした");
    });
    cleanup();
    await openList(fakeMembersApi({ setTeacher }));
    choose("山田先生の教員との紐付け", "t2");
    expect(await screen.findByRole("alert")).toHaveTextContent("紐付けできませんでした");
    expect(select("山田先生の教員との紐付け")).toHaveValue("");
  });

  it("asks only before taking Admin away", async () => {
    const api = liveApi([adminMember, otherAdmin, editorMember]);
    await openList(api);

    // Raising someone to Admin, or moving between lower roles: no question.
    choose("田中の時間割の役割", "Admin");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledTimes(1));

    // Lowering another administrator: asked, with the change spelled out.
    choose("加藤の時間割の役割", "Editor");
    let dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("加藤さんの時間割の役割を Admin からEditorに変更します");
    expect(api.setRole).toHaveBeenCalledTimes(1);
    // The choice is shown while asking; giving up puts it back unsaved.
    expect(select("加藤の時間割の役割")).toHaveValue("Editor");
    fireEvent.click(within(dialog).getByText("やめる"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(select("加藤の時間割の役割")).toHaveValue("Admin");
    expect(api.setRole).toHaveBeenCalledTimes(1);

    // Taking Admin to no role is asked as well, and saved on yes.
    choose("加藤の行事予定の役割", "");
    dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Admin から役割なしに変更します");
    fireEvent.click(within(dialog).getByText("変更する"));
    await waitFor(() => expect(api.setRole).toHaveBeenLastCalledWith("m-admin2", "schedule", null));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // Removing one's own Admin: asked with the own-account wording.
    choose("山田先生の行事予定の役割", "Editor");
    dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("自分の行事予定の役割から Admin を外し");
    expect(api.setRole).toHaveBeenCalledTimes(2);
    fireEvent.click(within(dialog).getByText("変更する"));
    await waitFor(() =>
      expect(api.setRole).toHaveBeenLastCalledWith("m-admin", "schedule", "Editor"),
    );

    // Choosing the saved value again while asking just withdraws the question.
    choose("加藤の時間割の役割", "Viewer");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    choose("加藤の時間割の役割", "Admin");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.setRole).toHaveBeenCalledTimes(3);
  });

  it("points out a staff link another member shares, and saves it", async () => {
    const linked = { ...editorMember, teacherId: "t2" };
    const api = liveApi([adminMember, linked]);
    await openList(api);
    // The candidates are the whole roster, searchable in the row.
    const picker = select("山田先生の教員との紐付け");
    await waitFor(() =>
      expect(within(picker).getAllByRole("option")[1]).toHaveTextContent("名前一致"),
    );
    fireEvent.change(screen.getByLabelText("山田先生の職員名簿を検索"), {
      target: { value: "佐" },
    });
    expect(within(picker).getAllByRole("option")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("山田先生の職員名簿を検索"), {
      target: { value: "存在しない" },
    });
    expect(screen.getByText("一致する職員はいません。")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("山田先生の職員名簿を検索"), {
      target: { value: "" },
    });

    choose("山田先生の教員との紐付け", "t2");
    await waitFor(() => expect(api.setTeacher).toHaveBeenCalledWith("m-admin", "t2"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(select("山田先生の教員との紐付け")).toHaveValue("t2");
    // Both rows now say so, each naming the other.
    const notice = await screen.findByText("この教員は別の人にも紐付いています（田中）。");
    const own = screen.getByText("yamada@example.jp").closest("tr")!;
    expect(own.nextElementSibling).toContainElement(notice);
    const theirs = screen.getByText("tanaka@example.jp").closest("tr")!.nextElementSibling!;
    expect(theirs).toHaveTextContent("この教員は別の人にも紐付いています（山田先生）");

    // Unlinking takes the notice away again.
    choose("山田先生の教員との紐付け", "");
    await waitFor(() => expect(api.setTeacher).toHaveBeenLastCalledWith("m-admin", null));
    await waitFor(() => expect(screen.queryByText(/別の人にも紐付いています/)).toBeNull());
  });
});

describe("approval from the member list (Issue #326)", () => {
  const invite = (n: number, name: string): MemberView => ({
    ...invitedMember,
    membershipId: `m-inv${n}`,
    personId: `p-inv${n}`,
    email: `inv${n}@example.jp`,
    displayName: name,
  });
  const first = invite(1, "井上");
  const second = invite(2, "上田");
  const third = invite(3, "江藤");
  const rowOf = (email: string) => screen.getByText(email).closest("tr")!;

  function openList(api: MembersApi) {
    renderApp(adminMe, api, "/platform/login?members");
    return screen.findByRole("table");
  }

  // A fake whose approvals answer with the member's own row approved.
  function approvingApi(members: MemberView[], approve?: MembersApi["approve"]) {
    const rows = new Map(members.map((m) => [m.membershipId, m]));
    return fakeMembersApi({
      list: vi.fn(async () => [...rows.values()]),
      approve:
        approve ?? vi.fn(async (id: string) => ({ ...rows.get(id)!, status: "approved" as const })),
    });
  }

  it("approves one invited row in place, without opening the editor", async () => {
    const api = approvingApi([adminMember, first, second]);
    await openList(api);
    // Only the invited rows carry the approve button and the checkbox.
    expect(within(rowOf(adminMember.email)).queryByRole("button", { name: /を承認$/ })).toBeNull();
    expect(within(rowOf(adminMember.email)).queryByRole("checkbox")).toBeNull();
    expect(screen.getAllByRole("button", { name: /を承認$/ })).toHaveLength(2);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);

    fireEvent.click(screen.getByLabelText("井上を選択"));
    expect(screen.getByText("1人を選択中")).toBeInTheDocument();
    fireEvent.click(within(rowOf(first.email)).getByRole("button", { name: "井上を承認" }));
    await waitFor(() => expect(within(rowOf(first.email)).getByText("承認済み")).toBeVisible());
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(api.approve).toHaveBeenCalledWith("m-inv1");
    expect(screen.queryByRole("heading", { name: "所属の編集" })).toBeNull();
    // The approved row loses its approval controls and leaves the selection.
    expect(within(rowOf(first.email)).queryByRole("button", { name: /を承認$/ })).toBeNull();
    expect(within(rowOf(first.email)).queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("0人を選択中")).toBeInTheDocument();
    // The other invited row is left as it was; the list is not reloaded.
    expect(within(rowOf(second.email)).getByText("招待中")).toBeVisible();
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("shows a refused single approval beside the row", async () => {
    const approve = vi.fn(async () => {
      throw new ApiError(409, "この所属は承認できません");
    });
    await openList(approvingApi([adminMember, first], approve));
    fireEvent.click(screen.getByRole("button", { name: "井上を承認" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("この所属は承認できません");
    expect(rowOf(first.email).nextElementSibling).toContainElement(alert);
    expect(within(rowOf(first.email)).getByText("招待中")).toBeVisible();
    expect(screen.getByRole("button", { name: "井上を承認" })).toBeEnabled();
  });

  it("selects the invited people shown and approves them after a count check", async () => {
    const api = approvingApi([adminMember, first, second, third]);
    await openList(api);
    expect(screen.getByRole("button", { name: "選択した人を承認する" })).toBeDisabled();

    // Only those currently shown are selected.
    change("名前・メールアドレスで検索", "井上");
    fireEvent.click(screen.getByRole("button", { name: "招待中をすべて選択" }));
    expect(screen.getByText("1人を選択中")).toBeInTheDocument();
    change("名前・メールアドレスで検索", "");
    expect(screen.getByLabelText("井上を選択")).toBeChecked();
    expect(screen.getByLabelText("上田を選択")).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "招待中をすべて選択" }));
    expect(screen.getByText("3人を選択中")).toBeInTheDocument();

    // Giving up at the question approves no one.
    fireEvent.click(screen.getByRole("button", { name: "選択した人を承認する" }));
    let dialog = screen.getByRole("alertdialog", { name: "承認の確認" });
    expect(dialog).toHaveTextContent("3人を承認します。よろしいですか？");
    fireEvent.click(within(dialog).getByText("やめる"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.approve).not.toHaveBeenCalled();
    expect(screen.getByText("3人を選択中")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "選択した人を承認する" }));
    dialog = screen.getByRole("alertdialog", { name: "承認の確認" });
    fireEvent.click(within(dialog).getByText("承認する"));
    expect(await screen.findByText("3人を承認しました")).toHaveAttribute("role", "status");
    expect(vi.mocked(api.approve).mock.calls.map(([id]) => id)).toEqual([
      "m-inv1",
      "m-inv2",
      "m-inv3",
    ]);
    for (const m of [first, second, third])
      expect(within(rowOf(m.email)).getByText("承認済み")).toBeVisible();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("stops at the first refusal and says how far it got", async () => {
    let calls = 0;
    const approve = vi.fn(async (id: string) => {
      calls += 1;
      if (calls === 2) throw new ApiError(409, "承認できない状態です");
      return { ...first, membershipId: id, status: "approved" as const };
    });
    const api = approvingApi([adminMember, first, second, third], approve);
    await openList(api);
    fireEvent.click(screen.getByRole("button", { name: "招待中をすべて選択" }));
    fireEvent.click(screen.getByRole("button", { name: "選択した人を承認する" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByText("承認する"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("3人中1人まで承認しました");
    expect(alert).toHaveTextContent("承認できない状態です");
    expect(approve).toHaveBeenCalledTimes(2);
    expect(approve).not.toHaveBeenCalledWith("m-inv3");
    expect(within(rowOf(first.email)).getByText("承認済み")).toBeVisible();
    expect(within(rowOf(second.email)).getByText("招待中")).toBeVisible();
    expect(within(rowOf(third.email)).getByText("招待中")).toBeVisible();
    // The ones not approved stay selected for another try.
    expect(screen.getByText("2人を選択中")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "選択した人を承認する" })).toBeEnabled();
  });

  it("locks the rows' controls, 編集 included, while a bulk approval runs", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const byId = new Map([first, second].map((m) => [m.membershipId, m]));
    const approve = vi.fn(async (id: string) => {
      await gate;
      return { ...byId.get(id)!, status: "approved" as const };
    });
    const api = approvingApi([adminMember, first, second], approve);
    await openList(api);
    fireEvent.click(screen.getByRole("button", { name: "招待中をすべて選択" }));
    fireEvent.click(screen.getByRole("button", { name: "選択した人を承認する" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByText("承認する"));
    await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
    // While the run is in flight, no row can be edited or re-approved.
    for (const m of [first, second]) {
      expect(within(rowOf(m.email)).getByRole("button", { name: "編集" })).toBeDisabled();
      expect(within(rowOf(m.email)).getByRole("checkbox")).toBeDisabled();
    }
    expect(within(rowOf(first.email)).getByRole("button", { name: "井上を承認" })).toBeDisabled();
    release();
    expect(await screen.findByText("2人を承認しました")).toBeInTheDocument();
    expect(within(rowOf(first.email)).getByRole("button", { name: "編集" })).toBeEnabled();
  });

  function change(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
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
  fireEvent.click(await screen.findByText("名簿から一括登録"));
  const ui = screen;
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
