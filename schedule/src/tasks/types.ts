import { z } from "zod";
import { dateStringSchema, timeStringSchema } from "@school-manage/calendar-types";

/** Payload shapes for the task actions (Issue #380). */
const nonEmptyString = z.string().min(1);
const revisionSchema = z.number().int().min(1);

const taskFields = {
  title: z.string().trim().min(1).max(200),
  dueDate: dateStringSchema,
  dueTime: timeStringSchema.nullable().optional(),
  memo: z.string().trim().max(2000).nullable().optional(),
};

export const createTaskInputSchema = z.object({
  scope: z.enum(["personal", "shared"]),
  ...taskFields,
});

/** The scope is not among the fields: turning a personal task into
 *  a shared one would show everyone what was written for oneself. */
export const updateTaskInputSchema = z.object({
  id: nonEmptyString,
  revision: revisionSchema,
  ...taskFields,
});

export const deleteTaskInputSchema = z.object({ id: nonEmptyString, revision: revisionSchema });

export const setTaskDoneInputSchema = z.object({ id: nonEmptyString, done: z.boolean() });

export const getDeadlineTasksInputSchema = z
  .object({
    viewId: nonEmptyString,
    from: dateStringSchema,
    to: dateStringSchema,
    /** The staff-room board asks for the shared tasks alone: it
     *  stands where everyone sees it. */
    sharedOnly: z.boolean().optional(),
  })
  .refine((v) => v.from <= v.to, { message: "from must be on or before to" });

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
  /** The reader has finished it. */
  done: boolean;
}

export interface TaskProgress {
  members: { userId: string; name: string; completedAt: string | null }[];
}
