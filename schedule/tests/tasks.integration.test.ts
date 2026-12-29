import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthContext, Role } from "@school-manage/platform-client";
import { createApp } from "../src/app.js";
import { createScheduleActions, createSchedulePublicActions } from "../src/composition.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPlatformApiClient } from "../src/platformClient.js";
import { createPublicPlatformClient } from "../src/publicViews/publicPlatform.js";
import type { DeadlineTask, TaskProgress, TaskRoster, TaskView } from "../src/tasks/types.js";

// The members' tasks (Issue #380), over HTTP with the production
// assembly: who may see a personal task, who may see everyone's
// completion of a shared one, who may change what, and that no task
// reaches a family table, the public page or an issued document.
// Since Issue #394, also whom a shared task is narrowed to.
const url = process.env.SCHEDULE_DATABASE_URL;

const A = "school-a";
const B = "school-b";
const FROM = "2027-06-01";
const TO = "2027-06-30";
const DUE = "2027-06-10";
const PERSONAL = "私的な締め切りXYZ";
const SHARED = "共通アンケートXYZ";

function person(userId: string, role: Role, schoolId = A): AuthContext {
  return {
    userId,
    schoolId,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId: `staff-${userId}`,
    schoolType: null,
  };
}
const people: Record<string, AuthContext> = {
  viewer: person("viewer", "Viewer"),
  colleague: person("colleague", "Viewer"),
  editor: person("editor", "Editor"),
  admin: person("admin", "Admin"),
  outsider: person("outsider", "Admin", B),
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A platform with an empty calendar, and the roster of school A. */
let rosterStatus = 200;
const rosterCookies: (string | null)[] = [];
async function platformFetch(input: string | URL | Request, init?: RequestInit) {
  const { pathname, search } = new URL(String(input));
  if (pathname === "/platform/api/v1/members/roster") {
    expect(search).toBe("?product=schedule");
    rosterCookies.push(new Headers(init?.headers).get("cookie"));
    if (rosterStatus !== 200) return jsonResponse(rosterStatus, { error: "だめです" });
    return jsonResponse(200, {
      items: ["viewer", "colleague", "editor", "admin"].map((id) => ({
        personId: id,
        name: `${id}先生`,
      })),
    });
  }
  const school = { schoolId: A, name: "テスト学校", slug: "test" };
  if (pathname === "/platform/api/v1/auth/me") {
    return jsonResponse(200, { user: { name: "先生" }, school, schools: [school] });
  }
  if (pathname.endsWith("/public-read/school")) return jsonResponse(200, school);
  return jsonResponse(200, { items: [] });
}

describe.skipIf(!url)("tasks (Issue #380)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let server: Server;
  let baseUrl: string;

  async function post(path: string, body: unknown, cookie = ""): Promise<Response> {
    return fetch(`${baseUrl}/test/schedule/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  }
  /** Calls an action as one of the people; the status and body. */
  async function call(who: string, action: string, body: unknown = {}) {
    const res = await post(`api/${action}`, body, who);
    return { status: res.status, body: (await res.json()) as unknown };
  }
  async function ok<T>(who: string, action: string, body: unknown = {}): Promise<T> {
    const result = await call(who, action, body);
    expect(result, `${who} ${action}`).toMatchObject({ status: 200 });
    return result.body as T;
  }
  const create = (who: string, scope: "personal" | "shared", extra: object = {}) =>
    ok<TaskView>(who, "createTask", {
      scope,
      title: scope === "shared" ? SHARED : PERSONAL,
      dueDate: DUE,
      ...extra,
    });
  const titles = async (who: string) =>
    (await ok<{ items: TaskView[] }>(who, "getTasks")).items.map((t) => t.title);
  const inColumn = async (who: string, viewId = "view-staff", extra: object = {}) =>
    (
      await ok<{ items: DeadlineTask[] }>(who, "getDeadlineTasks", {
        viewId,
        from: FROM,
        to: TO,
        ...extra,
      })
    ).items;

  beforeAll(async () => {
    const reset = postgres(url as string, { max: 1 });
    await reset.unsafe("drop schema public cascade");
    await reset.unsafe("create schema public");
    await reset.unsafe("drop schema if exists drizzle cascade");
    await reset.end();
    ({ db, queryClient } = createDb(url));
    await runMigrations(db);

    const platform = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: platformFetch,
    });
    const publicPlatform = createPublicPlatformClient({
      baseUrl: "http://platform.test",
      serviceToken: "service",
      fetchImpl: platformFetch,
    });
    const app = createApp({
      auth: {
        verifyRequest: async (req) => people[String(req.headers.cookie)] as AuthContext,
      },
      createActions: (cookie) => createScheduleActions(db, platform, cookie) as never,
      createPublicActions: () => createSchedulePublicActions(db, publicPlatform) as never,
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    baseUrl = `http://127.0.0.1:${typeof address === "object" ? address?.port : 0}`;

    await ok("admin", "applyDefaultKindTemplates");
    await ok("admin", "upsertItemDefinition", {
      id: "item-deadline",
      key: "deadline",
      name: "〆切",
      valueType: "event_list",
      granularity: "day",
      // Even a school that opened the column itself to families
      // gives no task away.
      defaultVisibility: "public",
    });
    for (const audience of ["staff", "family", "public"]) {
      await ok("admin", "upsertViewDefinition", {
        id: `view-${audience}`,
        name: `${audience}の月表`,
        layout: "month_rows",
        audience,
        periodScope: "month",
        columns: [
          {
            id: `col-${audience}`,
            sourceKind: "daily_item",
            itemDefinitionId: "item-deadline",
            sort: 1,
          },
        ],
      });
    }
  });

  beforeEach(async () => {
    await queryClient.unsafe("delete from tasks");
    rosterStatus = 200;
    rosterCookies.length = 0;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await queryClient.end();
  });

  it("lets every role register both kinds, listed in deadline order", async () => {
    await create("viewer", "shared", { title: "日付だけ" });
    await create("editor", "shared", { title: "16時", dueTime: "16:00" });
    await create("viewer", "personal", { title: "9時", dueTime: "09:00" });
    await create("admin", "shared", { title: "前の日", dueDate: "2027-06-09" });
    expect(await titles("viewer")).toEqual(["前の日", "9時", "16時", "日付だけ"]);
  });

  it("keeps the fields as entered, an empty time and memo as none", async () => {
    const task = await create("viewer", "personal", {
      title: "  成績の入力 ",
      dueTime: "17:00",
      memo: "",
    });
    expect(task).toMatchObject({
      title: "成績の入力",
      dueDate: DUE,
      dueTime: "17:00",
      memo: null,
      mine: true,
      canManage: true,
      completedAt: null,
      creatorTeacherId: "staff-viewer",
    });
  });

  it.each([
    [{ title: "  " }],
    [{ dueDate: "2027-02-30" }],
    [{ dueDate: undefined }],
    [{ dueTime: "25:00" }],
    [{ scope: "everyone" }],
  ])("refuses a task that is not one: %j", async (bad) => {
    const result = await call("viewer", "createTask", {
      scope: "personal",
      title: "件名",
      dueDate: DUE,
      ...bad,
    });
    expect(result.status).toBe(400);
  });

  it("shows a personal task to its owner alone — not to an Admin", async () => {
    const task = await create("viewer", "personal");
    expect(await titles("viewer")).toEqual([PERSONAL]);
    expect((await inColumn("viewer")).map((t) => t.id)).toEqual([task.id]);
    for (const other of ["colleague", "editor", "admin"]) {
      expect(await titles(other)).toEqual([]);
      expect(await inColumn(other)).toEqual([]);
      // Naming it answers as though it did not exist.
      const attempts: [string, object][] = [
        ["updateTask", { id: task.id, revision: task.revision, title: "書き換え", dueDate: DUE }],
        ["deleteTask", { id: task.id, revision: task.revision }],
        ["setTaskDone", { id: task.id, done: true }],
        ["getTaskProgress", { id: task.id }],
      ];
      for (const [action, body] of attempts) {
        const refused = await call(other, action, body);
        expect(refused, `${other} ${action}`).toEqual(
          await call(other, action, { ...body, id: "no-such-task" }),
        );
        expect(refused.status).toBe(404);
      }
    }
    expect(await titles("viewer")).toEqual([PERSONAL]);
  });

  it("shows a shared task to everyone at the school, and to no other school", async () => {
    const task = await create("viewer", "shared");
    for (const reader of ["viewer", "colleague", "editor", "admin"]) {
      expect(await titles(reader)).toEqual([SHARED]);
      expect((await inColumn(reader)).map((t) => t.title)).toEqual([SHARED]);
    }
    expect(await titles("outsider")).toEqual([]);
    expect((await call("outsider", "getTaskProgress", { id: task.id })).status).toBe(404);
  });

  it("records one's own completion only, keeps its first time, and takes it back", async () => {
    const { id } = await create("viewer", "shared");
    const done = await ok<TaskView>("colleague", "setTaskDone", { id, done: true });
    expect(done.completedAt).not.toBeNull();
    const again = await ok<TaskView>("colleague", "setTaskDone", { id, done: true });
    expect(again.completedAt).toBe(done.completedAt);
    expect((await inColumn("colleague"))[0]?.done).toBe(true);
    // Nobody else's list says that the colleague has finished.
    for (const other of ["viewer", "editor", "admin"]) {
      const list = await ok<{ items: TaskView[] }>(other, "getTasks");
      expect(list.items[0]?.completedAt).toBeNull();
      expect(JSON.stringify(list)).not.toContain("colleague");
      expect((await inColumn(other))[0]?.done).toBe(false);
    }
    const back = await ok<TaskView>("colleague", "setTaskDone", { id, done: false });
    expect(back.completedAt).toBeNull();
  });

  it("tells everyone's completion to the registrant and the Admin alone", async () => {
    const { id } = await create("viewer", "shared");
    await ok("colleague", "setTaskDone", { id, done: true });
    for (const reader of ["viewer", "admin"]) {
      const progress = await ok<TaskProgress>(reader, "getTaskProgress", { id });
      expect(progress.members.map((m) => [m.name, m.completedAt !== null])).toEqual([
        ["viewer先生", false],
        ["colleague先生", true],
        ["editor先生", false],
        ["admin先生", false],
      ]);
    }
    // The roster is read under the reader's own session.
    expect(rosterCookies).toEqual(["viewer", "admin"]);
    for (const other of ["colleague", "editor"]) {
      const refused = await call(other, "getTaskProgress", { id });
      expect(refused.status).toBe(403);
      expect(JSON.stringify(refused.body)).not.toContain("先生");
    }
    expect(rosterCookies).toHaveLength(2);
    rosterStatus = 403;
    expect((await call("viewer", "getTaskProgress", { id })).status).toBe(403);
  });

  it("lets the registrant and the Admin change a shared task, and nobody else", async () => {
    const task = await create("viewer", "shared", { memo: "メモ" });
    const change = { id: task.id, title: "新しい件名", dueDate: "2027-06-20", dueTime: "10:30" };
    for (const other of ["colleague", "editor"]) {
      expect((await call(other, "updateTask", { ...change, revision: 1 })).status).toBe(403);
      expect((await call(other, "deleteTask", { id: task.id, revision: 1 })).status).toBe(403);
    }
    const byAdmin = await ok<TaskView>("admin", "updateTask", { ...change, revision: 1 });
    expect(byAdmin).toMatchObject({ title: "新しい件名", memo: null, revision: 2, mine: false });
    // The registrant still holds the task as it was before.
    expect((await call("viewer", "updateTask", { ...change, revision: 1 })).status).toBe(409);
    expect((await call("viewer", "deleteTask", { id: task.id, revision: 1 })).status).toBe(409);
    await ok("viewer", "updateTask", { ...change, title: "登録者の変更", revision: 2 });
    expect(await titles("editor")).toEqual(["登録者の変更"]);
  });

  it("does not turn a personal task into a shared one", async () => {
    const task = await create("viewer", "personal");
    await ok("viewer", "updateTask", {
      id: task.id,
      revision: 1,
      scope: "shared",
      title: PERSONAL,
      dueDate: DUE,
    });
    expect(await titles("admin")).toEqual([]);
  });

  it("deletes a shared task from everyone's list, completions and all", async () => {
    const task = await create("viewer", "shared");
    const kept = await create("viewer", "shared", { title: "残る" });
    for (const id of [task.id, kept.id]) await ok("colleague", "setTaskDone", { id, done: true });
    await ok("viewer", "deleteTask", { id: task.id, revision: task.revision });
    for (const reader of ["viewer", "colleague", "admin"]) {
      expect(await titles(reader)).toEqual(["残る"]);
      expect((await inColumn(reader)).map((t) => t.title)).toEqual(["残る"]);
    }
    const rows = await queryClient`select task_id from task_completions`;
    expect(rows.map((r) => r["task_id"])).toEqual([kept.id]);
    expect((await call("colleague", "setTaskDone", { id: task.id, done: true })).status).toBe(404);
  });

  it("gives the 〆切 column the tasks of its period only", async () => {
    await create("viewer", "personal", { title: "初日", dueDate: FROM });
    await create("viewer", "personal", { title: "末日", dueDate: TO });
    await create("viewer", "personal", { title: "翌月", dueDate: "2027-07-01" });
    expect((await inColumn("viewer")).map((t) => t.title)).toEqual(["初日", "末日"]);
  });

  it("gives the board the shared tasks alone, without the reader's own completion", async () => {
    await create("viewer", "personal");
    const shared = await create("viewer", "shared");
    await ok("viewer", "setTaskDone", { id: shared.id, done: true });
    expect(await inColumn("viewer", "view-staff", { sharedOnly: true })).toEqual([
      { id: shared.id, scope: "shared", title: SHARED, dueDate: DUE, dueTime: null, done: false },
    ]);
  });

  it("keeps every task out of the family and public tables, the public page and issued documents", async () => {
    await create("viewer", "personal");
    await create("viewer", "shared");
    await create("viewer", "shared", { title: `絞った${SHARED}`, assigneeIds: ["viewer"] });
    const clean = (value: unknown, where: string) =>
      expect(JSON.stringify(value), where).not.toMatch(/XYZ/);

    for (const viewId of ["view-family", "view-public", "no-such-view"]) {
      expect(await inColumn("viewer", viewId)).toEqual([]);
    }
    for (const audience of ["staff", "family", "public"]) {
      const viewId = `view-${audience}`;
      // The bundle all of these are drawn from never holds a task,
      // the staff view's included: its issued sheet is paper too.
      clean(await ok("viewer", "getRange", { viewId, from: FROM, to: TO }), `range ${viewId}`);
      const issued = await ok<{ id: string }>("editor", "createPublication", {
        viewId,
        targetMonth: "2027-06",
        versionLabel: "6月版",
      });
      const doc = await ok<{ documentHtml: string }>("viewer", "getPublication", {
        id: issued.id,
      });
      expect(doc.documentHtml).toContain("〆切");
      clean(doc, `document ${viewId}`);
    }
    for (const viewId of ["view-family", "view-public"]) {
      const { token } = await ok<{ token: string }>("admin", "createPublicViewToken", { viewId });
      for (const action of ["getPublicBootstrap", "getPublicRange"]) {
        const res = await post(`public/${action}`, { token, from: FROM, to: TO });
        expect(res.status).toBe(200);
        clean(await res.json(), `${action} ${viewId}`);
      }
      // Nor does the public route serve the task actions.
      for (const action of ["getTasks", "getDeadlineTasks", "getTaskProgress", "getTaskRoster"]) {
        const res = await post(`public/${action}`, { token, viewId, from: FROM, to: TO });
        expect(res.status).toBe(404);
      }
    }
  });

  // ---- a shared task narrowed to some members (Issue #394) -------

  describe("narrowed to some members", () => {
    /** Registered by the editor, for the colleague alone: the
     *  viewer is left out, and so are the registrant and the Admin,
     *  who see it all the same. */
    const narrowed = (extra: object = {}) =>
      create("editor", "shared", { assigneeIds: ["colleague"], ...extra });
    const own = async (who: string) => (await ok<{ items: TaskView[] }>(who, "getTasks")).items[0];
    const change = (task: TaskView, extra: object = {}) => ({
      id: task.id,
      revision: task.revision,
      title: task.title,
      dueDate: task.dueDate,
      ...extra,
    });

    it("shows it to the assignee, the registrant and the Admin, in the list and the column", async () => {
      const task = await narrowed();
      expect(task).toMatchObject({ assigneeIds: ["colleague"], assigned: false, mine: true });
      const seen = { colleague: [true, false], editor: [false, true], admin: [false, true] };
      for (const [who, [assigned, canManage]] of Object.entries(seen)) {
        expect(await own(who), who).toMatchObject({
          id: task.id,
          assigneeIds: ["colleague"],
          assigned,
          canManage,
          completedAt: null,
        });
        expect((await inColumn(who)).map((t) => t.id)).toEqual([task.id]);
      }
    });

    it("is, to anyone else, a task that does not exist", async () => {
      const task = await narrowed();
      expect(await titles("viewer")).toEqual([]);
      expect(await inColumn("viewer")).toEqual([]);
      expect(await titles("outsider")).toEqual([]);
      const attempts: [string, object][] = [
        ["updateTask", change(task, { assigneeIds: ["viewer"] })],
        ["deleteTask", { id: task.id, revision: task.revision }],
        ["setTaskDone", { id: task.id, done: true }],
        ["setTaskDone", { id: task.id, done: false }],
        ["getTaskProgress", { id: task.id }],
      ];
      for (const who of ["viewer", "outsider"]) {
        for (const [action, body] of attempts) {
          const refused = await call(who, action, body);
          expect(refused, `${who} ${action}`).toEqual(
            await call(who, action, { ...body, id: "no-such-task" }),
          );
          expect(refused.status).toBe(404);
        }
      }
    });

    it("lets only the assignee finish it — not its registrant, nor the Admin", async () => {
      const { id } = await narrowed();
      for (const who of ["editor", "admin"]) {
        for (const done of [true, false]) {
          expect((await call(who, "setTaskDone", { id, done })).status, who).toBe(403);
        }
      }
      expect(await queryClient`select * from task_completions`).toHaveLength(0);
      const done = await ok<TaskView>("colleague", "setTaskDone", { id, done: true });
      expect(done.completedAt).not.toBeNull();
      expect((await inColumn("colleague"))[0]?.done).toBe(true);
      expect((await inColumn("editor"))[0]?.done).toBe(false);
      const back = await ok<TaskView>("colleague", "setTaskDone", { id, done: false });
      expect(back.completedAt).toBeNull();
      // Chosen themselves, the registrant finishes it like anyone.
      const both = await narrowed({ title: "自分も", assigneeIds: ["editor", "colleague"] });
      expect(both.assigned).toBe(true);
      await ok("editor", "setTaskDone", { id: both.id, done: true });
    });

    it("leaves changing it and everyone's completion to the registrant and the Admin", async () => {
      const task = await narrowed({ assigneeIds: ["colleague", "admin"] });
      await ok("colleague", "setTaskDone", { id: task.id, done: true });
      for (const who of ["editor", "admin"]) {
        const progress = await ok<TaskProgress>(who, "getTaskProgress", { id: task.id });
        // The assignees alone, not the whole roster.
        expect(progress.members.map((m) => [m.name, m.completedAt !== null])).toEqual([
          ["colleague先生", true],
          ["admin先生", false],
        ]);
      }
      for (const [action, body] of [
        ["getTaskProgress", { id: task.id }],
        ["updateTask", change(task)],
        ["deleteTask", { id: task.id, revision: task.revision }],
      ] as const) {
        expect((await call("colleague", action, body)).status, action).toBe(403);
      }
      await ok("admin", "deleteTask", { id: task.id, revision: task.revision });
      expect(await queryClient`select * from task_assignees`).toHaveLength(0);
    });

    it("is everyone's when nobody is chosen, or the choice is not mentioned", async () => {
      for (const extra of [{}, { assigneeIds: [] }]) {
        const task = await create("editor", "shared", extra);
        expect(task).toMatchObject({ assigneeIds: [], assigned: true });
        for (const who of ["viewer", "colleague", "editor", "admin"]) {
          expect(await titles(who)).toEqual([SHARED]);
          await ok(who, "setTaskDone", { id: task.id, done: true });
        }
        const progress = await ok<TaskProgress>("editor", "getTaskProgress", { id: task.id });
        expect(progress.members).toHaveLength(4);
        await ok("editor", "deleteTask", { id: task.id, revision: task.revision });
      }
      // No assignee, no reason to ask the platform for the roster.
      expect(rosterCookies).toEqual(["editor", "editor"]);
    });

    it("moves with a change of the assignees, keeping what was finished", async () => {
      const task = await narrowed();
      await ok("colleague", "setTaskDone", { id: task.id, done: true });
      const moved = await ok<TaskView>(
        "editor",
        "updateTask",
        change(task, { assigneeIds: ["viewer", "viewer"] }),
      );
      expect(moved).toMatchObject({ assigneeIds: ["viewer"], revision: 2 });
      expect(await titles("viewer")).toEqual([SHARED]);
      expect(await titles("colleague")).toEqual([]);
      const progress = await ok<TaskProgress>("editor", "getTaskProgress", { id: task.id });
      expect(progress.members.map((m) => m.name)).toEqual(["viewer先生"]);
      expect(await queryClient`select user_id from task_completions`).toEqual([
        { user_id: "colleague" },
      ]);
      // Opened to everyone, it finds the colleague's completion again.
      await ok("editor", "updateTask", change(moved, { assigneeIds: [] }));
      expect((await own("colleague"))?.completedAt).not.toBeNull();
      expect(await titles("admin")).toEqual([SHARED]);
    });

    it("does not tell one taken off it of the completion they left", async () => {
      const task = await create("editor", "shared");
      await ok("admin", "setTaskDone", { id: task.id, done: true });
      await ok("editor", "updateTask", change(task, { assigneeIds: ["colleague"] }));
      expect(await own("admin")).toMatchObject({ assigned: false, completedAt: null });
      expect((await inColumn("admin"))[0]?.done).toBe(false);
    });

    it("keeps the assignees through a save that does not mention them", async () => {
      const task = await narrowed();
      const saved = await ok<TaskView>("editor", "updateTask", change(task, { title: "新しい" }));
      expect(saved.assigneeIds).toEqual(["colleague"]);
      expect(await titles("viewer")).toEqual([]);
    });

    it("takes assignees from the roster only, but keeps one who has since left it", async () => {
      const bad = { scope: "shared", title: SHARED, dueDate: DUE, assigneeIds: ["left"] };
      expect((await call("editor", "createTask", bad)).status).toBe(400);
      expect(await titles("admin")).toEqual([]);
      const task = await narrowed();
      expect(
        (await call("editor", "updateTask", change(task, { assigneeIds: ["left"] }))).status,
      ).toBe(400);
      await queryClient`insert into task_assignees values (${A}, ${task.id}, 'left')`;
      const kept = await ok<TaskView>(
        "editor",
        "updateTask",
        change(task, { assigneeIds: ["left", "viewer"] }),
      );
      expect(kept.assigneeIds).toEqual(["left", "viewer"]);
      // One who cannot use the product today is not counted.
      const progress = await ok<TaskProgress>("editor", "getTaskProgress", { id: task.id });
      expect(progress.members.map((m) => m.userId)).toEqual(["viewer"]);
    });

    it("has no place on a personal task", async () => {
      const personal = { scope: "personal", title: PERSONAL, dueDate: DUE };
      expect(
        (await call("viewer", "createTask", { ...personal, assigneeIds: ["colleague"] })).status,
      ).toBe(400);
      const task = await create("viewer", "personal");
      expect(
        (await call("viewer", "updateTask", change(task, { assigneeIds: ["colleague"] }))).status,
      ).toBe(400);
      expect(await titles("colleague")).toEqual([]);
    });

    it("never stands on the staff-room board, whoever is signed in there", async () => {
      const all = await create("editor", "shared", { title: "全員へ" });
      await narrowed();
      for (const who of ["viewer", "colleague", "editor", "admin"]) {
        const board = await inColumn(who, "view-staff", { sharedOnly: true });
        expect(board.map((t) => t.id)).toEqual([all.id]);
      }
    });

    it("offers every member the names to choose from, under their own session", async () => {
      const { members } = await ok<TaskRoster>("viewer", "getTaskRoster");
      expect(members[1]).toEqual({ userId: "colleague", name: "colleague先生" });
      expect(members).toHaveLength(4);
      expect(rosterCookies).toEqual(["viewer"]);
      rosterStatus = 403;
      expect((await call("viewer", "getTaskRoster")).status).toBe(403);
    });
  });
});
