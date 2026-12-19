import { and, desc, eq, gte, inArray, lte, type SQL } from "drizzle-orm";
import {
  DEFAULT_REQUEST_VISIBILITY,
  requestVisibilitySchema,
  type EntryRequestStatus,
  type RequestVisibility,
} from "@school-manage/calendar-types";
import type { Db } from "./client.js";
import { entryRequests, schoolSettings, type EntryRequestRow } from "./schema.js";

/**
 * The staff's requests (Issue #266): the store. Every read and
 * write names the school; a decision is a conditional update on
 * the row's status and revision, so two deciders acting on the
 * same request at once cannot both succeed — the second finds the
 * row moved on and gets null (the caller answers 409).
 */

export interface NewEntryRequest {
  id: string;
  subjectKind: "event" | "absence";
  kind: string;
  templateKey: string | null;
  fromDate: string;
  toDate: string;
  staffId: string | null;
  payload: Record<string, unknown>;
  values: unknown[];
  memo: string | null;
  requestedBy: string;
  requesterTeacherId: string | null;
}

export async function insertEntryRequest(
  db: Db,
  schoolId: string,
  entry: NewEntryRequest,
): Promise<EntryRequestRow> {
  const rows = await db
    .insert(entryRequests)
    .values({ schoolId, ...entry, status: "pending" })
    .returning();
  return rows[0] as EntryRequestRow;
}

export async function getEntryRequest(
  db: Db,
  schoolId: string,
  id: string,
): Promise<EntryRequestRow | null> {
  const rows = await db
    .select()
    .from(entryRequests)
    .where(and(eq(entryRequests.schoolId, schoolId), eq(entryRequests.id, id)));
  return (rows[0] as EntryRequestRow | undefined) ?? null;
}

export interface EntryRequestFilter {
  /** One status, or any of several. */
  status?: EntryRequestStatus | readonly EntryRequestStatus[] | undefined;
  /** Requests whose span overlaps [from, to]. */
  from?: string | undefined;
  to?: string | undefined;
  requestedBy?: string | undefined;
}

export async function listEntryRequests(
  db: Db,
  schoolId: string,
  filter: EntryRequestFilter = {},
): Promise<EntryRequestRow[]> {
  const conditions: SQL[] = [eq(entryRequests.schoolId, schoolId)];
  if (typeof filter.status === "string") conditions.push(eq(entryRequests.status, filter.status));
  else if (filter.status && filter.status.length > 0) {
    conditions.push(inArray(entryRequests.status, [...filter.status]));
  }
  if (filter.from) conditions.push(gte(entryRequests.toDate, filter.from));
  if (filter.to) conditions.push(lte(entryRequests.fromDate, filter.to));
  if (filter.requestedBy) conditions.push(eq(entryRequests.requestedBy, filter.requestedBy));
  return db
    .select()
    .from(entryRequests)
    .where(and(...conditions))
    .orderBy(desc(entryRequests.requestedAt), entryRequests.id);
}

/**
 * Moves a request on, but only from the state the caller saw: the
 * named status and revision. The revision always advances. Null
 * when the row is gone or no longer in that state.
 */
export async function transitionEntryRequest(
  db: Db,
  schoolId: string,
  id: string,
  from: { status: EntryRequestStatus; revision: number },
  set: Partial<
    Pick<
      EntryRequestRow,
      | "status"
      | "payload"
      | "values"
      | "fromDate"
      | "toDate"
      | "staffId"
      | "kind"
      | "decidedBy"
      | "decidedAt"
      | "rejectReason"
      | "createdSubjectId"
      | "createdSubjectRevision"
      | "createdValuesDigest"
      | "reservedSubjectId"
    >
  >,
): Promise<EntryRequestRow | null> {
  const rows = await db
    .update(entryRequests)
    .set({ ...set, revision: from.revision + 1, updatedAt: new Date() })
    .where(
      and(
        eq(entryRequests.schoolId, schoolId),
        eq(entryRequests.id, id),
        eq(entryRequests.status, from.status),
        eq(entryRequests.revision, from.revision),
      ),
    )
    .returning();
  return (rows[0] as EntryRequestRow | undefined) ?? null;
}

/** Removes a pending request its own sender takes back. True when
 *  a row went. */
export async function withdrawEntryRequest(
  db: Db,
  schoolId: string,
  id: string,
  requestedBy: string,
): Promise<boolean> {
  const rows = await db
    .delete(entryRequests)
    .where(
      and(
        eq(entryRequests.schoolId, schoolId),
        eq(entryRequests.id, id),
        eq(entryRequests.requestedBy, requestedBy),
        eq(entryRequests.status, "pending"),
      ),
    )
    .returning({ id: entryRequests.id });
  return rows.length > 0;
}

/** The school's request visibility setting; a school with no
 *  settings row yet takes the default. */
export async function getRequestVisibility(db: Db, schoolId: string): Promise<RequestVisibility> {
  const rows = await db
    .select({ requestVisibility: schoolSettings.requestVisibility })
    .from(schoolSettings)
    .where(eq(schoolSettings.schoolId, schoolId));
  const parsed = requestVisibilitySchema.safeParse(rows[0]?.requestVisibility);
  return parsed.success ? parsed.data : DEFAULT_REQUEST_VISIBILITY;
}
