import { and, asc, eq, gte, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "./client.js";
import { taskCompletions, tasks, type TaskCompletionRow, type TaskRow } from "./schema.js";

/**
 * The members' tasks (Issue #380): the store. Every read and write
 * of a task names the reader, and the condition that keeps a
 * personal task to its owner (visibleTo) is part of the SQL itself,
 * so no caller can receive another member's task by forgetting to
 * filter.
 */

function visibleTo(schoolId: string, userId: string): SQL {
  return and(
    eq(tasks.schoolId, schoolId),
    or(eq(tasks.scope, "shared"), eq(tasks.createdBy, userId)),
  ) as SQL;
}

/** A task with the reader's own completion, if any. */
export interface TaskWithDone {
  task: TaskRow;
  completedAt: Date | null;
}

/** The tasks the reader may see, in deadline order; on one day, a
 *  timed deadline stands before one that names the day alone. */
export async function listTasks(
  db: Db,
  schoolId: string,
  userId: string,
  filter: { from?: string; to?: string; sharedOnly?: boolean } = {},
): Promise<TaskWithDone[]> {
  const conditions: SQL[] = [visibleTo(schoolId, userId)];
  if (filter.from) conditions.push(gte(tasks.dueDate, filter.from));
  if (filter.to) conditions.push(lte(tasks.dueDate, filter.to));
  if (filter.sharedOnly) conditions.push(eq(tasks.scope, "shared"));
  return db
    .select({ task: tasks, completedAt: taskCompletions.completedAt })
    .from(tasks)
    .leftJoin(
      taskCompletions,
      and(
        eq(taskCompletions.schoolId, tasks.schoolId),
        eq(taskCompletions.taskId, tasks.id),
        eq(taskCompletions.userId, userId),
      ),
    )
    .where(and(...conditions))
    .orderBy(
      asc(tasks.dueDate),
      sql`${tasks.dueTime} asc nulls last`,
      asc(tasks.createdAt),
      asc(tasks.id),
    );
}

export async function getTask(
  db: Db,
  schoolId: string,
  userId: string,
  id: string,
): Promise<TaskWithDone | null> {
  const rows = await db
    .select({ task: tasks, completedAt: taskCompletions.completedAt })
    .from(tasks)
    .leftJoin(
      taskCompletions,
      and(
        eq(taskCompletions.schoolId, tasks.schoolId),
        eq(taskCompletions.taskId, tasks.id),
        eq(taskCompletions.userId, userId),
      ),
    )
    .where(and(visibleTo(schoolId, userId), eq(tasks.id, id)));
  return rows[0] ?? null;
}

export type NewTask = Pick<
  TaskRow,
  "id" | "scope" | "title" | "dueDate" | "dueTime" | "memo" | "createdBy" | "creatorTeacherId"
>;

export async function insertTask(db: Db, schoolId: string, task: NewTask): Promise<TaskRow> {
  const rows = await db
    .insert(tasks)
    .values({ schoolId, ...task })
    .returning();
  return rows[0] as TaskRow;
}

/** Rewrites a task still at the revision the caller saw. False
 *  when it has moved on or is gone. */
export async function updateTask(
  db: Db,
  schoolId: string,
  userId: string,
  id: string,
  revision: number,
  set: Pick<TaskRow, "title" | "dueDate" | "dueTime" | "memo">,
): Promise<boolean> {
  const rows = await db
    .update(tasks)
    .set({ ...set, revision: revision + 1, updatedAt: new Date() })
    .where(and(visibleTo(schoolId, userId), eq(tasks.id, id), eq(tasks.revision, revision)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}

/** Deletes a task still at the revision the caller saw; everyone's
 *  completions go with it (the foreign key's cascade). */
export async function deleteTask(
  db: Db,
  schoolId: string,
  userId: string,
  id: string,
  revision: number,
): Promise<boolean> {
  const rows = await db
    .delete(tasks)
    .where(and(visibleTo(schoolId, userId), eq(tasks.id, id), eq(tasks.revision, revision)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}

/** Records or takes back the reader's own completion. Marking a
 *  finished task again keeps the first time. False when the reader
 *  has no such task; the row lock keeps a deletion at the same
 *  moment from slipping between the look and the write. */
export async function setTaskDone(
  db: Db,
  schoolId: string,
  userId: string,
  id: string,
  done: boolean,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const found = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(visibleTo(schoolId, userId), eq(tasks.id, id)))
      .for("share");
    if (found.length === 0) return false;
    if (done) {
      await tx
        .insert(taskCompletions)
        .values({ schoolId, taskId: id, userId })
        .onConflictDoNothing();
    } else {
      await tx
        .delete(taskCompletions)
        .where(
          and(
            eq(taskCompletions.schoolId, schoolId),
            eq(taskCompletions.taskId, id),
            eq(taskCompletions.userId, userId),
          ),
        );
    }
    return true;
  });
}

/** Everyone's completions of one task. The caller has already
 *  judged that the reader may see them. */
export async function listCompletions(
  db: Db,
  schoolId: string,
  taskId: string,
): Promise<TaskCompletionRow[]> {
  return db
    .select()
    .from(taskCompletions)
    .where(and(eq(taskCompletions.schoolId, schoolId), eq(taskCompletions.taskId, taskId)));
}
