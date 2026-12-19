import { z } from "zod";

/**
 * The staff's requests for entries (Issue #266, ODN's decisions of
 * 2026-12-19): a member who may not write the table asks for an
 * event, a business trip or a leave; an Editor or an Admin
 * approves it — the approval makes the entry — or rejects it with
 * a reason. These are the judgments both the schedule server and
 * its screens make about one request, kept here so the two can
 * never drift apart. The server's answer is the one that counts:
 * a request a reader may not see is never sent to them.
 */

/** Where a request stands. "approving" is the short step between
 *  an approval being accepted and its entry standing: the entry is
 *  being made, and nothing else may act on the request meanwhile. */
export const entryRequestStatusSchema = z.enum(["pending", "approving", "approved", "rejected"]);
export type EntryRequestStatus = z.infer<typeof entryRequestStatusSchema>;

/**
 * Who may see the requests — the school's setting (論点4, ODN's
 * own words: 「公開範囲は設定で変えられるようにしてください」).
 * "requester_and_editors" (the default): the person who sent it,
 * the Editors and the Admins. "all_staff": every member of the
 * school. A leave request's contents stay with the Admin and the
 * person whatever the setting says (論点4付随).
 */
export const requestVisibilitySchema = z.enum(["requester_and_editors", "all_staff"]);
export type RequestVisibility = z.infer<typeof requestVisibilitySchema>;

export const DEFAULT_REQUEST_VISIBILITY: RequestVisibility = "requester_and_editors";

/** The slice of a request the judgments read. */
export interface EntryRequestSubject {
  subjectKind: "event" | "absence";
  /** The event kind or absence kind code. */
  kind: string;
  /** The absence's person (a staff id), or null for an event. */
  staffId: string | null;
  /** The person id of who sent the request. */
  requestedBy: string;
}

/** The slice of a reader the judgments read. */
export interface EntryRequestReader {
  userId: string;
  /** The staff id the reader's membership is linked to, if any. */
  teacherId: string | null | undefined;
  role: "Admin" | "Editor" | "Viewer";
}

/** Whether a request asks for a leave: its contents are private
 *  to the Admin and the person, and only the Admin decides it. */
export function isLeaveRequest(
  request: Pick<EntryRequestSubject, "subjectKind" | "kind">,
): boolean {
  return request.subjectKind === "absence" && request.kind === "leave";
}

/**
 * Whether this reader may see the request — that it exists, where
 * it stands, and its mark on the table. The person who sent it
 * always may: they follow their own request. A leave request is
 * otherwise the Admin's and the person's (the one the leave is
 * about) under any setting: an Editor learns only how many there
 * are (論点4付随). Any other request is the Editors' and the
 * Admins' work, and every member's to see when the school chose
 * "all_staff".
 *
 * Seeing a leave request is not seeing its private contents: see
 * canViewLeaveRequestPrivate.
 */
export function canViewEntryRequest(
  request: EntryRequestSubject,
  reader: EntryRequestReader,
  visibility: RequestVisibility,
): boolean {
  if (request.requestedBy === reader.userId) return true;
  if (isLeaveRequest(request)) {
    return (
      reader.role === "Admin" || (reader.teacherId != null && request.staffId === reader.teacherId)
    );
  }
  if (reader.role === "Admin" || reader.role === "Editor") return true;
  return visibility === "all_staff";
}

/** Whether this reader may approve or reject the request: an
 *  Editor or an Admin, and for a leave request the Admin alone
 *  (論点4付随 (a)). */
export function canDecideEntryRequest(
  request: Pick<EntryRequestSubject, "subjectKind" | "kind">,
  reader: Pick<EntryRequestReader, "role">,
): boolean {
  if (isLeaveRequest(request)) return reader.role === "Admin";
  return reader.role === "Admin" || reader.role === "Editor";
}

/**
 * Whether this reader may see a leave request's private contents —
 * its classification, its texts (purpose, note, location), its
 * style and its additional items: the Admin and the person the
 * leave is about, exactly as for a leave on the table
 * (canViewAbsencePrivate / canViewAbsenceTexts). Someone who sent
 * a leave request for a colleague follows its status, dates,
 * person and kind, but not what the request — or the Admin's
 * correction of it — says about the colleague's leave. Any other
 * request has no private part.
 */
export function canViewLeaveRequestPrivate(
  request: Pick<EntryRequestSubject, "subjectKind" | "kind" | "staffId">,
  reader: Pick<EntryRequestReader, "teacherId" | "role">,
): boolean {
  if (!isLeaveRequest(request)) return true;
  return (
    reader.role === "Admin" || (reader.teacherId != null && request.staffId === reader.teacherId)
  );
}

/** The fields of a leave record that stay with the Admin and the
 *  person (the same fields the platform leaves out of a leave for
 *  other readers). */
export const LEAVE_REQUEST_PRIVATE_FIELDS = [
  "subdivisionKey",
  "purpose",
  "note",
  "location",
  "textColor",
  "bold",
  "badgeId",
] as const;

/** A leave request's record with its private fields taken out. */
export function withoutLeavePrivateFields(
  record: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...record };
  for (const field of LEAVE_REQUEST_PRIVATE_FIELDS) delete out[field];
  return out;
}
