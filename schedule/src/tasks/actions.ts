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
  setTaskDoneInputSchema,
  updateTaskInputSchema,
  type DeadlineTask,
  type TaskProgress,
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

function viewOf({ task, completedAt }: store.TaskWithDone, auth: AuthContext): TaskView {
  return {
    id: task.id,
    scope: task.scope as TaskScope,
    title: task.title,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    memo: task.memo,
    creatorTeacherId: task.creatorTeacherId,
    mine: task.createdBy === auth.userId,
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
 * shared task is told only to its registrant and the Admin.
 *
 * The 〆切 column's lines come from getDeadlineTasks and not from
 * getRange: the range bundle is what the family tables, the public
 * page and the issued documents are made of, so a task that never
 * enters it cannot reach them.
 */
export function createTaskActions(db: Db, platformClient: PlatformApiClient) {
  async function load(auth: AuthContext, id: string): Promise<store.TaskWithDone> {
    const found = await store.getTask(db, auth.schoolId, auth.userId, id);
    if (!found) throw notFound();
    return found;
  }

  async function loadManaged(auth: AuthContext, id: string): Promise<store.TaskWithDone> {
    const found = await load(auth, id);
    if (!canManage(found.task, auth)) {
      throw new AuthAccessError(403, "共通タスクを扱えるのは、登録した人と管理者だけです");
    }
    return found;
  }

  return defineActions({
    /** The reader's own list: their personal tasks and every shared
     *  one, in deadline order. */
    getTasks: scheduleAction("view.read", async ({ auth }) => {
      const rows = await store.listTasks(db, auth.schoolId, auth.userId);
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
        const rows = await store.listTasks(db, auth.schoolId, auth.userId, {
          from: input.from,
          to: input.to,
          sharedOnly,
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
      const task = await store.insertTask(db, auth.schoolId, {
        id: randomUUID(),
        scope: input.scope,
        title: input.title,
        dueDate: input.dueDate,
        dueTime: input.dueTime ?? null,
        memo: input.memo || null,
        createdBy: auth.userId,
        creatorTeacherId: auth.teacherId,
      });
      return viewOf({ task, completedAt: null }, auth);
    }),

    updateTask: scheduleAction("task.write", async ({ auth, request }) => {
      const input = updateTaskInputSchema.parse(request);
      await loadManaged(auth, input.id);
      const updated = await store.updateTask(
        db,
        auth.schoolId,
        auth.userId,
        input.id,
        input.revision,
        {
          title: input.title,
          dueDate: input.dueDate,
          dueTime: input.dueTime ?? null,
          memo: input.memo || null,
        },
      );
      if (!updated) throw movedOn();
      return viewOf(await load(auth, input.id), auth);
    }),

    /** A shared task goes from everyone's list, completions and all. */
    deleteTask: scheduleAction("task.write", async ({ auth, request }) => {
      const input = deleteTaskInputSchema.parse(request);
      await loadManaged(auth, input.id);
      if (!(await store.deleteTask(db, auth.schoolId, auth.userId, input.id, input.revision))) {
        throw movedOn();
      }
      return { deleted: true };
    }),

    /** The reader's own completion; there is no way to set anyone
     *  else's. */
    setTaskDone: scheduleAction("task.write", async ({ auth, request }) => {
      const input = setTaskDoneInputSchema.parse(request);
      if (!(await store.setTaskDone(db, auth.schoolId, auth.userId, input.id, input.done))) {
        throw notFound();
      }
      return viewOf(await load(auth, input.id), auth);
    }),

    /** Who has finished a shared task and who has not, among the
     *  members who can use this product today. */
    getTaskProgress: scheduleAction(
      "task.write",
      async ({ auth, request }): Promise<TaskProgress> => {
        const input = getTaskProgressInputSchema.parse(request);
        const { task } = await loadManaged(auth, input.id);
        if (task.scope !== "shared") throw refusal(400, "共通タスクではありません");
        const [roster, completions] = await Promise.all([
          platformClient.getJson(ROSTER_PATH, input.cookie).then(unwrapPlatformResult),
          store.listCompletions(db, auth.schoolId, task.id),
        ]);
        const members = (roster as { items?: unknown } | null)?.items;
        if (!Array.isArray(members)) throw refusal(502, "メンバーの一覧を取得できませんでした");
        const completedAt = new Map(completions.map((c) => [c.userId, c.completedAt]));
        return {
          members: (members as { personId: string; name: string }[]).map((m) => ({
            userId: m.personId,
            name: m.name,
            completedAt: completedAt.get(m.personId)?.toISOString() ?? null,
          })),
        };
      },
    ),
  });
}
