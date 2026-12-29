import { randomUUID } from "node:crypto";
import { AuthAccessError, defineActions, type AuthContext } from "@school-manage/platform-client";
import * as store from "../db/tasks.js";
import type { tenantDb } from "../db/tenant.js";
import * as viewsStore from "../db/views.js";
import { scheduleAction } from "../permissions.js";
import {
  PlatformRelayError,
  unwrapPlatformResult,
  type PlatformApiClient,
} from "../platformClient.js";
import {
  createTaskInputSchema,
  deleteTaskInputSchema,
  getDeadlineTasksInputSchema,
  getTaskProgressInputSchema,
  getTaskRosterInputSchema,
  setTaskDoneInputSchema,
  updateTaskInputSchema,
  type DeadlineTask,
  type TaskProgress,
  type TaskRoster,
  type TaskScope,
  type TaskView,
} from "./types.js";

/** The database handle type, taken from tenantDb so this module
 *  never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof tenantDb>[0];

const ROSTER_PATH = "/platform/api/v1/members/roster?product=schedule";

function refusal(status: number, error: string): PlatformRelayError {
  return new PlatformRelayError({ status, body: { error } });
}

const notFound = () => refusal(404, "タスクが見つかりません");
const movedOn = () => refusal(409, "ほかの画面で先に変更されました。今の内容を確かめてください");

/** A personal task is its owner's alone; a shared one is its
 *  registrant's and the Admin's to manage. */
function canManage(task: { scope: string; createdBy: string }, auth: AuthContext): boolean {
  return task.createdBy === auth.userId || (task.scope === "shared" && auth.role === "Admin");
}

function readerOf(auth: AuthContext): store.TaskReader {
  return { schoolId: auth.schoolId, userId: auth.userId, isAdmin: auth.role === "Admin" };
}

function viewOf(
  { task, assigneeIds, assigned, completedAt }: store.TaskForReader,
  auth: AuthContext,
): TaskView {
  return {
    id: task.id,
    scope: task.scope as TaskScope,
    title: task.title,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    memo: task.memo,
    creatorTeacherId: task.creatorTeacherId,
    mine: task.createdBy === auth.userId,
    assigneeIds,
    assigned,
    completedAt: completedAt ? completedAt.toISOString() : null,
    canManage: canManage(task, auth),
    revision: task.revision,
  };
}

/**
 * The members' tasks (Issue #380, ODN's decisions of 2026-12-28).
 * Every member, a Viewer included, registers personal and shared
 * tasks and marks their own completion.
 *
 * What a reader may see is settled here and in the store, never on
 * the screen: another member's personal task answers exactly as one
 * that does not exist (404), to an Admin too, and who has finished a
 * shared task is told only to its registrant and the Admin. A
 * shared task narrowed to some members (Issue #394) is, to the
 * others, one that does not exist; its registrant and the Admin see
 * it, and finish it only when they are among those chosen.
 *
 * The 〆切 column's lines come from getDeadlineTasks and not from
 * getRange: the range bundle is what the family tables, the public
 * page and the issued documents are made of, so a task that never
 * enters it cannot reach them.
 */
export function createTaskActions(db: Db, platformClient: PlatformApiClient) {
  async function load(auth: AuthContext, id: string): Promise<store.TaskForReader> {
    const found = await store.getTask(db, readerOf(auth), id);
    if (!found) throw notFound();
    return found;
  }

  async function loadManaged(auth: AuthContext, id: string): Promise<store.TaskForReader> {
    const found = await load(auth, id);
    if (!canManage(found.task, auth)) {
      throw new AuthAccessError(403, "共通タスクを扱えるのは、登録した人と管理者だけです");
    }
    return found;
  }

  /** The members who can use this product today. */
  async function readRoster(cookie: string): Promise<TaskRoster["members"]> {
    const roster = unwrapPlatformResult(await platformClient.getJson(ROSTER_PATH, cookie));
    const members = (roster as { items?: unknown } | null)?.items;
    if (!Array.isArray(members)) throw refusal(502, "メンバーの一覧を取得できませんでした");
    return (members as { personId: string; name: string }[]).map((m) => ({
      userId: m.personId,
      name: m.name,
    }));
  }

  /** Refuses an assignee who is not on the roster. One already on
   *  the task may stay after leaving it: dropping them unasked could
   *  empty the list, which would open the task to everyone. */
  async function checkAssignees(ids: string[], cookie: string, already: string[] = []) {
    const added = ids.filter((id) => !already.includes(id));
    if (added.length === 0) return;
    const roster = new Set((await readRoster(cookie)).map((m) => m.userId));
    if (added.some((id) => !roster.has(id))) {
      throw refusal(400, "選んだ相手の中に、行事予定を使えない人がいます。選び直してください");
    }
  }

  return defineActions({
    /** The reader's own list: their personal tasks and the shared
     *  ones they may see, in deadline order. */
    getTasks: scheduleAction("view.read", async ({ auth }) => {
      const rows = await store.listTasks(db, readerOf(auth));
      return { items: rows.map((row) => viewOf(row, auth)) };
    }),

    /** The tasks due in a period, for a staff view's 〆切 column.
     *  Any other view has none, whoever asks. */
    getDeadlineTasks: scheduleAction(
      "view.read",
      async ({ auth, request }): Promise<{ items: DeadlineTask[] }> => {
        const input = getDeadlineTasksInputSchema.parse(request);
        const views = await viewsStore.getViews(db, auth.schoolId);
        if (views.find((v) => v.id === input.viewId)?.audience !== "staff") return { items: [] };
        const sharedOnly = input.sharedOnly === true;
        const rows = await store.listTasks(db, readerOf(auth), {
          from: input.from,
          to: input.to,
          everyonesOnly: sharedOnly,
        });
        return {
          items: rows.map(({ task, completedAt }) => ({
            id: task.id,
            scope: task.scope as TaskScope,
            title: task.title,
            dueDate: task.dueDate,
            dueTime: task.dueTime,
            // The board is read by everyone, so it is not told what
            // the member signed in on it has finished.
            done: !sharedOnly && completedAt !== null,
          })),
        };
      },
    ),

    createTask: scheduleAction("task.write", async ({ auth, request }) => {
      const input = createTaskInputSchema.parse(request);
      const assigneeIds = input.assigneeIds ?? [];
      await checkAssignees(assigneeIds, input.cookie);
      const id = randomUUID();
      const task = {
        id,
        scope: input.scope,
        title: input.title,
        dueDate: input.dueDate,
        dueTime: input.dueTime ?? null,
        memo: input.memo || null,
        createdBy: auth.userId,
        creatorTeacherId: auth.teacherId,
      };
      await store.insertTask(db, auth.schoolId, task, assigneeIds);
      return viewOf(await load(auth, id), auth);
    }),

    updateTask: scheduleAction("task.write", async ({ auth, request }) => {
      const input = updateTaskInputSchema.parse(request);
      const { task, assigneeIds } = await loadManaged(auth, input.id);
      if (input.assigneeIds?.length) {
        if (task.scope !== "shared") throw refusal(400, "自分のタスクに相手は選べません");
        await checkAssignees(input.assigneeIds, input.cookie, assigneeIds);
      }
      const updated = await store.updateTask(
        db,
        readerOf(auth),
        input.id,
        input.revision,
        {
          title: input.title,
          dueDate: input.dueDate,
          dueTime: input.dueTime ?? null,
          memo: input.memo || null,
        },
        input.assigneeIds,
      );
      if (!updated) throw movedOn();
      return viewOf(await load(auth, input.id), auth);
    }),

    /** A shared task goes from every list, completions and all. */
    deleteTask: scheduleAction("task.write", async ({ auth, request }) => {
      const input = deleteTaskInputSchema.parse(request);
      await loadManaged(auth, input.id);
      if (!(await store.deleteTask(db, readerOf(auth), input.id, input.revision))) {
        throw movedOn();
      }
      return { deleted: true };
    }),

    /** The reader's own completion; there is no way to set anyone
     *  else's. */
    setTaskDone: scheduleAction("task.write", async ({ auth, request }) => {
      const input = setTaskDoneInputSchema.parse(request);
      const result = await store.setTaskDone(db, readerOf(auth), input.id, input.done);
      if (result === "missing") throw notFound();
      if (result === "notAssigned") {
        throw new AuthAccessError(403, "完了を付けられるのは、このタスクの対象の人だけです");
      }
      return viewOf(await load(auth, input.id), auth);
    }),

    /** Whom a shared task can be narrowed to (Issue #394). Every
     *  member registers shared tasks, so every member may ask; the
     *  platform answers under their own session. */
    getTaskRoster: scheduleAction("task.write", async ({ request }): Promise<TaskRoster> => {
      const { cookie } = getTaskRosterInputSchema.parse(request);
      return { members: await readRoster(cookie) };
    }),

    /** Who has finished a shared task and who has not: the members
     *  it is for, among those who can use this product today. */
    getTaskProgress: scheduleAction(
      "task.write",
      async ({ auth, request }): Promise<TaskProgress> => {
        const input = getTaskProgressInputSchema.parse(request);
        const { task, assigneeIds } = await loadManaged(auth, input.id);
        if (task.scope !== "shared") throw refusal(400, "共通タスクではありません");
        const [roster, completions] = await Promise.all([
          readRoster(input.cookie),
          store.listCompletions(db, auth.schoolId, task.id),
        ]);
        const members =
          assigneeIds.length > 0 ? roster.filter((m) => assigneeIds.includes(m.userId)) : roster;
        const completedAt = new Map(completions.map((c) => [c.userId, c.completedAt]));
        return {
          members: members.map((m) => ({
            ...m,
            completedAt: completedAt.get(m.userId)?.toISOString() ?? null,
          })),
        };
      },
    ),
  });
}
