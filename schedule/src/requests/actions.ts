import { randomUUID } from "node:crypto";
import { AuthAccessError, defineActions, type AuthContext } from "@school-manage/platform-client";
import {
  absenceInputSchema,
  calendarEventInputSchema,
  canDecideEntryRequest,
  canViewEntryRequest,
  isLeaveRequest,
  type RequestVisibility,
} from "@school-manage/calendar-types";
import type { ValueType } from "../definitions/types.js";
import * as store from "../db/entryRequests.js";
import type { EntryRequestRow } from "../db/schema.js";
import type { tenantDb } from "../db/tenant.js";
import { createTargetResolver, loadItemWithOptions } from "../dailyValues/target.js";
import { validateDailyValue } from "../dailyValues/value.js";
import { createEventActions } from "../events/actions.js";
import type { EventValueInput, SubjectKind } from "../events/types.js";
import { scheduleAction } from "../permissions.js";
import { PlatformRelayError, type PlatformApiClient } from "../platformClient.js";
import {
  approveRequestInputSchema,
  getMyRequestsInputSchema,
  getRequestsInputSchema,
  rejectRequestInputSchema,
  revertRequestInputSchema,
  submitRequestInputSchema,
  withdrawRequestInputSchema,
} from "./types.js";

/** The database handle type, taken from tenantDb so this module
 *  never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof tenantDb>[0];

const EVENTS_PATH = "/platform/api/v1/calendar/events";
const ABSENCES_PATH = "/platform/api/v1/calendar/absences";

/** A request as a reader is shown it. */
export interface EntryRequestView {
  id: string;
  subjectKind: SubjectKind;
  kind: string;
  templateKey: string | null;
  fromDate: string;
  toDate: string;
  staffId: string | null;
  record: Record<string, unknown>;
  values: unknown[];
  memo: string | null;
  status: EntryRequestRow["status"];
  requestedBy: string;
  requesterTeacherId: string | null;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
  createdSubjectId: string | null;
  revision: number;
  /** The reader sent this request. */
  mine: boolean;
  /** The reader may approve or reject it. */
  canDecide: boolean;
  /** Set on the confirmation queue's read: an entry like this
   *  one already stands (the same title on the same day, or the
   *  same person away on an overlapping day). */
  duplicate?: boolean;
}

function readerOf(auth: AuthContext) {
  return { userId: auth.userId, teacherId: auth.teacherId, role: auth.role };
}

function viewOf(row: EntryRequestRow, auth: AuthContext): EntryRequestView {
  return {
    id: row.id,
    subjectKind: row.subjectKind as SubjectKind,
    kind: row.kind,
    templateKey: row.templateKey,
    fromDate: row.fromDate,
    toDate: row.toDate,
    staffId: row.staffId,
    record: row.payload,
    values: row.values,
    memo: row.memo,
    status: row.status as EntryRequestRow["status"],
    requestedBy: row.requestedBy,
    requesterTeacherId: row.requesterTeacherId,
    requestedAt: row.requestedAt.toISOString(),
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    rejectReason: row.rejectReason,
    createdSubjectId: row.createdSubjectId,
    revision: row.revision,
    mine: row.requestedBy === auth.userId,
    canDecide: canDecideEntryRequest(
      { subjectKind: row.subjectKind as SubjectKind, kind: row.kind },
      auth,
    ),
  };
}

function refusal(status: number, error: string): PlatformRelayError {
  return new PlatformRelayError({ status, body: { error } });
}

/** The fields a request never carries (論点3付随): the text
 *  style and the badge are the decider's to add after the entry
 *  stands, and a role grouping is an Editor's entry form's. */
const STRIPPED = {
  textColor: null,
  bold: false,
  badgeId: null,
} as const;

/**
 * The record a request carries, checked against the platform's
 * own input schema and cleaned of what a request may not choose.
 * The certainty is "confirmed": the entry an approval makes is
 * the decider's, settled by the deciding itself. The returned
 * placement (dates, person, kind) is what the table marks.
 */
function normalizeRecord(
  subjectKind: SubjectKind,
  record: Record<string, unknown>,
  schoolId: string,
) {
  if (subjectKind === "event") {
    const parsed = calendarEventInputSchema.parse({
      ...record,
      ...STRIPPED,
      id: typeof record["id"] === "string" && record["id"] !== "" ? record["id"] : randomUUID(),
      schoolId,
      certainty: "confirmed",
    });
    const payload: Record<string, unknown> = { ...parsed };
    delete payload["schoolId"];
    const from = parsed.startsOn as string;
    return {
      payload,
      kind: parsed.kind,
      fromDate: from,
      toDate: parsed.endsOn ?? from,
      staffId: null,
    };
  }
  const parsed = absenceInputSchema.parse({
    ...record,
    ...STRIPPED,
    id: typeof record["id"] === "string" && record["id"] !== "" ? record["id"] : randomUUID(),
    schoolId,
    certainty: "confirmed",
    roleId: null,
    groupId: null,
  });
  const payload: Record<string, unknown> = { ...parsed };
  delete payload["schoolId"];
  return {
    payload,
    kind: parsed.kind,
    fromDate: parsed.fromDate,
    toDate: parsed.toDate,
    staffId: parsed.staffId,
  };
}

/**
 * The staff's requests (Issue #266, ODN's decisions of
 * 2026-12-19). Sending one, and reading one's own, is every
 * member's (view.read): the request is not an entry, and nothing
 * it carries reaches the table until someone who may write the
 * table approves it. Deciding is request.decide (Editor, Admin),
 * narrowed to the Admin for a leave. The approval makes the entry
 * through the same relay the cell editors save by, under the
 * decider's own session: the platform judges that write as it
 * judges every other, so a request can never be a way round the
 * platform's own rules.
 *
 * Who sees a request is the school's setting (論点4) and the
 * leave privacy rule (論点4付随), judged by canViewEntryRequest:
 * a request the reader may not see is never sent to them. An
 * Editor is told only how many leave requests wait.
 */
export function createRequestActions(db: Db, platformClient: PlatformApiClient) {
  const resolver = createTargetResolver(db);
  const events = createEventActions(db, platformClient);

  /** Checks the additional items the way a save would, without
   *  storing them: a request whose items could never be saved is
   *  refused when it is sent, not when it is approved. */
  async function checkValues(schoolId: string, values: readonly EventValueInput[]) {
    for (const value of values) {
      const { item, options } = await loadItemWithOptions(db, schoolId, value.itemDefinitionId);
      await resolver.resolveOptionalTarget(schoolId, item, value.target);
      validateDailyValue(item.valueType as ValueType, options, value.value);
    }
  }

  async function loadForDecision(auth: AuthContext, id: string): Promise<EntryRequestRow> {
    const row = await store.getEntryRequest(db, auth.schoolId, id);
    const visibility = await store.getRequestVisibility(db, auth.schoolId);
    if (
      !row ||
      !canViewEntryRequest(
        { ...row, subjectKind: row.subjectKind as SubjectKind },
        readerOf(auth),
        visibility,
      )
    ) {
      throw refusal(404, "要望が見つかりません");
    }
    if (
      !canDecideEntryRequest({ subjectKind: row.subjectKind as SubjectKind, kind: row.kind }, auth)
    ) {
      throw new AuthAccessError(403, "休暇の要望は管理者だけが処理できます");
    }
    return row;
  }

  function visibleRows(rows: EntryRequestRow[], auth: AuthContext, visibility: RequestVisibility) {
    return rows.filter((row) =>
      canViewEntryRequest(
        { ...row, subjectKind: row.subjectKind as SubjectKind },
        readerOf(auth),
        visibility,
      ),
    );
  }

  /** Marks the requests an entry like which already stands. A
   *  failed read marks nothing: the note is a help, not a gate. */
  async function markDuplicates(views: EntryRequestView[], cookie: string): Promise<void> {
    if (views.length === 0) return;
    const from = views.reduce((m, v) => (v.fromDate < m ? v.fromDate : m), views[0]!.fromDate);
    const to = views.reduce((m, v) => (v.toDate > m ? v.toDate : m), views[0]!.toDate);
    const read = async (path: string): Promise<Record<string, unknown>[]> => {
      try {
        const result = await platformClient.getJson(path, cookie);
        if (result.status < 200 || result.status >= 300) return [];
        const items = (result.body as { items?: unknown } | null)?.items;
        return Array.isArray(items)
          ? items.filter((i): i is Record<string, unknown> => typeof i === "object" && i !== null)
          : [];
      } catch {
        return [];
      }
    };
    const needsEvents = views.some((v) => v.subjectKind === "event");
    const needsAbsences = views.some((v) => v.subjectKind === "absence");
    const [eventItems, absenceItems] = await Promise.all([
      needsEvents
        ? read(`${EVENTS_PATH}?from=${from}&to=${to}&audience=staff`)
        : Promise.resolve([]),
      needsAbsences ? read(`${ABSENCES_PATH}?from=${from}&to=${to}`) : Promise.resolve([]),
    ]);
    const norm = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, "") : "");
    for (const view of views) {
      if (view.subjectKind === "event") {
        const title = norm(view.record["title"]);
        view.duplicate = eventItems.some(
          (e) =>
            norm(e["title"]) === title &&
            typeof e["startsOn"] === "string" &&
            (e["startsOn"] as string) <= view.toDate &&
            ((typeof e["endsOn"] === "string" ? e["endsOn"] : e["startsOn"]) as string) >=
              view.fromDate,
        );
      } else {
        view.duplicate = absenceItems.some(
          (a) =>
            a["staffId"] === view.staffId &&
            a["kind"] === view.kind &&
            typeof a["fromDate"] === "string" &&
            (a["fromDate"] as string) <= view.toDate &&
            typeof a["toDate"] === "string" &&
            (a["toDate"] as string) >= view.fromDate,
        );
      }
    }
  }

  return defineActions({
    submitRequest: scheduleAction("view.read", async ({ auth, request }) => {
      const input = submitRequestInputSchema.parse(request);
      const placed = normalizeRecord(input.subjectKind, input.record, auth.schoolId);
      const values = input.values ?? [];
      await checkValues(auth.schoolId, values);
      const memo = input.memo?.trim() ? input.memo.trim() : null;
      const row = await store.insertEntryRequest(db, auth.schoolId, {
        id: randomUUID(),
        subjectKind: input.subjectKind,
        kind: placed.kind,
        templateKey: input.templateKey ?? null,
        fromDate: placed.fromDate,
        toDate: placed.toDate,
        staffId: placed.staffId,
        payload: placed.payload,
        values,
        memo,
        requestedBy: auth.userId,
        requesterTeacherId: auth.teacherId,
      });
      return viewOf(row, auth);
    }),

    /**
     * The requests this reader may see — of a period (the
     * table's marks) or all of them (the confirmation queue),
     * optionally of one status. An Editor also learns how many
     * pending leave requests wait for the Admin (論点4付随):
     * the number alone, never who or when.
     */
    getRequests: scheduleAction("view.read", async ({ auth, request }) => {
      const input = getRequestsInputSchema.parse(request);
      const visibility = await store.getRequestVisibility(db, auth.schoolId);
      const rows = await store.listEntryRequests(db, auth.schoolId, {
        status: input.status,
        from: input.from,
        to: input.to,
      });
      const shown = visibleRows(rows, auth, visibility);
      const hiddenLeaveCount =
        auth.role === "Editor"
          ? rows.filter(
              (r) =>
                r.status === "pending" &&
                isLeaveRequest({ subjectKind: r.subjectKind as SubjectKind, kind: r.kind }) &&
                !shown.includes(r),
            ).length
          : 0;
      const items = shown.map((row) => viewOf(row, auth));
      if (input.withDuplicates && (auth.role === "Admin" || auth.role === "Editor")) {
        await markDuplicates(
          items.filter((v) => v.status === "pending"),
          input.cookie,
        );
      }
      return { items, hiddenLeaveCount, visibility };
    }),

    /** The reader's own requests, newest first, with where each
     *  stands (論点6): waiting, approved, or rejected and why. */
    getMyRequests: scheduleAction("view.read", async ({ auth, request }) => {
      getMyRequestsInputSchema.parse(request);
      const rows = await store.listEntryRequests(db, auth.schoolId, { requestedBy: auth.userId });
      return { items: rows.map((row) => viewOf(row, auth)) };
    }),

    /** A sender takes back a request still waiting. */
    withdrawRequest: scheduleAction("view.read", async ({ auth, request }) => {
      const input = withdrawRequestInputSchema.parse(request);
      if (!(await store.withdrawEntryRequest(db, auth.schoolId, input.id, auth.userId))) {
        throw refusal(409, "この要望はすでに処理されたか、取り下げられています");
      }
      return { withdrawn: true };
    }),

    /**
     * Approving (論点5 (a)): the request, as sent or as the
     * decider corrected it, becomes the entry. The request is
     * claimed first — a conditional move to "approved" — so a
     * second decider acting at the same moment gets 409 and no
     * second entry is made; if the platform then refuses the
     * entry, the claim is undone and the request waits again.
     * Each approval makes a fresh record id, so an approval
     * undone and made again never collides with the record the
     * undo removed.
     */
    approveRequest: scheduleAction("request.decide", async ({ auth, request }) => {
      const input = approveRequestInputSchema.parse(request);
      const row = await loadForDecision(auth, input.id);
      const subjectKind = row.subjectKind as SubjectKind;
      const placed = normalizeRecord(
        subjectKind,
        { ...(input.record ?? row.payload), id: randomUUID() },
        auth.schoolId,
      );
      // A correction may not turn the request into a different
      // kind of thing past its gate: an Editor's correction of a
      // trip into a leave would hand them a leave they may not
      // decide.
      if (!canDecideEntryRequest({ subjectKind, kind: placed.kind }, auth)) {
        throw new AuthAccessError(403, "休暇の要望は管理者だけが処理できます");
      }
      const values = (input.values ?? (row.values as EventValueInput[])) as EventValueInput[];
      await checkValues(auth.schoolId, values);
      const claimed = await store.transitionEntryRequest(
        db,
        auth.schoolId,
        row.id,
        { status: "pending", revision: input.revision },
        {
          status: "approved",
          payload: placed.payload,
          values,
          kind: placed.kind,
          fromDate: placed.fromDate,
          toDate: placed.toDate,
          staffId: placed.staffId,
          decidedBy: auth.userId,
          decidedAt: new Date(),
          rejectReason: null,
          createdSubjectId: placed.payload["id"] as string,
        },
      );
      if (!claimed) throw refusal(409, "ほかの人が先にこの要望を処理しました");
      try {
        const relayInput = {
          cookie: input.cookie,
          ...(values.length > 0 ? { values } : {}),
        };
        const created =
          subjectKind === "event"
            ? await events.createEvent.run(auth, { ...relayInput, event: placed.payload })
            : await events.createAbsence.run(auth, { ...relayInput, absence: placed.payload });
        return { request: viewOf(claimed, auth), created };
      } catch (cause) {
        await store.transitionEntryRequest(
          db,
          auth.schoolId,
          row.id,
          { status: "approved", revision: claimed.revision },
          {
            status: "pending",
            payload: row.payload,
            values: row.values,
            kind: row.kind,
            fromDate: row.fromDate,
            toDate: row.toDate,
            staffId: row.staffId,
            decidedBy: null,
            decidedAt: null,
            createdSubjectId: null,
          },
        );
        throw cause;
      }
    }),

    /** Rejecting, with a short reason for the sender (論点5 (a)). */
    rejectRequest: scheduleAction("request.decide", async ({ auth, request }) => {
      const input = rejectRequestInputSchema.parse(request);
      const row = await loadForDecision(auth, input.id);
      const reason = input.reason?.trim() ? input.reason.trim() : null;
      const moved = await store.transitionEntryRequest(
        db,
        auth.schoolId,
        row.id,
        { status: "pending", revision: input.revision },
        { status: "rejected", decidedBy: auth.userId, decidedAt: new Date(), rejectReason: reason },
      );
      if (!moved) throw refusal(409, "ほかの人が先にこの要望を処理しました");
      return viewOf(moved, auth);
    }),

    /**
     * The decider's undo (論点5付随, Issue #224's history): the
     * entry the approval made goes away — through the same relay,
     * so the platform judges the delete — and the request waits
     * again; a rejection undone simply waits again. An entry
     * already removed by hand is no obstacle: the request still
     * goes back.
     */
    revertRequestDecision: scheduleAction("request.decide", async ({ auth, request }) => {
      const input = revertRequestInputSchema.parse(request);
      const row = await loadForDecision(auth, input.id);
      if (row.status === "pending" || row.revision !== input.revision) {
        throw refusal(409, "ほかの人が先にこの要望を処理しました");
      }
      if (row.status === "approved" && row.createdSubjectId) {
        const path = `${row.subjectKind === "event" ? EVENTS_PATH : ABSENCES_PATH}/${encodeURIComponent(row.createdSubjectId)}`;
        const current = await platformClient.getJson(path, input.cookie);
        if (current.status >= 200 && current.status < 300) {
          const revision = (current.body as { revision?: unknown } | null)?.revision;
          const deleteInput = {
            cookie: input.cookie,
            id: row.createdSubjectId,
            revision: typeof revision === "number" ? revision : 1,
          };
          if (row.subjectKind === "event") await events.deleteEvent.run(auth, deleteInput);
          else await events.deleteAbsence.run(auth, deleteInput);
        } else if (current.status !== 404) {
          throw new PlatformRelayError(current);
        }
      }
      const moved = await store.transitionEntryRequest(
        db,
        auth.schoolId,
        row.id,
        { status: row.status as "approved" | "rejected", revision: input.revision },
        {
          status: "pending",
          decidedBy: null,
          decidedAt: null,
          rejectReason: null,
          createdSubjectId: null,
        },
      );
      if (!moved) throw refusal(409, "ほかの人が先にこの要望を処理しました");
      return viewOf(moved, auth);
    }),
  });
}
