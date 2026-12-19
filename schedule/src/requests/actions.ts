import { createHash, randomUUID } from "node:crypto";
import { AuthAccessError, defineActions, type AuthContext } from "@school-manage/platform-client";
import {
  absenceInputSchema,
  calendarEventInputSchema,
  canDecideEntryRequest,
  canViewEntryRequest,
  canViewLeaveRequestPrivate,
  isLeaveRequest,
  withoutLeavePrivateFields,
  type EntryRequestStatus,
  type RequestVisibility,
} from "@school-manage/calendar-types";
import type { ValueType } from "../definitions/types.js";
import * as store from "../db/entryRequests.js";
import * as valuesStore from "../db/eventValues.js";
import type { EntryRequestRow } from "../db/schema.js";
import type { tenantDb } from "../db/tenant.js";
import { createTargetResolver, loadItemWithOptions } from "../dailyValues/target.js";
import { validateDailyValue } from "../dailyValues/value.js";
import { createEventActions, EventValuesSaveError } from "../events/actions.js";
import type { EventValueInput, SubjectKind } from "../events/types.js";
import { scheduleAction } from "../permissions.js";
import { PlatformRelayError, type PlatformApiClient } from "../platformClient.js";
import {
  approveRequestInputSchema,
  checkRequestDuplicateInputSchema,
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

/** How long an approval may stay "approving" before a decider may
 *  pick it up again: the entry's create normally takes a moment,
 *  so a request still approving after this is one whose approval
 *  stopped half-way (a lost connection, a restart). */
export const APPROVING_STALE_MS = 2 * 60 * 1000;

/** Why an entry like the request already stands: the same title
 *  on an overlapping day (an event), or the same person away for
 *  the same kind on an overlapping day (a trip, a leave). */
export type EntryRequestDuplicate = "same_title" | "same_person";

/** What the statuses "still waiting" covers: a request whose
 *  approval is under way has not become an entry yet. */
const WAITING: readonly EntryRequestStatus[] = ["pending", "approving"];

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
  /** A leave request whose private contents (classification,
   *  texts, style, additional items) were taken out for this
   *  reader: they follow its status, not what it says. */
  privateHidden: boolean;
  /** An approval under way that stopped half-way: a decider may
   *  look again (approveRequest picks it up). */
  approvingStale: boolean;
  /** Set after a successful check on the confirmation queue: an entry like this
   *  one already stands, and why. */
  duplicate?: EntryRequestDuplicate | null;
}

function readerOf(auth: AuthContext) {
  return { userId: auth.userId, teacherId: auth.teacherId, role: auth.role };
}

function viewOf(
  row: EntryRequestRow,
  auth: AuthContext,
  now: Date = new Date(),
  staleMs: number = APPROVING_STALE_MS,
): EntryRequestView {
  // The request's existence and status are one judgment, its
  // private leave contents another (論点4付随): someone who sent
  // a colleague's leave request follows it without reading what
  // it — or the Admin's correction of it — says.
  const seesPrivate = canViewLeaveRequestPrivate(
    { subjectKind: row.subjectKind as SubjectKind, kind: row.kind, staffId: row.staffId },
    readerOf(auth),
  );
  return {
    id: row.id,
    subjectKind: row.subjectKind as SubjectKind,
    kind: row.kind,
    templateKey: row.templateKey,
    fromDate: row.fromDate,
    toDate: row.toDate,
    staffId: row.staffId,
    record: seesPrivate ? row.payload : withoutLeavePrivateFields(row.payload),
    values: seesPrivate ? row.values : [],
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
    privateHidden: !seesPrivate,
    approvingStale:
      row.status === "approving" && now.getTime() - row.updatedAt.getTime() >= staleMs,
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
export function createRequestActions(
  db: Db,
  platformClient: PlatformApiClient,
  options: { approvingStaleMs?: number } = {},
) {
  const resolver = createTargetResolver(db);
  const events = createEventActions(db, platformClient);
  const staleMs = options.approvingStaleMs ?? APPROVING_STALE_MS;
  const view = (row: EntryRequestRow, auth: AuthContext) => viewOf(row, auth, new Date(), staleMs);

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

  /** What a duplicate check reads of a request or a record. */
  interface DuplicateProbe {
    subjectKind: SubjectKind;
    kind: string;
    staffId: string | null;
    fromDate: string;
    toDate: string;
    title: unknown;
  }

  /** For each probe, whether an entry like it already stands, and
   *  why. A failed read must reach the decider as a failed check. */
  async function findDuplicates(
    probes: readonly DuplicateProbe[],
    cookie: string,
  ): Promise<(EntryRequestDuplicate | null)[]> {
    if (probes.length === 0) return [];
    const from = probes.reduce((m, v) => (v.fromDate < m ? v.fromDate : m), probes[0]!.fromDate);
    const to = probes.reduce((m, v) => (v.toDate > m ? v.toDate : m), probes[0]!.toDate);
    const read = async (path: string): Promise<Record<string, unknown>[]> => {
      const result = await platformClient.getJson(path, cookie);
      if (result.status < 200 || result.status >= 300) throw new PlatformRelayError(result);
      const items = (result.body as { items?: unknown } | null)?.items;
      if (!Array.isArray(items)) throw refusal(502, "予定の一覧を取得できませんでした");
      return items.filter((i): i is Record<string, unknown> => typeof i === "object" && i !== null);
    };
    const needsEvents = probes.some((v) => v.subjectKind === "event");
    const needsAbsences = probes.some((v) => v.subjectKind === "absence");
    const [eventItems, absenceItems] = await Promise.all([
      needsEvents
        ? read(`${EVENTS_PATH}?from=${from}&to=${to}&audience=staff`)
        : Promise.resolve([]),
      needsAbsences ? read(`${ABSENCES_PATH}?from=${from}&to=${to}`) : Promise.resolve([]),
    ]);
    const norm = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, "") : "");
    return probes.map((probe) => {
      if (probe.subjectKind === "event") {
        const title = norm(probe.title);
        const found = eventItems.some(
          (e) =>
            norm(e["title"]) === title &&
            typeof e["startsOn"] === "string" &&
            (e["startsOn"] as string) <= probe.toDate &&
            ((typeof e["endsOn"] === "string" ? e["endsOn"] : e["startsOn"]) as string) >=
              probe.fromDate,
        );
        return found ? "same_title" : null;
      }
      const found = absenceItems.some(
        (a) =>
          a["staffId"] === probe.staffId &&
          a["kind"] === probe.kind &&
          typeof a["fromDate"] === "string" &&
          (a["fromDate"] as string) <= probe.toDate &&
          typeof a["toDate"] === "string" &&
          (a["toDate"] as string) >= probe.fromDate,
      );
      return found ? "same_person" : null;
    });
  }

  /** Marks the requests an entry like which already stands. */
  async function markDuplicates(views: EntryRequestView[], cookie: string): Promise<void> {
    let found: (EntryRequestDuplicate | null)[];
    try {
      found = await findDuplicates(
        views.map((v) => ({ ...v, title: v.record["title"] })),
        cookie,
      );
    } catch {
      // Keep the queue available and leave duplicate unset so each card retries.
      return;
    }
    views.forEach((v, i) => {
      v.duplicate = found[i] ?? null;
    });
  }

  /** The platform record of a made entry: the record, null when
   *  the platform has no such entry, or a thrown error when it
   *  could not tell. */
  async function readSubject(
    subjectKind: SubjectKind,
    id: string,
    cookie: string,
  ): Promise<Record<string, unknown> | null> {
    const path = `${subjectKind === "event" ? EVENTS_PATH : ABSENCES_PATH}/${encodeURIComponent(id)}`;
    const result = await platformClient.getJson(path, cookie);
    if (result.status === 404) return null;
    if (result.status < 200 || result.status >= 300) throw new PlatformRelayError(result);
    return (result.body ?? {}) as Record<string, unknown>;
  }

  /** A digest of an entry's item values — what they say, not the
   *  rows that hold them, so a save that rewrites the same values
   *  reads as no change. */
  async function valuesDigest(
    schoolId: string,
    subjectKind: SubjectKind,
    subjectId: string,
  ): Promise<string> {
    const rows = await valuesStore.getEventValues(db, schoolId, subjectKind, subjectId);
    const contents = rows.map((r) => [
      r.itemDefinitionId,
      r.targetKey,
      r.targetId,
      r.targetRef,
      r.valueText,
      r.valueTime,
      r.valueTimeEnd,
      r.valueNumber,
      r.valueBoolean,
      r.valueOptionId,
      r.valuePersonId,
      r.valueJson,
    ]);
    return createHash("sha256").update(JSON.stringify(contents)).digest("hex");
  }

  function revisionOf(record: unknown): number {
    const revision = (record as { revision?: unknown } | null)?.revision;
    return typeof revision === "number" ? revision : 1;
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
      return view(row, auth);
    }),

    /**
     * Whether an entry like this record already stands — asked by
     * the approval screens with the record as it is about to be
     * approved, corrections included, wherever the approval is
     * made from (the queue, a cell's requests).
     */
    checkRequestDuplicate: scheduleAction("request.decide", async ({ request }) => {
      const input = checkRequestDuplicateInputSchema.parse(request);
      const record = input.record;
      const event = input.subjectKind === "event";
      const fromDate = event ? record["startsOn"] : record["fromDate"];
      const toDate = (event ? record["endsOn"] : record["toDate"]) ?? fromDate;
      if (typeof fromDate !== "string" || typeof toDate !== "string") return { duplicate: null };
      const [duplicate] = await findDuplicates(
        [
          {
            subjectKind: input.subjectKind,
            kind: typeof record["kind"] === "string" ? record["kind"] : "",
            staffId: typeof record["staffId"] === "string" ? record["staffId"] : null,
            fromDate,
            toDate,
            title: record["title"],
          },
        ],
        input.cookie,
      );
      return { duplicate: duplicate ?? null };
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
        status: input.status === "pending" ? WAITING : input.status,
        from: input.from,
        to: input.to,
      });
      const shown = visibleRows(rows, auth, visibility);
      // The count is the whole school's, whatever period was
      // asked: a count that followed the period would tell an
      // Editor, a day at a time, when a hidden leave falls.
      const hiddenLeaveCount =
        auth.role === "Editor"
          ? (await store.listEntryRequests(db, auth.schoolId, { status: WAITING })).filter(
              (r) =>
                isLeaveRequest({ subjectKind: r.subjectKind as SubjectKind, kind: r.kind }) &&
                !canViewEntryRequest(
                  { ...r, subjectKind: r.subjectKind as SubjectKind },
                  readerOf(auth),
                  visibility,
                ),
            ).length
          : 0;
      const items = shown.map((row) => view(row, auth));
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
      return { items: rows.map((row) => view(row, auth)) };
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
     * decider corrected it, becomes the entry.
     *
     * The approval is accepted first — a conditional move from
     * "pending" to "approving" that also fixes the entry's id — so
     * a second decider acting at the same moment gets 409, and
     * while the entry is being made nothing else (an undo, a second
     * approval) may act on the request. Then the entry is made and
     * the request becomes "approved".
     *
     * The id is kept through a failed attempt, so a retry makes —
     * or finds — the very same entry, never a second one:
     * - the entry stood but its additional items failed to save:
     *   the request is approved (the entry exists) and the answer
     *   says the items need saving again (valuesSaved: false);
     * - the platform refused and has no such entry: the request
     *   waits again;
     * - whether the entry stands could not be told: the request
     *   stays "approving", and once the stale time has passed a
     *   decider's approval picks it up, looks for the entry by its
     *   id and finishes — or makes it — from there.
     */
    approveRequest: scheduleAction("request.decide", async ({ auth, request }) => {
      const input = approveRequestInputSchema.parse(request);
      const row = await loadForDecision(auth, input.id);
      const subjectKind = row.subjectKind as SubjectKind;
      if (row.revision !== input.revision) {
        throw refusal(409, "ほかの人が先にこの要望を処理しました");
      }
      let claimed: EntryRequestRow | null;
      let values: EventValueInput[];
      if (row.status === "pending") {
        const placed = normalizeRecord(
          subjectKind,
          { ...(input.record ?? row.payload), id: row.reservedSubjectId ?? randomUUID() },
          auth.schoolId,
        );
        // A correction may not turn the request into a different
        // kind of thing past its gate: an Editor's correction of a
        // trip into a leave would hand them a leave they may not
        // decide.
        if (!canDecideEntryRequest({ subjectKind, kind: placed.kind }, auth)) {
          throw new AuthAccessError(403, "休暇の要望は管理者だけが処理できます");
        }
        values = (input.values ?? (row.values as EventValueInput[])) as EventValueInput[];
        await checkValues(auth.schoolId, values);
        claimed = await store.transitionEntryRequest(
          db,
          auth.schoolId,
          row.id,
          { status: "pending", revision: input.revision },
          {
            status: "approving",
            payload: placed.payload,
            values,
            kind: placed.kind,
            fromDate: placed.fromDate,
            toDate: placed.toDate,
            staffId: placed.staffId,
            decidedBy: auth.userId,
            decidedAt: new Date(),
            rejectReason: null,
            createdSubjectId: null,
            createdSubjectRevision: null,
            createdValuesDigest: null,
            reservedSubjectId: placed.payload["id"] as string,
          },
        );
      } else if (row.status === "approving") {
        if (Date.now() - row.updatedAt.getTime() < staleMs) {
          throw refusal(
            409,
            "この要望は承認の処理中です。少し待ってから、もう一度確かめてください",
          );
        }
        // A stopped approval, picked up as it was: the stored
        // record and id, whatever this call carries.
        values = row.values as EventValueInput[];
        claimed = await store.transitionEntryRequest(
          db,
          auth.schoolId,
          row.id,
          { status: "approving", revision: input.revision },
          { decidedBy: auth.userId, decidedAt: new Date() },
        );
      } else {
        throw refusal(409, "ほかの人が先にこの要望を処理しました");
      }
      if (!claimed) throw refusal(409, "ほかの人が先にこの要望を処理しました");
      const accepted = claimed;
      const subjectId = accepted.reservedSubjectId as string;

      const finish = async (record: unknown, valuesSaved: boolean) => {
        const done = await store.transitionEntryRequest(
          db,
          auth.schoolId,
          accepted.id,
          { status: "approving", revision: accepted.revision },
          {
            status: "approved",
            createdSubjectId: subjectId,
            createdSubjectRevision: revisionOf(record),
            createdValuesDigest: await valuesDigest(auth.schoolId, subjectKind, subjectId),
          },
        );
        if (!done) throw refusal(409, "ほかの人が先にこの要望を処理しました");
        return { request: view(done, auth), created: { record }, valuesSaved };
      };
      /** Saves the items of an entry found already standing. */
      const saveValuesOf = async (): Promise<boolean> => {
        if (values.length === 0) return true;
        try {
          await events.setEventValues.run(auth, {
            cookie: input.cookie,
            subjectKind,
            subjectId,
            values,
          });
          return true;
        } catch {
          return false;
        }
      };

      // An id chosen by an earlier attempt: the entry may stand.
      if (row.reservedSubjectId) {
        const standing = await readSubject(subjectKind, subjectId, input.cookie);
        if (standing) return finish(standing, await saveValuesOf());
      }

      const relayInput = {
        cookie: input.cookie,
        ...(values.length > 0 ? { values } : {}),
      };
      const payload = { ...accepted.payload, id: subjectId };
      try {
        const created =
          subjectKind === "event"
            ? await events.createEvent.run(auth, { ...relayInput, event: payload })
            : await events.createAbsence.run(auth, { ...relayInput, absence: payload });
        return await finish(created.record, true);
      } catch (cause) {
        // The entry stands; only its additional items failed. The
        // request is approved — approving again would make a
        // second entry — and the answer says the items need
        // saving again.
        if (cause instanceof EventValuesSaveError) return finish(cause.record, false);
        let standing: Record<string, unknown> | null | undefined;
        try {
          standing = await readSubject(subjectKind, subjectId, input.cookie);
        } catch {
          standing = undefined;
        }
        if (standing) return finish(standing, await saveValuesOf());
        if (standing === null) {
          // Not made: the request waits again, keeping its id for a
          // retry.
          await store.transitionEntryRequest(
            db,
            auth.schoolId,
            row.id,
            { status: "approving", revision: accepted.revision },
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
              createdSubjectRevision: null,
              createdValuesDigest: null,
              reservedSubjectId: subjectId,
            },
          );
        }
        // Whether the entry stands could not be told: the request
        // stays approving until a later look settles it.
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
      return view(moved, auth);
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
      if (row.status === "approving") {
        throw refusal(
          409,
          "この要望は承認の処理中です。取り消しは、承認が済んでからにしてください",
        );
      }
      if (row.status === "pending" || row.revision !== input.revision) {
        throw refusal(409, "ほかの人が先にこの要望を処理しました");
      }
      if (row.status === "approved" && row.createdSubjectId) {
        const current = await readSubject(
          row.subjectKind as SubjectKind,
          row.createdSubjectId,
          input.cookie,
        );
        if (current) {
          // Someone changed the entry after the approval: deleting
          // it would take their change with it, so the undo is
          // refused and the entry left for a person to look at.
          if (
            row.createdSubjectRevision != null &&
            revisionOf(current) !== row.createdSubjectRevision
          ) {
            throw refusal(
              409,
              "承認のあとで、この予定は直されています。取り消すと直した内容も消えるため、取り消せません。予定を開いて確かめてください",
            );
          }
          // A change to the entry's items alone leaves its own
          // revision where it was (setEventValues), so the items
          // are compared too: the delete would take them with it.
          if (
            row.createdValuesDigest != null &&
            (await valuesDigest(
              auth.schoolId,
              row.subjectKind as SubjectKind,
              row.createdSubjectId,
            )) !== row.createdValuesDigest
          ) {
            throw refusal(
              409,
              "承認のあとで、この予定の項目が直されています。取り消すと直した内容も消えるため、取り消せません。予定を開いて確かめてください",
            );
          }
          const deleteInput = {
            cookie: input.cookie,
            id: row.createdSubjectId,
            revision: revisionOf(current),
          };
          if (row.subjectKind === "event") await events.deleteEvent.run(auth, deleteInput);
          else await events.deleteAbsence.run(auth, deleteInput);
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
          createdSubjectRevision: null,
          createdValuesDigest: null,
          // An approval made again starts a fresh entry: the undone
          // one's id may linger on the platform as removed.
          reservedSubjectId: null,
        },
      );
      if (!moved) throw refusal(409, "ほかの人が先にこの要望を処理しました");
      return view(moved, auth);
    }),
  });
}
