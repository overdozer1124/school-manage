import { z } from "zod";
import { dateStringSchema, timeStringSchema } from "@school-manage/calendar-types";

/** Payload shapes for the task actions (Issue #380). */
const nonEmptyString = z.string().min(1);
const revisionSchema = z.number().int().min(1);
/** The caller's session, put in by the HTTP layer; only the roster
 *  read needs it. */
const cookieSchema = z.string().default("");

const taskFields = {
  title: z.string().trim().min(1).max(200),
  dueDate: dateStringSchema,
  dueTime: timeStringSchema.nullable().optional(),
  memo: z.string().trim().max(2000).nullable().optional(),
};

/** The members a shared task is narrowed to (Issue #394), by
 *  person id; an empty list is everyone. */
const assigneeIdsSchema = z
  .array(nonEmptyString)
  .max(1000)
  .transform((ids) => [...new Set(ids)]);

export const createTaskInputSchema = z
  .object({
    scope: z.enum(["personal", "shared"]),
    ...taskFields,
    assigneeIds: assigneeIdsSchema.optional(),
    cookie: cookieSchema,
  })
  .refine((v) => v.scope === "shared" || !v.assigneeIds?.length, {
    message: "a personal task has no assignees",
    path: ["assigneeIds"],
  });

/** The scope is not among the fields: turning a personal task into
 *  a shared one would show everyone what was written for oneself. */
export const updateTaskInputSchema = z.object({
  id: nonEmptyString,
  revision: revisionSchema,
  ...taskFields,
  /** Left out, the assignees stay as they are: a screen that does
   *  not know of them must not open a narrowed task to everyone. */
  assigneeIds: assigneeIdsSchema.optional(),
  cookie: cookieSchema,
});

export const deleteTaskInputSchema = z.object({ id: nonEmptyString, revision: revisionSchema });

export const setTaskDoneInputSchema = z.object({ id: nonEmptyString, done: z.boolean() });

export const getDeadlineTasksInputSchema = z
  .object({
    viewId: nonEmptyString,
    from: dateStringSchema,
    to: dateStringSchema,
    /** The staff-room board asks for the tasks shared with everyone
     *  alone: it stands where everyone sees it, so a task narrowed
     *  to some members (Issue #394) is left out too. */
    sharedOnly: z.boolean().optional(),
  })
  .refine((v) => v.from <= v.to, { message: "from must be on or before to" });

export const getTaskRosterInputSchema = z.object({ cookie: nonEmptyString });

export const getTaskProgressInputSchema = z.object({ id: nonEmptyString, cookie: nonEmptyString });

export type TaskScope = "personal" | "shared";

/** A task as its reader is shown it. */
export interface TaskView {
  id: string;
  scope: TaskScope;
  title: string;
  dueDate: string;
  dueTime: string | null;
  memo: string | null;
  creatorTeacherId: string | null;
  /** The reader registered it. */
  mine: boolean;
  /** The members a shared task is narrowed to, by person id; empty
   *  when it is everyone's (and for a personal task). */
  assigneeIds: string[];
  /** The task is the reader's to finish. False only on a narrowed
   *  task that they see as its registrant or as an Admin. */
  assigned: boolean;
  /** When the reader finished it; null while they have not. Never
   *  says anything of another member's completion. */
  completedAt: string | null;
  /** The reader may change and delete it — and, for a shared task,
   *  see everyone's completion. */
  canManage: boolean;
  revision: number;
}

/** A task as the 〆切 column draws it. */
export interface DeadlineTask {
  id: string;
  scope: TaskScope;
  title: string;
  dueDate: string;
  dueTime: string | null;
  /** The reader has finished it (never on one not theirs to finish). */
  done: boolean;
}

/** The members a shared task can be narrowed to: those who can use
 *  this product today, the same people an unnarrowed task counts. */
export interface TaskRoster {
  members: { userId: string; name: string }[];
}

export interface TaskProgress {
  members: { userId: string; name: string; completedAt: string | null }[];
}
