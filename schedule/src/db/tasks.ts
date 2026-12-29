import { and, asc, eq, exists, gte, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  taskAssignees,
  taskCompletions,
  tasks,
  type TaskCompletionRow,
  type TaskRow,
} from "./schema.js";

/**
 * The members' tasks (Issue #380): the store. Every read and write
 * of a task names the reader, and the condition that keeps a
 * personal task to its owner, and a narrowed one to its assignees
 * (visibleTo), is part of the SQL itself, so no caller can receive
 * another member's task by forgetting to filter.
 */

/** Who is asking. An Admin sees every shared task (Issue #394). */
export interface TaskReader {
  schoolId: string;
  userId: string;
  isAdmin: boolean;
}

/** Rows of task_assignees belonging to the task of the outer query. */
function assigneesOf(db: Pick<Db, "select">, ...more: SQL[]) {
  return db
    .select({ one: sql`1` })
    .from(taskAssignees)
    .where(
      and(eq(taskAssignees.schoolId, tasks.schoolId), eq(taskAssignees.taskId, tasks.id), ...more),
    );
}

/** A task without assignees is everyone's (Issue #394). */
function forEveryone(db: Pick<Db, "select">): SQL {
  return notExists(assigneesOf(db));
}

/** One's own tasks, and the shared ones that are everyone's or
 *  narrowed to the reader; an Admin has every shared one. */
function visibleTo(db: Pick<Db, "select">, reader: TaskReader): SQL {
  return and(
    eq(tasks.schoolId, reader.schoolId),
    or(
      eq(tasks.createdBy, reader.userId),
      and(
        eq(tasks.scope, "shared"),
        reader.isAdmin
          ? undefined
          : or(forEveryone(db), exists(assigneesOf(db, eq(taskAssignees.userId, reader.userId)))),
      ),
    ),
  ) as SQL;
}

/** A task as it concerns the reader. */
export interface TaskForReader {
  task: TaskRow;
  /** Whom a shared task is narrowed to; empty when everyone's. */
  assigneeIds: string[];
  /** The task is the reader's to finish. */
  assigned: boolean;
  /** The reader's own completion. One recorded before they were
   *  taken off the task is kept in the table but not told here. */
  completedAt: Date | null;
}

function selectTasks(db: Pick<Db, "select">, reader: TaskReader, ...conditions: SQL[]) {
  return db
    .select({
      task: tasks,
      // In the same statement as the task, so the two always belong
      // to one moment.
      assigneeIds: sql<string[]>`(
        select coalesce(json_agg(${taskAssignees.userId} order by ${taskAssignees.userId}), '[]'::json)
        from ${taskAssignees}
        where ${taskAssignees.schoolId} = ${tasks.schoolId}
          and ${taskAssignees.taskId} = ${tasks.id}
      )`,
      completedAt: taskCompletions.completedAt,
    })
    .from(tasks)
    .leftJoin(
      taskCompletions,
      and(
        eq(taskCompletions.schoolId, tasks.schoolId),
        eq(taskCompletions.taskId, tasks.id),
        eq(taskCompletions.userId, reader.userId),
      ),
    )
    .where(and(visibleTo(db, reader), ...conditions));
}

function forReader(
  row: Pick<TaskForReader, "task" | "assigneeIds" | "completedAt">,
  reader: TaskReader,
): TaskForReader {
  // A personal task the reader can see is their own, and has no
  // assignees.
  const assigned = row.assigneeIds.length === 0 || row.assigneeIds.includes(reader.userId);
  return { ...row, assigned, completedAt: assigned ? row.completedAt : null };
}

/** The tasks the reader may see, in deadline order; on one day, a
 *  timed deadline stands before one that names the day alone. */
export async function listTasks(
  db: Db,
  reader: TaskReader,
  filter: {
    from?: string;
    to?: string;
    /** Only the shared tasks that are everyone's (the board). */
    everyonesOnly?: boolean;
  } = {},
): Promise<TaskForReader[]> {
  const conditions: SQL[] = [];
  if (filter.from) conditions.push(gte(tasks.dueDate, filter.from));
  if (filter.to) conditions.push(lte(tasks.dueDate, filter.to));
  if (filter.everyonesOnly) conditions.push(eq(tasks.scope, "shared"), forEveryone(db));
  const rows = await selectTasks(db, reader, ...conditions).orderBy(
    asc(tasks.dueDate),
    sql`${tasks.dueTime} asc nulls last`,
    asc(tasks.createdAt),
    asc(tasks.id),
  );
  return rows.map((row) => forReader(row, reader));
}

export async function getTask(
  db: Pick<Db, "select">,
  reader: TaskReader,
  id: string,
): Promise<TaskForReader | null> {
  const [row] = await selectTasks(db, reader, eq(tasks.id, id));
  return row ? forReader(row, reader) : null;
}

export type NewTask = Pick<
  TaskRow,
  "id" | "scope" | "title" | "dueDate" | "dueTime" | "memo" | "createdBy" | "creatorTeacherId"
>;

async function insertAssignees(
  db: Pick<Db, "insert">,
  schoolId: string,
  taskId: string,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) return;
  await db.insert(taskAssignees).values(userIds.map((userId) => ({ schoolId, taskId, userId })));
}

export async function insertTask(
  db: Db,
  schoolId: string,
  task: NewTask,
  assigneeIds: string[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(tasks).values({ schoolId, ...task });
    await insertAssignees(tx, schoolId, task.id, assigneeIds);
  });
}

/** Rewrites a task still at the revision the caller saw, and its
 *  assignees when they are given; nobody's completion is touched,
 *  so one taken off the task and put back finds theirs again.
 *  False when it has moved on or is gone. */
export async function updateTask(
  db: Db,
  reader: TaskReader,
  id: string,
  revision: number,
  set: Pick<TaskRow, "title" | "dueDate" | "dueTime" | "memo">,
  assigneeIds?: string[],
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(tasks)
      .set({ ...set, revision: revision + 1, updatedAt: new Date() })
      .where(and(visibleTo(tx, reader), eq(tasks.id, id), eq(tasks.revision, revision)))
      .returning({ id: tasks.id });
    if (rows.length === 0) return false;
    if (assigneeIds) {
      await tx
        .delete(taskAssignees)
        .where(and(eq(taskAssignees.schoolId, reader.schoolId), eq(taskAssignees.taskId, id)));
      await insertAssignees(tx, reader.schoolId, id, assigneeIds);
    }
    return true;
  });
}

/** Deletes a task still at the revision the caller saw; its
 *  assignees and everyone's completions go with it (the foreign
 *  keys' cascade). */
export async function deleteTask(
  db: Db,
  reader: TaskReader,
  id: string,
  revision: number,
): Promise<boolean> {
  const rows = await db
    .delete(tasks)
    .where(and(visibleTo(db, reader), eq(tasks.id, id), eq(tasks.revision, revision)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}

/** Records or takes back the reader's own completion. Marking a
 *  finished task again keeps the first time. "missing" when the
 *  reader has no such task, "notAssigned" when they see it but it
 *  is not theirs to finish. The task's row is locked first, and
 *  only then is it read: a deletion or a change of the assignees
 *  (which rewrites that row) cannot slip between the look and the
 *  write. */
export async function setTaskDone(
  db: Db,
  reader: TaskReader,
  id: string,
  done: boolean,
): Promise<"saved" | "missing" | "notAssigned"> {
  const { schoolId, userId } = reader;
  return db.transaction(async (tx) => {
    await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.schoolId, schoolId), eq(tasks.id, id)))
      .for("share");
    const found = await getTask(tx, reader, id);
    if (!found) return "missing";
    if (!found.assigned) return "notAssigned";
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
    return "saved";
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
