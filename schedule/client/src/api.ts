import type { NameMarkStyle, SpanStyle } from "@school-manage/calendar-types";
import type {
  AbsenceSubdivisionData,
  ApplyRotationResultData,
  AttachmentData,
  BootstrapData,
  DayGanttData,
  DeadlineTaskData,
  DefinitionSetData,
  DutyAssignmentData,
  DeleteDutyChangeResultData,
  DutyChangeData,
  DutyConflictData,
  DutyDefinitionData,
  EntryRequestData,
  EntryRequestDuplicateData,
  EventValueData,
  ItemDefinitionData,
  KindTemplateData,
  BadgeDefinitionData,
  LocationData,
  MasterKindData,
  MastersData,
  PendingRecord,
  PrintSettingsData,
  PublicationData,
  PublicationDiffData,
  PublicationDocumentData,
  PublicBootstrapData,
  PublicRangeData,
  PublicTokenCreatedData,
  PublicViewTokenData,
  RangeData,
  RequestListData,
  RequestVisibilityData,
  RoleReassignmentCandidateData,
  RebuildDutyResultData,
  RotationPlanCellData,
  StandardSetupSummaryData,
  SummaryData,
  TargetGroupData,
  TargetRefData,
  TaskData,
  TaskProgressData,
  TaskRosterData,
  ViewColumnData,
  ViewDefinitionData,
  ViewMonthNoteData,
} from "./types";

/**
 * The screens' API口 (Issue #34): the only place the client talks to
 * the schedule server. Calls go to the action endpoints served under
 * the same `/{slug}/schedule/` path the page itself was delivered
 * from, so the session cookie rides along untouched and the platform
 * keeps making the permission judgments (DESIGN-INTEGRATION 10).
 *
 * 401 and 403 are kept apart, as DESIGN-AUTH-TENANCY 4.8 requires:
 * a 401 throws UnauthorizedError (the app sends the person to the
 * platform's login), a 403 throws ForbiddenError carrying the
 * server's own wording — for a caller the platform does not
 * entitle, that wording names the cause (Issue #131). Any other
 * failure is a plain ApiError.
 */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "認証が必要です") {
    super(401, message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = "権限がありません") {
    super(403, message);
    this.name = "ForbiddenError";
  }
}

/** The answer of a relayed create / update: the platform record as
 *  the platform returned it, plus the additional items saved with
 *  it (empty for creates without values, null for updates). */
export interface RelaySaveResult {
  record: Record<string, unknown>;
  values: unknown[] | null;
}

export interface DutyChangeProposal {
  kind: "swap" | "substitute" | "reassign";
  assignmentAId: string;
  assignmentBId?: string | null;
  toPersonId?: string | null;
  reason?: string;
}

export interface ScheduleApi {
  getBootstrap(): Promise<BootstrapData>;
  /** Ends the platform session (Issue #131): the session cookie
   *  is the platform's, so the logout is the platform's own
   *  endpoint — the same one the login screens call — and the
   *  caller navigates to /platform/login afterwards either way. */
  logout(): Promise<void>;
  getRange(input: { from: string; to: string; viewId: string }): Promise<RangeData>;
  /** One day's events and who is away (Issue #395), for the staff.
   *  Optional in the interface, as the tasks are. */
  getDayGantt?(input: { date: string }): Promise<DayGanttData>;
  // Issue #47: the derived summary (school days and the
  // aggregatable items' day counts) of one view over one
  // period — view.read's on the server, like getRange.
  getSummary(input: { from: string; to: string; viewId: string }): Promise<SummaryData>;
  // Issue #35: the cell editors' writes. Events and absences are
  // relayed to the platform, which judges them; daily values are
  // schedule's own writes.
  createEvent(input: { event: Record<string, unknown> }): Promise<RelaySaveResult>;
  updateEvent(input: {
    id: string;
    revision: number;
    event: Record<string, unknown>;
  }): Promise<RelaySaveResult>;
  deleteEvent(input: { id: string; revision: number }): Promise<{ deleted: true }>;
  createAbsence(input: { absence: Record<string, unknown> }): Promise<RelaySaveResult>;
  updateAbsence(input: {
    id: string;
    revision: number;
    absence: Record<string, unknown>;
  }): Promise<RelaySaveResult>;
  deleteAbsence(input: { id: string; revision: number }): Promise<{ deleted: true }>;
  setDailyValue(input: {
    date: string;
    itemDefinitionId: string;
    target?: TargetRefData | null;
    value: unknown;
    /** The value's text style (Issue #250): a field the call
     *  leaves out keeps the value it stands in. */
    textColor?: string | null;
    bold?: boolean;
    /** The value's badge (Issue #251): the id of one of the
     *  school's badge definitions, or null for none — a field
     *  the call leaves out keeps the badge it stands in. */
    badgeId?: string | null;
  }): Promise<unknown>;
  deleteDailyValue(input: {
    date: string;
    itemDefinitionId: string;
    target?: TargetRefData | null;
  }): Promise<{ deleted: true }>;
  // Issue #36: the quick-entry popover's item step. A record's
  // additional items (Issue #29) are read as one set and rewritten
  // as one set — the write replaces the whole set, so the popover
  // reads first and sends the set back with its one item changed.
  getEventValues(input: {
    subjectKind: "event" | "absence";
    subjectId: string;
  }): Promise<EventValueData[]>;
  setEventValues(input: {
    subjectKind: "event" | "absence";
    subjectId: string;
    values: { itemDefinitionId: string; target?: TargetRefData | null; value: unknown }[];
  }): Promise<unknown>;
  // Issue #253: file attachments on events and absences. These
  // are the platform's own endpoints, called directly like the
  // logout above — the files live in the platform's database and
  // the platform judges who may attach, open and remove them.
  // Optional in the interface: screens that cannot offer them
  // (a test fake, an older adapter) simply hide the section.
  listAttachments?(input: {
    subjectKind: "event" | "absence";
    subjectId: string;
  }): Promise<AttachmentData[]>;
  uploadAttachment?(input: {
    subjectKind: "event" | "absence";
    subjectId: string;
    file: File;
  }): Promise<AttachmentData>;
  /** Hangs a link on the entry (Issue #360): one more attachment,
   *  listed, removed, restored and moved with the files. An
   *  adapter without it offers no link input. */
  addAttachmentLink?(input: {
    subjectKind: "event" | "absence";
    subjectId: string;
    url: string;
    name: string;
  }): Promise<AttachmentData>;
  /** `kind` only words the undo history; the id names the row. */
  removeAttachment?(input: { id: string; kind?: "file" | "link" }): Promise<{ deleted: true }>;
  /** Brings back an attachment removed by a delete (its own, or
   *  its entry's): the other half of the undo (Issue #253 論点2). */
  restoreAttachment?(input: { id: string }): Promise<AttachmentData>;
  /** Hands the named live attachments from one entry to
   *  another: a provisional or undecided entry converted into
   *  an absence takes its files with it (Issue #253 必須4,
   *  ODN's decision (a) of 2026-12-17). The conversion's undo
   *  calls it back the other way with the same ids. */
  moveAttachments?(input: {
    fromKind: "event" | "absence";
    fromId: string;
    toKind: "event" | "absence";
    toId: string;
    ids: string[];
  }): Promise<AttachmentData[]>;
  /** The URL the file's bytes are served from. PDF and images
   *  open inline in a new tab; the office kinds download. With
   *  `download`, every kind does (Issue #362). */
  attachmentContentUrl?(id: string, options?: { download?: boolean }): string;
  // The duty panel's actions (Issue #38), served by the same
  // endpoints: the rotation preview / apply of Issue #30 and the
  // change / conflict operations of Issue #31.
  previewRotation(input: {
    dutyDefinitionId: string;
    from: string;
    to: string;
    slots?: string[];
  }): Promise<RotationPlanCellData[]>;
  applyRotation(input: {
    dutyDefinitionId: string;
    from: string;
    to: string;
    slots?: string[];
  }): Promise<ApplyRotationResultData>;
  /** The day-type rebuild (Issue #215): re-lays the automatic
   *  assignments the day types can move, from tomorrow onward,
   *  and reports what moved. */
  rebuildDutyAssignments(input: { dutyDefinitionId?: string }): Promise<RebuildDutyResultData>;
  proposeDutyChange(input: DutyChangeProposal): Promise<DutyChangeData>;
  applyDutyChange(input: { id: string }): Promise<DutyChangeData>;
  declineDutyChange(input: { id: string }): Promise<DutyChangeData>;
  /** Deletes a change record and settles the assignments again
   *  (Issue #407; the Admin's alone). Optional in the interface:
   *  without it the panel offers no deletion. */
  deleteDutyChange?(input: { id: string }): Promise<DeleteDutyChangeResultData>;
  getDutyChanges(input?: { dutyDefinitionId?: string }): Promise<DutyChangeData[]>;
  getDutyConflicts(input: {
    from: string;
    to: string;
    dutyDefinitionId?: string;
  }): Promise<DutyConflictData[]>;
  waiveConflict(input: {
    assignmentId: string;
    absenceId: string;
    reason?: string;
  }): Promise<unknown>;
  getDutyChangeCandidates(input: { assignmentId: string }): Promise<string[]>;
  /** The assignments of a period, whatever the table shows
   *  (Issue #358): a swap's other day is often outside the week
   *  or the month on screen. Optional in the interface, as the
   *  attachments are: without it the popup offers no swap. */
  getDutyAssignments?(input: {
    from: string;
    to: string;
    dutyDefinitionId?: string;
  }): Promise<DutyAssignmentData[]>;
  // Issue #39: the settings screens. Definitions, views and duty
  // definitions are this database's own rows (the server checks
  // definition.write — Admin only); locations are master.write;
  // settings and preset application are school.admin.
  getDefinitions(): Promise<DefinitionSetData>;
  upsertItemDefinition(input: Record<string, unknown>): Promise<ItemDefinitionData>;
  deleteItemDefinition(input: { id: string }): Promise<{ deleted: true }>;
  upsertTargetGroup(input: Record<string, unknown>): Promise<TargetGroupData>;
  deleteTargetGroup(input: { id: string }): Promise<{ deleted: true }>;
  upsertTarget(input: Record<string, unknown>): Promise<unknown>;
  deleteTarget(input: { id: string }): Promise<{ deleted: true }>;
  upsertLocation(input: Record<string, unknown>): Promise<LocationData>;
  deleteLocation(input: { id: string }): Promise<{ deleted: true }>;
  // Issue #251: the school's badge words — their registration
  // is an Admin's work (school.admin), and deleting one in use
  // first asks how many entries wear it.
  upsertBadgeDefinition(input: Record<string, unknown>): Promise<BadgeDefinitionData>;
  getBadgeUsage(input: {
    id: string;
  }): Promise<{ events: number; absences: number; dailyValues: number }>;
  deleteBadgeDefinition(input: { id: string }): Promise<{ deleted: true }>;
  saveSettings(input: {
    inputOpener: "popover" | "modal";
    dutyConflictAbsenceKinds?: string[] | null;
    /** The span drawing (Issue #267); left out, the stored one
     *  stands. */
    spanStyle?: SpanStyle;
    requestVisibility?: RequestVisibilityData;
    /** The name frame (Issue #317); left out, the stored one
     *  stands. */
    nameMarkStyle?: NameMarkStyle;
  }): Promise<unknown>;
  applyPreset(input: {
    preset: "elementary_no_bus" | "elementary_bus" | "junior_high" | "compulsory";
  }): Promise<unknown>;
  // Issue #159: applying the school type's standard setup —
  // the platform masters it lacks, the preset, the 日番 duty,
  // the default kind templates, the leave subdivisions and the
  // standard views, each filled in only where missing. The
  // server checks school.admin.
  applyStandardSetup(): Promise<StandardSetupSummaryData>;
  upsertViewDefinition(input: Record<string, unknown>): Promise<ViewDefinitionData>;
  // Issue #223: one column's width, from the rows table's
  // heading drag and read back with the view; the server
  // judges it view.layout (Admin and Editor), as it does the
  // definition's other layout.
  updateViewColumnWidth(input: {
    viewId: string;
    columnId: string;
    widthHint: number | null;
  }): Promise<ViewColumnData>;
  // Issue #315: the dated column's width, kept in the view's
  // layout params (dateColumnWidth) — from the rows table's
  // heading drag; null clears it back to the layout's default.
  // view.layout on the server, as a column's width.
  updateViewDateColumnWidth(input: {
    viewId: string;
    dateColumnWidth: number | null;
  }): Promise<ViewDefinitionData>;
  deleteViewDefinition(input: { id: string }): Promise<{ deleted: true }>;
  setViewArchived(input: { id: string; archived: boolean }): Promise<ViewDefinitionData>;
  // Issue #46: a view's monthly accompanying notes （生活目標・
  // 健康目標） — the write is daily.write's on the server
  // (Admin and Editor); reading them rides on getRange.
  setViewMonthNote(input: {
    viewId: string;
    month: string;
    lifeGoal: string | null;
    healthGoal: string | null;
  }): Promise<ViewMonthNoteData>;
  // Issue #178: replace one day's entry order (the sequence
  // of its cell entries). The write is daily.write's on the
  // server (Admin and Editor). A plain save merges into the
  // stored sequence; `replace` (Issue #224, sent only by the
  // undo) stores exactly the sent sequence instead, so a day
  // can be stood exactly as it stood before — an empty
  // sequence clears the day's order. A replacement names
  // a `scope` (Issue #224 re-review): the entries the undo's
  // own view of the day covered, whose slots alone the
  // replacement rewrites, so the positions of entries the
  // view never held (a staff-only entry in a family table)
  // survive the undo — and the server refuses a replacement
  // that names no scope, or one whose entries stray outside
  // it.
  setDayEntryOrder(input: {
    date: string;
    entries: { kind: "event" | "absence"; id: string }[];
    replace?: boolean;
    scope?: { kind: "event" | "absence"; id: string }[];
  }): Promise<{ saved: true }>;
  // Issue #224: the undo history's operation boundaries. The
  // undo wrapper (undo.ts) provides these on the API口 the
  // screen is given; the relay and the dev adapter do not,
  // and callers treat them as optional. A screen operation
  // that takes several saves (a popover's session, a modal's)
  // opens a boundary at its start and closes it at its end,
  // so its saves gather into one history entry.
  beginOperation?: () => void;
  endOperation?: () => void;
  upsertDutyDefinition(input: Record<string, unknown>): Promise<DutyDefinitionData>;
  deleteDutyDefinition(input: { id: string }): Promise<{ deleted: true }>;
  upsertKindTemplate(input: Record<string, unknown>): Promise<KindTemplateData>;
  deleteKindTemplate(input: { id: string }): Promise<{ deleted: true }>;
  applyDefaultKindTemplates(): Promise<unknown>;
  // The shared masters, relayed to the platform (the platform
  // judges every write). Records are opaque: the platform owns
  // their shape.
  getMasters(): Promise<MastersData>;
  createMaster(input: {
    kind: MasterKindData;
    record: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
  updateMaster(input: {
    kind: MasterKindData;
    id: string;
    record: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
  deleteMaster(input: {
    kind: MasterKindData;
    id: string;
    revision: number;
  }): Promise<{ deleted: true }>;
  // The confirmation queue (DESIGN-AUTH-TENANCY 4.6): tentative
  // absences and events, each settled by confirming or deleting.
  getPendingAbsences(): Promise<{ items: PendingRecord[] }>;
  confirmAbsence(input: { id: string; revision: number }): Promise<PendingRecord>;
  getPendingEvents(input: { from: string; to: string }): Promise<{ items: PendingRecord[] }>;
  confirmEvent(input: { id: string; revision: number }): Promise<PendingRecord>;
  // Issue #40: issuing a table as a versioned document. Issue
  // #49 names the issued span (from/to — a week table's week,
  // a year table's school year); omitted, the span is the
  // target month. Issuing is the publish permission's (the
  // server checks); the list and the document are view.read.
  createPublication(input: {
    viewId: string;
    targetMonth: string;
    from?: string;
    to?: string;
    versionLabel: string;
    note?: string | null;
    printSettings?: Partial<PrintSettingsData>;
  }): Promise<PublicationData>;
  getPublications(input?: { viewId?: string; targetMonth?: string }): Promise<PublicationData[]>;
  getPublication(input: { id: string }): Promise<PublicationDocumentData>;
  // Issue #48: the record keeping around an issued version —
  // correcting its label and note, cancelling it, and reading
  // how it differs from the version before it. Edits and
  // cancellation are the publish permission's (the server
  // checks); the diff is view.read.
  updatePublication(input: {
    id: string;
    versionLabel?: string;
    note?: string | null;
  }): Promise<PublicationData>;
  cancelPublication(input: { id: string }): Promise<PublicationData>;
  getPublicationDiff(input: { id: string }): Promise<PublicationDiffData>;
  // Issue #41: public-view tokens (school.admin's; the server is
  // the judge). The create answer carries the token's value,
  // shown once.
  createPublicViewToken(input: { viewId: string }): Promise<PublicTokenCreatedData>;
  getPublicViewTokens(input?: { viewId?: string }): Promise<PublicViewTokenData[]>;
  revokePublicViewToken(input: { id: string }): Promise<PublicViewTokenData>;
  // Issue #84: the absence subdivisions, relayed to the platform
  // (school.admin's; the server is the judge). Records carry the
  // revision an update or delete sends back.
  getSubdivisions(): Promise<{ items: AbsenceSubdivisionData[] }>;
  createSubdivision(input: {
    record: {
      id: string;
      code: string;
      key: string;
      label: string;
      sort?: number;
      visibleToStaff?: boolean;
    };
  }): Promise<AbsenceSubdivisionData>;
  updateSubdivision(input: {
    id: string;
    record: {
      id: string;
      code: string;
      key: string;
      label: string;
      revision: number;
      sort?: number;
      visibleToStaff?: boolean;
    };
  }): Promise<AbsenceSubdivisionData>;
  deleteSubdivision(input: { id: string; revision: number }): Promise<{ deleted: true }>;
  applyDefaultSubdivisions(): Promise<{ items: AbsenceSubdivisionData[] }>;
  // Issue #204: the role re-assignment confirmation (school.admin's;
  // the server is the judge). The candidates are computed on the
  // server from the platform's records; applying re-points each
  // chosen absence and reports which rows moved and which failed.
  getRoleReassignments(): Promise<{
    horizon: string;
    candidates: RoleReassignmentCandidateData[];
  }>;
  applyRoleReassignments(input: {
    changes: { absenceId: string; revision: number; toStaffId: string }[];
  }): Promise<{ applied: string[]; failed: { absenceId: string; message: string }[] }>;
  // Issue #266: the staff's requests. Sending one and reading
  // one's own are every member's; deciding is an Editor's or an
  // Admin's (a leave the Admin's alone) — the server judges each
  // call. Optional like the attachment calls: an adapter without
  // them (a test fake) simply offers no requests.
  submitRequest?(input: {
    subjectKind: "event" | "absence";
    templateKey: string | null;
    record: Record<string, unknown>;
    values: EntryRequestData["values"];
    memo: string | null;
  }): Promise<EntryRequestData>;
  getRequests?(input: {
    from?: string;
    to?: string;
    status?: "pending" | "approved" | "rejected";
    withDuplicates?: boolean;
  }): Promise<RequestListData>;
  getMyRequests?(): Promise<{ items: EntryRequestData[] }>;
  withdrawRequest?(input: { id: string }): Promise<{ withdrawn: true }>;
  approveRequest?(input: {
    id: string;
    revision: number;
    record?: Record<string, unknown>;
    values?: EntryRequestData["values"];
  }): Promise<{
    request: EntryRequestData;
    created: unknown;
    /** False when the entry stands but its additional items
     *  could not be saved: they need entering again. */
    valuesSaved?: boolean;
  }>;
  /** Whether an entry like this record already stands — the
   *  record as it is about to be approved (Issue #266). */
  checkRequestDuplicate?(input: {
    subjectKind: "event" | "absence";
    record: Record<string, unknown>;
  }): Promise<{ duplicate: EntryRequestDuplicateData | null }>;
  rejectRequest?(input: {
    id: string;
    revision: number;
    reason: string | null;
  }): Promise<EntryRequestData>;
  revertRequestDecision?(input: { id: string; revision: number }): Promise<EntryRequestData>;
  // Issue #380: the members' tasks, open to every role. Optional
  // like the requests: an adapter without them offers no tasks.
  getTasks?(): Promise<{ items: TaskData[] }>;
  /** The tasks due in a period for a view's 〆切 column; empty for
   *  any view but a staff one. */
  getDeadlineTasks?(input: {
    viewId: string;
    from: string;
    to: string;
    sharedOnly?: boolean;
  }): Promise<{ items: DeadlineTaskData[] }>;
  createTask?(input: TaskFieldsInput & { scope: TaskData["scope"] }): Promise<TaskData>;
  updateTask?(input: TaskFieldsInput & { id: string; revision: number }): Promise<TaskData>;
  deleteTask?(input: { id: string; revision: number }): Promise<{ deleted: true }>;
  setTaskDone?(input: { id: string; done: boolean }): Promise<TaskData>;
  getTaskProgress?(input: { id: string }): Promise<TaskProgressData>;
  /** Whom a shared task can be narrowed to (Issue #394). */
  getTaskRoster?(): Promise<TaskRosterData>;
}

export type TaskFieldsInput = Pick<TaskData, "title" | "dueDate" | "dueTime" | "memo"> & {
  /** Empty for everyone; left out of a change, they stay. */
  assigneeIds?: string[];
};

export interface ScheduleApiOptions {
  /** Base of the action endpoints, relative to the page by default:
   *  the page is served from `/{slug}/schedule/`, the endpoints live
   *  under `/{slug}/schedule/api/`. */
  baseUrl?: string;
  /** Tests inject a fake; the default is the global fetch. */
  fetchImpl?: typeof fetch;
  /** Where a 401 sends the person (the platform's login page). */
  loginUrl?: string;
  /** Base of the platform's auth endpoints, for the logout call:
   *  the platform lives on the same domain (8-3-1), so the default
   *  is its absolute path. */
  authBaseUrl?: string;
  /** Base of the platform's API, for the attachment calls
   *  (Issue #253): same domain, absolute path, like authBaseUrl. */
  platformBaseUrl?: string;
}

export function createScheduleApi(options: ScheduleApiOptions = {}): ScheduleApi {
  const baseUrl = (options.baseUrl ?? "./api").replace(/\/+$/, "");
  const authBaseUrl = (options.authBaseUrl ?? "/platform/api/v1/auth").replace(/\/+$/, "");
  const platformBaseUrl = (options.platformBaseUrl ?? "/platform/api/v1").replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;

  async function call<T>(action: string, request: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(request ?? {}),
      });
    } catch {
      throw new ApiError(0, "サーバーに接続できませんでした");
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.status === 401) {
      const message =
        body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
          ? ((body as { error: string }).error as string)
          : undefined;
      throw new UnauthorizedError(message);
    }
    if (res.status === 403) {
      const message =
        body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
          ? ((body as { error: string }).error as string)
          : undefined;
      throw new ForbiddenError(message);
    }
    if (res.status < 200 || res.status >= 300) {
      const message =
        body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
          ? ((body as { error: string }).error as string)
          : `サーバーが ${res.status} を返しました`;
      throw new ApiError(res.status, message);
    }
    return body as T;
  }

  /** One call to the platform's own API (the attachment calls,
   *  Issue #253): same session cookie, same 401 / 403 split as
   *  `call`, but the platform's absolute path and — for uploads —
   *  a raw body rather than JSON. */
  async function platformFetch(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(`${platformBaseUrl}${path}`, {
        credentials: "same-origin",
        ...init,
      });
    } catch {
      throw new ApiError(0, "サーバーに接続できませんでした");
    }
  }

  async function platformJson(res: Response): Promise<unknown> {
    const body: unknown = await res.json().catch(() => null);
    const message =
      body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
        ? ((body as { error: string }).error as string)
        : undefined;
    if (res.status === 401) throw new UnauthorizedError(message);
    if (res.status === 403) throw new ForbiddenError(message);
    if (res.status < 200 || res.status >= 300) {
      // A 413 here comes from the proxy in front of the
      // platform, which answers in HTML and carries no message
      // of ours: name the limit the file broke, in the decided
      // words (Issue #253 review, 必須3).
      const fallback =
        res.status === 413 ? "ファイルは1つ10MBまでです" : `サーバーが ${res.status} を返しました`;
      throw new ApiError(res.status, message ?? fallback);
    }
    return body;
  }

  return {
    getBootstrap: () => call<BootstrapData>("getBootstrap", {}),
    logout: async () => {
      // The platform's logout clears the shared session cookie
      // (Issue #131). It is not one of this server's actions: the
      // session belongs to the platform, and the login screens end
      // it at this same endpoint.
      let res: Response;
      try {
        res = await fetchImpl(`${authBaseUrl}/logout`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({}),
        });
      } catch {
        throw new ApiError(0, "サーバーに接続できませんでした");
      }
      if (res.status < 200 || res.status >= 300) {
        throw new ApiError(res.status, `サーバーが ${res.status} を返しました`);
      }
    },
    getRange: (input) => call<RangeData>("getRange", input),
    getSummary: (input) => call<SummaryData>("getSummary", input),
    createEvent: (input) => call<RelaySaveResult>("createEvent", input),
    updateEvent: (input) => call<RelaySaveResult>("updateEvent", input),
    deleteEvent: (input) => call<{ deleted: true }>("deleteEvent", input),
    createAbsence: (input) => call<RelaySaveResult>("createAbsence", input),
    updateAbsence: (input) => call<RelaySaveResult>("updateAbsence", input),
    deleteAbsence: (input) => call<{ deleted: true }>("deleteAbsence", input),
    setDailyValue: (input) => call<unknown>("setDailyValue", input),
    deleteDailyValue: (input) => call<{ deleted: true }>("deleteDailyValue", input),
    getEventValues: (input) => call<EventValueData[]>("getEventValues", input),
    setEventValues: (input) => call<unknown>("setEventValues", input),
    // Attachments (Issue #253): the platform's endpoints, called
    // directly. Errors keep the platform's own wording — the
    // limit messages are the ones the person must read.
    listAttachments: async (input) => {
      const res = await platformFetch(
        `/calendar/${input.subjectKind === "event" ? "events" : "absences"}/${encodeURIComponent(input.subjectId)}/attachments`,
        { method: "GET" },
      );
      const body = (await platformJson(res)) as { items: AttachmentData[] };
      return body.items;
    },
    uploadAttachment: async (input) => {
      const res = await platformFetch(
        `/calendar/${input.subjectKind === "event" ? "events" : "absences"}/${encodeURIComponent(input.subjectId)}/attachments`,
        {
          method: "POST",
          headers: {
            "content-type": "application/octet-stream",
            "x-file-name": encodeURIComponent(input.file.name),
          },
          body: input.file,
        },
      );
      return (await platformJson(res)) as AttachmentData;
    },
    addAttachmentLink: async (input) => {
      const res = await platformFetch(
        `/calendar/${input.subjectKind === "event" ? "events" : "absences"}/${encodeURIComponent(input.subjectId)}/links`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: input.url, name: input.name }),
        },
      );
      return (await platformJson(res)) as AttachmentData;
    },
    removeAttachment: async (input) => {
      const res = await platformFetch(`/calendar/attachments/${encodeURIComponent(input.id)}`, {
        method: "DELETE",
      });
      await platformJson(res);
      return { deleted: true as const };
    },
    restoreAttachment: async (input) => {
      const res = await platformFetch(
        `/calendar/attachments/${encodeURIComponent(input.id)}/restore`,
        { method: "POST" },
      );
      return (await platformJson(res)) as AttachmentData;
    },
    moveAttachments: async (input) => {
      const res = await platformFetch(`/calendar/attachments/move`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = (await platformJson(res)) as { items: AttachmentData[] };
      return body.items;
    },
    attachmentContentUrl: (id, options) =>
      `${platformBaseUrl}/calendar/attachments/${encodeURIComponent(id)}/content${
        options?.download ? "?download=1" : ""
      }`,
    previewRotation: (input) => call<RotationPlanCellData[]>("previewRotation", input),
    applyRotation: (input) => call<ApplyRotationResultData>("applyRotation", input),
    rebuildDutyAssignments: (input) => call<RebuildDutyResultData>("rebuildDutyAssignments", input),
    proposeDutyChange: (input) => call<DutyChangeData>("proposeDutyChange", input),
    applyDutyChange: (input) => call<DutyChangeData>("applyDutyChange", input),
    declineDutyChange: (input) => call<DutyChangeData>("declineDutyChange", input),
    deleteDutyChange: (input) => call<DeleteDutyChangeResultData>("deleteDutyChange", input),
    getDutyChanges: (input) => call<DutyChangeData[]>("getDutyChanges", input ?? {}),
    getDutyConflicts: (input) => call<DutyConflictData[]>("getDutyConflicts", input),
    waiveConflict: (input) => call<unknown>("waiveConflict", input),
    getDutyChangeCandidates: (input) => call<string[]>("getDutyChangeCandidates", input),
    getDutyAssignments: (input) => call<DutyAssignmentData[]>("getDutyAssignments", input),
    getDefinitions: () => call<DefinitionSetData>("getDefinitions", {}),
    upsertItemDefinition: (input) => call<ItemDefinitionData>("upsertItemDefinition", input),
    deleteItemDefinition: (input) => call<{ deleted: true }>("deleteItemDefinition", input),
    upsertTargetGroup: (input) => call<TargetGroupData>("upsertTargetGroup", input),
    deleteTargetGroup: (input) => call<{ deleted: true }>("deleteTargetGroup", input),
    upsertTarget: (input) => call<unknown>("upsertTarget", input),
    deleteTarget: (input) => call<{ deleted: true }>("deleteTarget", input),
    upsertLocation: (input) => call<LocationData>("upsertLocation", input),
    deleteLocation: (input) => call<{ deleted: true }>("deleteLocation", input),
    upsertBadgeDefinition: (input) => call<BadgeDefinitionData>("upsertBadgeDefinition", input),
    getBadgeUsage: (input) =>
      call<{ events: number; absences: number; dailyValues: number }>("getBadgeUsage", input),
    deleteBadgeDefinition: (input) => call<{ deleted: true }>("deleteBadgeDefinition", input),
    saveSettings: (input) => call<unknown>("saveSettings", input),
    applyPreset: (input) => call<unknown>("applyPreset", input),
    applyStandardSetup: () => call<StandardSetupSummaryData>("applyStandardSetup", {}),
    upsertViewDefinition: (input) => call<ViewDefinitionData>("upsertViewDefinition", input),
    updateViewColumnWidth: (input) => call<ViewColumnData>("updateViewColumnWidth", input),
    updateViewDateColumnWidth: (input) =>
      call<ViewDefinitionData>("updateViewDateColumnWidth", input),
    deleteViewDefinition: (input) => call<{ deleted: true }>("deleteViewDefinition", input),
    setViewArchived: (input) => call<ViewDefinitionData>("setViewArchived", input),
    setViewMonthNote: (input) => call<ViewMonthNoteData>("setViewMonthNote", input),
    setDayEntryOrder: (input) => call<{ saved: true }>("setDayEntryOrder", input),
    upsertDutyDefinition: (input) => call<DutyDefinitionData>("upsertDutyDefinition", input),
    deleteDutyDefinition: (input) => call<{ deleted: true }>("deleteDutyDefinition", input),
    upsertKindTemplate: (input) => call<KindTemplateData>("upsertKindTemplate", input),
    deleteKindTemplate: (input) => call<{ deleted: true }>("deleteKindTemplate", input),
    applyDefaultKindTemplates: () => call<unknown>("applyDefaultKindTemplates", {}),
    getMasters: () => call<MastersData>("getMasters", {}),
    createMaster: (input) => call<Record<string, unknown>>("createMaster", input),
    updateMaster: (input) => call<Record<string, unknown>>("updateMaster", input),
    deleteMaster: (input) => call<{ deleted: true }>("deleteMaster", input),
    getPendingAbsences: () => call<{ items: PendingRecord[] }>("getPendingAbsences", {}),
    confirmAbsence: (input) => call<PendingRecord>("confirmAbsence", input),
    getPendingEvents: (input) => call<{ items: PendingRecord[] }>("getPendingEvents", input),
    confirmEvent: (input) => call<PendingRecord>("confirmEvent", input),
    createPublication: (input) => call<PublicationData>("createPublication", input),
    getPublications: (input) => call<PublicationData[]>("getPublications", input ?? {}),
    getPublication: (input) => call<PublicationDocumentData>("getPublication", input),
    updatePublication: (input) => call<PublicationData>("updatePublication", input),
    cancelPublication: (input) => call<PublicationData>("cancelPublication", input),
    getPublicationDiff: (input) => call<PublicationDiffData>("getPublicationDiff", input),
    createPublicViewToken: (input) => call<PublicTokenCreatedData>("createPublicViewToken", input),
    getPublicViewTokens: (input) => call<PublicViewTokenData[]>("getPublicViewTokens", input ?? {}),
    revokePublicViewToken: (input) => call<PublicViewTokenData>("revokePublicViewToken", input),
    getSubdivisions: () => call<{ items: AbsenceSubdivisionData[] }>("getSubdivisions", {}),
    createSubdivision: (input) => call<AbsenceSubdivisionData>("createSubdivision", input),
    updateSubdivision: (input) => call<AbsenceSubdivisionData>("updateSubdivision", input),
    deleteSubdivision: (input) => call<{ deleted: true }>("deleteSubdivision", input),
    applyDefaultSubdivisions: () =>
      call<{ items: AbsenceSubdivisionData[] }>("applyDefaultSubdivisions", {}),
    getRoleReassignments: () =>
      call<{ horizon: string; candidates: RoleReassignmentCandidateData[] }>(
        "getRoleReassignments",
        {},
      ),
    applyRoleReassignments: (input) =>
      call<{ applied: string[]; failed: { absenceId: string; message: string }[] }>(
        "applyRoleReassignments",
        input,
      ),
    submitRequest: (input) => call<EntryRequestData>("submitRequest", input),
    getRequests: (input) => call<RequestListData>("getRequests", input),
    getMyRequests: () => call<{ items: EntryRequestData[] }>("getMyRequests", {}),
    withdrawRequest: (input) => call<{ withdrawn: true }>("withdrawRequest", input),
    approveRequest: (input) =>
      call<{ request: EntryRequestData; created: unknown; valuesSaved?: boolean }>(
        "approveRequest",
        input,
      ),
    checkRequestDuplicate: (input) =>
      call<{ duplicate: EntryRequestDuplicateData | null }>("checkRequestDuplicate", input),
    rejectRequest: (input) => call<EntryRequestData>("rejectRequest", input),
    revertRequestDecision: (input) => call<EntryRequestData>("revertRequestDecision", input),
    getDayGantt: (input) => call<DayGanttData>("getDayGantt", input),
    getTasks: () => call<{ items: TaskData[] }>("getTasks", {}),
    getDeadlineTasks: (input) => call<{ items: DeadlineTaskData[] }>("getDeadlineTasks", input),
    createTask: (input) => call<TaskData>("createTask", input),
    updateTask: (input) => call<TaskData>("updateTask", input),
    deleteTask: (input) => call<{ deleted: true }>("deleteTask", input),
    setTaskDone: (input) => call<TaskData>("setTaskDone", input),
    getTaskProgress: (input) => call<TaskProgressData>("getTaskProgress", input),
    getTaskRoster: () => call<TaskRosterData>("getTaskRoster", {}),
  };
}

/** The platform login URL a 401 sends the person to (8-3-1: the
 *  platform lives on the same domain, at /platform/login — Issue
 *  #149 moved it off /login, which the timetable v4 uses). The
 *  current page rides along as the return path (Issue #129), so a
 *  completed login lands back here instead of at a doorway; the
 *  login page accepts only same-domain paths, so what is attached
 *  here can never become an open redirect. */
export function platformLoginUrl(returnPath?: string): string {
  const target = returnPath ?? `${window.location.pathname}${window.location.search}`;
  return `/platform/login?return=${encodeURIComponent(target)}`;
}

/** The timetable's page of the school this session is at (Issue
 *  #371): `/{slug}/timetable/` on the same domain (8-3-1). The
 *  slug is that of the session's own school, not the one in this
 *  page's address: the timetable admits only the members of the
 *  school its address names. Null when the school's slug is not
 *  known. */
export function timetableUrl(bootstrap: Pick<BootstrapData, "school" | "schools">): string | null {
  const slug = bootstrap.schools.find((s) => s.schoolId === bootstrap.school.id)?.slug;
  return slug ? `/${encodeURIComponent(slug)}/timetable/` : null;
}

// ---- the public viewing client (Issue #41) ------------------------

/** The two reads the public screen makes. There is deliberately
 *  no way to write through this client: the server's public
 *  route serves only these two actions, and the token in the
 *  request body is the whole credential. */
export interface PublicApi {
  getPublicBootstrap(): Promise<PublicBootstrapData>;
  getPublicRange(input: { from: string; to: string }): Promise<PublicRangeData>;
}

/** The public route's base: the app is served at
 *  `/{slug}/schedule/…` and the public page at
 *  `/{slug}/schedule/public-view/{token}`, so the route sits
 *  beside the page at `/{slug}/schedule/public/`. */
function publicBaseFromLocation(): string {
  const path = window.location.pathname;
  const marker = "/public-view/";
  const at = path.indexOf(marker);
  const root = at >= 0 ? path.slice(0, at) : path.replace(/\/[^/]*$/, "");
  return `${root}/public`;
}

export function createPublicApi(
  token: string,
  options: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): PublicApi {
  const baseUrl = options.baseUrl ?? publicBaseFromLocation();
  const fetchImpl = options.fetchImpl ?? fetch;

  async function call<T>(action: string, input: Record<string, unknown>): Promise<T> {
    const res = await fetchImpl(`${baseUrl}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, ...input }),
    });
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (res.status === 401) throw new UnauthorizedError(body?.error);
    if (!res.ok) throw new ApiError(res.status, body?.error ?? `HTTP ${res.status}`);
    return body as T;
  }

  return {
    getPublicBootstrap: () => call<PublicBootstrapData>("getPublicBootstrap", {}),
    getPublicRange: (input) => call<PublicRangeData>("getPublicRange", input),
  };
}
