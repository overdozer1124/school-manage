import { z } from "zod";
import { dateStringSchema, entryRequestStatusSchema } from "@school-manage/calendar-types";
import { eventValueInputSchema, subjectKindSchema } from "../events/types.js";

/**
 * Payload shapes for the staff's requests (Issue #266). The
 * record a request carries is the platform's event or absence
 * input; it is checked against the platform's own input schema
 * when the request is sent (so a request that could never be
 * approved is refused up front), and once more by the platform
 * itself when an approval makes the entry.
 */
const nonEmptyString = z.string().min(1);
const revisionSchema = z.number().int().min(1);
const recordSchema = z.looseObject({});

/** The memo to whoever decides, and a rejection's reason: one
 *  short line of plain words (論点3, 論点5). */
const shortTextSchema = z.string().max(500);

export const submitRequestInputSchema = z.object({
  cookie: nonEmptyString,
  subjectKind: subjectKindSchema,
  templateKey: nonEmptyString.nullable().optional(),
  record: recordSchema,
  values: z.array(eventValueInputSchema).optional(),
  memo: shortTextSchema.nullable().optional(),
});
export type SubmitRequestInput = z.infer<typeof submitRequestInputSchema>;

export const getRequestsInputSchema = z
  .object({
    cookie: nonEmptyString,
    from: dateStringSchema.optional(),
    to: dateStringSchema.optional(),
    /** One status; "pending" also brings the requests whose
     *  approval is under way ("approving"): both still wait. */
    status: entryRequestStatusSchema.optional(),
    /** The confirmation queue asks whether an entry like each
     *  request already stands (論点5付随): the same title on the
     *  same day, or the same person away on an overlapping day. */
    withDuplicates: z.boolean().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "from must not be after to" });
export type GetRequestsInput = z.infer<typeof getRequestsInputSchema>;

/** Asks whether an entry like this one already stands — the
 *  record as the decider is about to approve it, corrections
 *  included (論点5付随). */
export const checkRequestDuplicateInputSchema = z.object({
  cookie: nonEmptyString,
  subjectKind: subjectKindSchema,
  record: recordSchema,
});

export const getMyRequestsInputSchema = z.object({ cookie: nonEmptyString });

export const approveRequestInputSchema = z.object({
  cookie: nonEmptyString,
  id: nonEmptyString,
  revision: revisionSchema,
  /** The record as the decider corrected it (論点5 (a)); absent
   *  approves the request as it was sent. */
  record: recordSchema.optional(),
  values: z.array(eventValueInputSchema).optional(),
});
export type ApproveRequestInput = z.infer<typeof approveRequestInputSchema>;

export const rejectRequestInputSchema = z.object({
  cookie: nonEmptyString,
  id: nonEmptyString,
  revision: revisionSchema,
  reason: shortTextSchema.nullable().optional(),
});
export type RejectRequestInput = z.infer<typeof rejectRequestInputSchema>;

export const revertRequestInputSchema = z.object({
  cookie: nonEmptyString,
  id: nonEmptyString,
  revision: revisionSchema,
});
export type RevertRequestInput = z.infer<typeof revertRequestInputSchema>;

export const withdrawRequestInputSchema = z.object({
  cookie: nonEmptyString,
  id: nonEmptyString,
});
