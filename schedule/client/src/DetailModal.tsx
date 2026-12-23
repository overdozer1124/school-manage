import { BadgeMark } from "./cellText";
import { EntryStyleFields, BadgeField } from "./detail/EntryStyleFields";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { isValidTimeString, timeToMinutes } from "@school-manage/calendar-types";
import { ForbiddenError, UnauthorizedError, type ScheduleApi } from "./api";
import { buildAbsenceRecord, buildFreeTextEntry, buildTitleOnlyEntry, newEntryId } from "./cells";
import { useDialogFocus } from "./useDialogFocus";
import { eventValueInputOf } from "./QuickPopover";
import {
  absenceLineTextWithName,
  entryStyleClassName,
  badgeDefinitionOf,
  eventTitle,
  formatIssuedAt,
  freeTextNameOf,
  isRoleHolderOn,
  matchStaffByName,
  normalizeName,
  participantCandidates,
  roleAssigneeIdOf,
  roleHoldersOn,
  roleNameOf,
  schoolYearOf,
  staffNameOf,
} from "./lib";
import type { BootstrapData, EventValueData, TargetRefData } from "./types";
import { AbsenceForm } from "./detail/AbsenceForm";
import { AttachmentsSection } from "./detail/AttachmentsSection";
import { EventForm } from "./detail/EventForm";
import {
  ItemFields,
  draftOfRow,
  draftValueOf,
  itemDefsOf,
  type ItemDraft,
} from "./detail/ItemFields";
import { ProvisionalForm } from "./detail/ProvisionalForm";
import {
  VISIBILITY_OPTIONS,
  assigneesOf,
  revisionOf,
  stringField,
  type Assignee,
  type DetailTarget,
} from "./detail/shared";
import { calendarTimeOf, periodChoicesOf, timeStateOf, type TimeState } from "./detail/TimeEditor";
import {
  leaveSlotsDraftProblems,
  leaveHoursNotice,
  leaveSlotsProblemText,
  leaveSlotsTimeOf,
} from "./detail/LeaveSlotsEditor";

/**
 * The detail modal (Issue #37; DESIGN schedule 6.3 / 6.3.1): an
 * existing entry, clicked in its cell, opens here and every field
 * the record carries can be edited — the quick-entry popover
 * (6.5) is the front step that adds the minimum right after
 * input, this is the screen for settling an entry properly, and
 * its 「詳細を開く」 button lands here too. The fields follow the
 * entry's kind template: a leave shows the taker, the leave
 * classification, the time band and a memo — no title field, no
 * place (6.3.1) — while an event shows its title, place,
 * assignees, targets and the rest of 6.3's table. Which additional
 * items (event_values) appear is the template's binding: its
 * 追加項目 (itemDefinitionIds, the settings screen's wording) and
 * any item step it carries.
 *
 * Saving is one act, as in the prototype: the record goes first,
 * then the additional items as one rewritten set (the read-back
 * helper of the popover keeps the items this form does not
 * touch). A failure of the items alone is said plainly and the
 * form stays open on the saved record, so one more 保存 retries
 * only what is left. Certainty follows DESIGN-AUTH-TENANCY 4.6:
 * a Viewer is never offered 確定 — no select, no button — while
 * an Editor or Admin meeting a tentative entry gets a 「確定する」
 * button beside 保存.
 *
 * A provisional entry (a placeholder name, a title-only trip —
 * cells.tsx) opens here as what it is: an event standing in for
 * an absence kind. Its form keeps the absence template's framing
 * and its record's shape. Saving a name that matches the roster
 * registers it as that person's real absence and removes the
 * provisional event (the conversion PR #75 put in the cell's
 * inline re-edit, moved here when Issue #174 retired the inline
 * edit — ODN's decision, 2026-12-10); so does choosing a person
 * in a title-only entry's roster picker, its title becoming the
 * absence's purpose (Issue #340). Any other save rewrites the
 * provisional event itself, as before.
 *
 * This file holds the modal's state and its save; the three
 * forms (absence / provisional / event), the time editor and the
 * additional items live under detail/, one file each.
 */

export type { DetailTarget } from "./detail/shared";

/** One additional item in the input shape the server takes. */
export type DetailValueInput = {
  itemDefinitionId: string;
  target?: TargetRefData | null;
  value: unknown;
};

/**
 * The modal as a request form (Issue #266 論点3 (a): 「予定と
 * 同じ入力欄＋ひとことメモ」). The same fields an entry is made
 * of, framed by the same kind template, but nothing is saved to
 * the table: the finished record and its additional items are
 * handed to `submit` — sending the request, or approving it as
 * corrected (論点5 (a)). A request carries no text style, no
 * badge, no files and no certainty (論点3付随), so those fields
 * stay away, and there is nothing to delete or confirm.
 */
/** A request mode's submit that stops short on purpose — the
 *  approval's duplicate warning asking for a second press: its
 *  message is shown as it is, not as a failed save. */
export class RequestSubmitHeld extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestSubmitHeld";
  }
}

export interface DetailRequestMode {
  heading: string;
  submitLabel: string;
  /** The memo to whoever decides (sending only). */
  memo?: { value: string; onChange(value: string): void };
  /** What stands above the form: the sender's memo, a note that
   *  an entry like this one already stands. */
  lead?: ReactNode;
  /** The additional items the form opens on. */
  initialValues?: DetailValueInput[];
  /** Takes the finished record and items; a throw keeps the
   *  form open with the error's words. */
  submit(payload: { record: Record<string, unknown>; values: DetailValueInput[] }): Promise<void>;
}

/** The stored-row shape of one input value, for the form's item
 *  fields to open on (the inverse of the popover's
 *  eventValueInputOf, for the values a request carries). */
function valueRowOf(value: DetailValueInput, bootstrap: BootstrapData): EventValueData | null {
  const def = bootstrap.itemDefinitions.find((i) => i.id === value.itemDefinitionId);
  if (!def || value.target) return null;
  const row: EventValueData = {
    id: `request-value-${def.id}`,
    itemDefinitionId: def.id,
    targetId: null,
    targetRef: null,
    valueText: null,
    valueTime: null,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: null,
    valuePersonId: null,
  };
  const v = value.value;
  switch (def.valueType) {
    case "symbol":
    case "code":
      row.valueOptionId = def.options.find((o) => o.code === v)?.id ?? null;
      break;
    case "time":
      row.valueTime = typeof v === "string" ? v : null;
      break;
    case "time_range":
      if (v && typeof v === "object") {
        const range = v as { startsAt?: unknown; endsAt?: unknown };
        row.valueTime = typeof range.startsAt === "string" ? range.startsAt : null;
        row.valueTimeEnd = typeof range.endsAt === "string" ? range.endsAt : null;
      } else if (typeof v === "string") row.valueTime = v;
      break;
    case "number":
      row.valueNumber = typeof v === "number" ? v : null;
      break;
    case "boolean":
      row.valueBoolean = typeof v === "boolean" ? v : null;
      break;
    case "person":
      row.valuePersonId = typeof v === "string" ? v : null;
      break;
    default:
      row.valueText = typeof v === "string" ? v : null;
  }
  return row;
}

export function DetailModal({
  target,
  bootstrap,
  api: apiProp,
  onSaved,
  onUnauthorizedError,
  onClose,
  request,
}: {
  target: DetailTarget;
  bootstrap: BootstrapData;
  api: ScheduleApi;
  /** A save or delete landed: the app re-reads the range. */
  onSaved(): void;
  onUnauthorizedError(): void;
  onClose(): void;
  /** Opens the modal as a request form (Issue #266). */
  request?: DetailRequestMode;
}) {
  // In request mode every save the form's own paths make lands
  // here instead of on the platform: the record a save would
  // send is captured, and the request's submit takes it (see
  // saveValues). Nothing else is reachable — the delete, the
  // confirm, the files and the conversions are not offered.
  const capturedRecord = useRef<Record<string, unknown> | null>(null);
  const api = useMemo<ScheduleApi>(() => {
    if (!request) return apiProp;
    const refuse = async (): Promise<never> => {
      throw new Error("要望の画面では保存できません");
    };
    const wrapped: ScheduleApi = {
      ...apiProp,
      updateEvent: async (input) => {
        capturedRecord.current = { ...input.event };
        return { record: { ...input.event, revision: 1 }, values: null };
      },
      updateAbsence: async (input) => {
        capturedRecord.current = { ...input.absence };
        return { record: { ...input.absence, revision: 1 }, values: null };
      },
      getEventValues: async () =>
        (request.initialValues ?? [])
          .map((v) => valueRowOf(v, bootstrap))
          .filter((row): row is EventValueData => row !== null),
      setEventValues: refuse,
      createEvent: refuse,
      createAbsence: refuse,
      deleteEvent: refuse,
      deleteAbsence: refuse,
    };
    delete wrapped.beginOperation;
    delete wrapped.endOperation;
    delete wrapped.moveAttachments;
    return wrapped;
    // The form opens on one request; its API is fixed for it.
  }, []);
  const { subjectKind, template } = target;
  // The modal's whole session is one operation for the undo
  // history (Issue #224, 論点7): its fields save one by one,
  // with the reader's own pauses between them, and still
  // gather into a single entry.
  const beginOperation = api.beginOperation;
  const endOperation = api.endOperation;
  useEffect(() => {
    if (!beginOperation || !endOperation) return;
    beginOperation();
    return () => {
      endOperation();
    };
  }, [beginOperation, endOperation]);
  // The shared dialog discipline (Issue #89): initial focus,
  // the Tab trap, Esc to close (never on an IME conversion's
  // Esc) and focus restoration on close live in useDialogFocus.
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const headingId = useId();
  const isViewer = bootstrap.role === "Viewer";
  const [record, setRecord] = useState(target.record);
  // The text style is an Editor's or an Admin's to set (Issue
  // #250, ODN's decision 2026-12-18): a Viewer never sees the
  // fields. An absence whose style this reader may not see — a
  // hidden leave's — carries no style keys in the shape the
  // platform answered with, and the fields stay away then too:
  // the form would open on a plain stand-in, and the platform
  // keeps the stored style over a save regardless, so offering
  // the fields would only mislead.
  const canEditStyle =
    !request && !isViewer && (subjectKind !== "absence" || "textColor" in record);
  // The badge stands under the same gate as the style (Issue
  // #251): an absence whose badge this reader may not see — a
  // hidden leave's — carries no badgeId in the shape the
  // platform answered with, and the field stays away then too,
  // for the same reason the style fields do.
  const canEditBadge = !request && !isViewer && (subjectKind !== "absence" || "badgeId" in record);
  const recordId = stringField(record, "id") ?? "";
  const provisional =
    subjectKind === "event" &&
    stringField(record, "kind") === "other" &&
    stringField(record, "kindLabel") === template.name &&
    template.subjectKind === "absence"
      ? template
      : null;
  // A provisional's 件名・場所 belong only to a kind whose
  // template asks for a purpose — the same condition the quick
  // input follows (cells.tsx opens the follow-up only then).
  // A leave provisional stays name-only here, in what it shows,
  // saves and converts into: what a leave is for is
  // Admin-and-self information, and leave's input shape and
  // visibility are #202 / #203's to decide (Issue #200 review).
  const provisionalAsksPurpose =
    provisional !== null && provisional.steps.some((s) => s.kind === "purpose");
  const isLeaveAbsence = subjectKind === "absence" && template.displaySource === "person";

  // ---- shared form state ---------------------------------------
  const [time, setTime] = useState<TimeState>(() => timeStateOf(target.record));
  const [certainty, setCertainty] = useState(
    () => stringField(target.record, "certainty") ?? "confirmed",
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // ---- event form state ----------------------------------------
  const eventTemplates = bootstrap.kindTemplates.filter((t) => t.subjectKind === "event");
  const [kindKey, setKindKey] = useState(template.key);
  const chosenTemplate = eventTemplates.find((t) => t.key === kindKey) ?? template;
  const [title, setTitle] = useState(() => stringField(target.record, "title") ?? "");
  const [precision, setPrecision] = useState(
    () => stringField(target.record, "datePrecision") ?? "day",
  );
  const [startsOn, setStartsOn] = useState(
    () => stringField(target.record, "startsOn") ?? target.date,
  );
  const [endsOn, setEndsOn] = useState(
    () =>
      stringField(target.record, "endsOn") ?? stringField(target.record, "startsOn") ?? target.date,
  );
  const [monthVal, setMonthVal] = useState(() =>
    (stringField(target.record, "startsOn") ?? target.date).slice(0, 7),
  );
  const [schoolYear, setSchoolYear] = useState(() =>
    String(schoolYearOf(stringField(target.record, "startsOn") ?? target.date)),
  );
  const [locationText, setLocationText] = useState(() => {
    const id = stringField(target.record, "locationId");
    const found = id ? bootstrap.locations.find((l) => l.id === id) : undefined;
    return found?.name ?? stringField(target.record, "locationText") ?? "";
  });
  const [assignees, setAssignees] = useState<Assignee[]>(() => assigneesOf(target.record));
  const [visibility, setVisibility] = useState(
    () => stringField(target.record, "visibility") ?? "staff_only",
  );
  const [description, setDescription] = useState(
    () => stringField(target.record, "description") ?? "",
  );
  // The entry's text style (Issue #250): one state for every
  // form of this modal — the record's own colour and bold, as
  // opened. A record shaped before the fields existed reads as
  // plain.
  const [textColor, setTextColor] = useState<string | null>(() =>
    stringField(target.record, "textColor"),
  );
  const canCancel =
    !request &&
    !isViewer &&
    (provisional
      ? provisional.kindCode === "business_trip"
      : subjectKind === "absence"
        ? record["kind"] === "business_trip"
        : chosenTemplate.kindCode === "event");
  const [cancelled, setCancelled] = useState(record["cancelled"] === true);
  const [movedFrom, setMovedFrom] = useState<string | null>(() => stringField(record, "movedFrom"));
  const dated = precision === "day" || precision === "range";
  const marks = canCancel
    ? { cancelled, movedFrom }
    : record["cancelled"] === true || record["movedFrom"]
      ? { cancelled: false, movedFrom: null }
      : {};
  const [bold, setBold] = useState(() => target.record["bold"] === true);
  // The entry's badge (Issue #251): the record's own badge id,
  // as opened — one state for every form of this modal, as the
  // style is. A record shaped without the field wears none.
  const [badgeId, setBadgeId] = useState<string | null>(() =>
    stringField(target.record, "badgeId"),
  );

  // The targets the form offers: the app's own target groups and
  // the platform's grade axis. A stored target the form does not
  // offer is preserved untouched, never dropped by a save.
  const offeredTargets: { key: string; label: string; group: string; ref: TargetRefData }[] = [];
  for (const grade of bootstrap.masters.grades) {
    offeredTargets.push({
      key: `grade:${grade.id}`,
      label: grade.name ?? grade.id,
      group: "学年",
      ref: { axis: "grade", id: grade.id },
    });
  }
  for (const group of bootstrap.targetGroups) {
    for (const t of group.targets) {
      offeredTargets.push({
        key: `app:${group.key}:${t.id}`,
        label: t.name,
        group: group.name,
        ref: { axis: "app", app: "schedule", axisKey: group.key, id: t.id },
      });
    }
  }
  const refKey = (ref: TargetRefData): string =>
    ref.axis === "app" ? `app:${ref.axisKey}:${ref.id}` : `${ref.axis}:${ref.id}`;
  const storedTargets = (target.record["targets"] as TargetRefData[] | undefined) ?? [];
  const [targetKeys, setTargetKeys] = useState<string[]>(() => storedTargets.map(refKey));

  // ---- absence form state --------------------------------------
  const [staffId, setStaffId] = useState(() => stringField(target.record, "staffId") ?? "");
  const [fromDate, setFromDate] = useState(
    () => stringField(target.record, "fromDate") ?? target.date,
  );
  const [toDate, setToDate] = useState(() => stringField(target.record, "toDate") ?? target.date);
  const [purpose, setPurpose] = useState(() => stringField(target.record, "purpose") ?? "");
  const [absenceLocation, setAbsenceLocation] = useState(
    () => stringField(target.record, "location") ?? "",
  );
  const [note, setNote] = useState(() => stringField(target.record, "note") ?? "");
  const [subdivisionKey, setSubdivisionKey] = useState<string>(
    () => stringField(target.record, "subdivisionKey") ?? "",
  );
  const subdivisionOptions = bootstrap.absenceSubdivisions.filter(
    (s) => s.code === (stringField(target.record, "kind") ?? template.kindCode),
  );

  // ---- role state (Issue #204) ---------------------------------
  // An absence entered under a role names the role it came
  // from; an undecided entry is an event naming the role as an
  // assignee. Both read from the record as opened.
  const absenceRoleId = subjectKind === "absence" ? stringField(target.record, "roleId") : null;
  const eventRoleId = subjectKind === "event" ? roleAssigneeIdOf(target.record) : null;
  const groupMembers = target.groupMembers ?? [];
  // The group-sync question (Issue #204): a shared edit of
  // 件名・場所・時間 asks before it spreads to the group's
  // other members; while it stands, the save waits on the
  // answer (the buttons under the form).
  const [groupSyncAsk, setGroupSyncAsk] = useState(false);
  // The participants chosen for settling an undecided role
  // entry, started from the candidates' pre-check (decision E).
  const [convertPicks, setConvertPicks] = useState<string[]>(() =>
    eventRoleId
      ? participantCandidates(
          bootstrap,
          eventRoleId,
          stringField(target.record, "startsOn") ?? target.date,
        )
          .filter((c) => c.checked)
          .map((c) => c.staffId)
      : [],
  );

  // ---- provisional form state ----------------------------------
  // The provisional form's text field holds the entry's own
  // text — the placeholder name, or a title-only entry's title —
  // never the composed cell line (which since Issue #200 carries
  // the purpose and place as well). An undecided role entry's
  // text field holds its 件名 (its purpose): the entry's title
  // is the role's name standing in, and the form's save keeps it.
  const [provisionalText, setProvisionalText] = useState(
    () =>
      freeTextNameOf(target.record) ??
      (eventRoleId ? (stringField(target.record, "purpose") ?? "") : eventTitle(target.record)),
  );
  const [provisionalDate, setProvisionalDate] = useState(
    () => stringField(target.record, "startsOn") ?? target.date,
  );
  // A title-only entry names nobody, and its text field is its
  // 件名: the person is chosen in a picker of its own (Issue
  // #340), empty while undecided.
  const titleOnlyEntry =
    provisional !== null && freeTextNameOf(record) === null && eventRoleId === null;
  const [provisionalStaffId, setProvisionalStaffId] = useState("");
  // Set when the roster-match registration below has landed but
  // removing the provisional event has not: another 保存 then
  // retries only the removal, never a second registration.
  const [absenceRegistered, setAbsenceRegistered] = useState(false);
  // The registered absence's id and whether the provisional
  // event's files have been handed over to it (Issue #253
  // 必須4): a retry after the removal failed must not register
  // twice, and must not lose the handover either.
  const conversionRef = useRef<{ absenceId: string | null; attachmentsMoved: boolean }>({
    absenceId: null,
    attachmentsMoved: false,
  });

  // ---- additional items ----------------------------------------
  const itemDefs = itemDefsOf(template, bootstrap);
  const [valueRows, setValueRows] = useState<EventValueData[] | null>(null);
  const [valueDrafts, setValueDrafts] = useState<Record<string, ItemDraft>>({});
  const [valuesFailed, setValuesFailed] = useState(false);
  useEffect(() => {
    if (itemDefs.length === 0) {
      setValueRows([]);
      return;
    }
    let cancelled = false;
    api
      .getEventValues({ subjectKind, subjectId: recordId })
      .then((rows) => {
        if (cancelled) return;
        setValueRows(rows);
        const drafts: Record<string, ItemDraft> = {};
        for (const def of itemDefs) {
          const row = rows.find(
            (r) => r.itemDefinitionId === def.id && !r.targetId && !r.targetRef,
          );
          drafts[def.id] = row ? draftOfRow(row, def) : { text: "", end: "" };
        }
        setValueDrafts(drafts);
      })
      .catch(() => {
        if (!cancelled) setValuesFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // The form opens on one record; the read happens once.
  }, []);

  const periods = periodChoicesOf(bootstrap, target.dayScheduleId);
  const absence = subjectKind === "absence";
  const kind = absence || provisional ? template.name : chosenTemplate.name;
  const heading = request?.heading ?? `${kind}の詳細`;
  const personLabel =
    subjectKind === "absence" || provisional ? template.personLabel : chosenTemplate.personLabel;

  const fail = (cause: unknown) => {
    if (cause instanceof UnauthorizedError) {
      onUnauthorizedError();
      return;
    }
    if (cause instanceof RequestSubmitHeld) {
      setNotice(cause.message);
      return;
    }
    if (cause instanceof ForbiddenError) {
      setNotice("権限がありません");
      return;
    }
    setNotice(
      cause instanceof Error && cause.message
        ? `保存できませんでした：${cause.message}`
        : "保存できませんでした",
    );
  };

  /** The additional items as one rewritten set: the stored rows
   *  read back through the popover's helper (rows this form does
   *  not edit — other items, targeted rows — ride along), the
   *  edited items' target-less rows replaced by their drafts. */
  /** Request mode's end of every save path (Issue #266): the
   *  record the path just "saved" — captured above — and the
   *  item drafts go to the request's submit, in one call. */
  const submitRequest = async (): Promise<boolean> => {
    if (!request || !capturedRecord.current) return false;
    const values: DetailValueInput[] = [];
    for (const def of itemDefs) {
      const draft = valueDrafts[def.id] ?? { text: "", end: "" };
      const value = draftValueOf(def, draft);
      if (value === undefined) {
        setNotice(`「${def.name}」の値を確認してください`);
        return false;
      }
      if (value !== null) values.push({ itemDefinitionId: def.id, target: null, value });
    }
    try {
      await request.submit({ record: capturedRecord.current, values });
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    }
  };

  const saveValues = async (): Promise<boolean> => {
    if (request) return submitRequest();
    if (itemDefs.length === 0 || valueRows === null) return true;
    const editedIds = new Set(itemDefs.map((d) => d.id));
    const values = (valueRows ?? [])
      .map((row) => eventValueInputOf(row, bootstrap))
      .filter((v): v is NonNullable<typeof v> => v !== null)
      .filter((v) => !(editedIds.has(v.itemDefinitionId) && v.target === null));
    for (const def of itemDefs) {
      const draft = valueDrafts[def.id] ?? { text: "", end: "" };
      const value = draftValueOf(def, draft);
      if (value === undefined) {
        setNotice(`「${def.name}」の値を確認してください`);
        return false;
      }
      if (value !== null) values.push({ itemDefinitionId: def.id, target: null, value });
    }
    try {
      await api.setEventValues({ subjectKind, subjectId: recordId, values });
      return true;
    } catch (cause) {
      if (cause instanceof UnauthorizedError) {
        onUnauthorizedError();
        return false;
      }
      setNotice("予定は保存しました。追加項目だけ保存できなかったので、もう一度保存してください");
      return false;
    }
  };

  const validateTime = (sameDay: boolean): boolean => {
    if (time.mode === "clock") {
      if (!isValidTimeString(time.start)) {
        setNotice("開始時刻を HH:MM の形で入力してください");
        return false;
      }
      if (time.end !== "" && !isValidTimeString(time.end)) {
        setNotice("終了時刻を HH:MM の形で入力してください");
        return false;
      }
      if (sameDay && time.end !== "" && timeToMinutes(time.end) <= timeToMinutes(time.start)) {
        setNotice("終了は開始より後の時刻にしてください");
        return false;
      }
    }
    if (time.mode === "slots") {
      // The 区分 form (Issue #202): at least one slot, and a
      // combination the basic rule allows for the day the
      // entry was opened from — the platform judges every date
      // of the span again on the save.
      if (!leaveSlotsTimeOf(time.slots, bootstrap.leaveSlots)) {
        setNotice("区分を1つ以上選んでください");
        return false;
      }
      const problems = leaveSlotsDraftProblems(time.slots, bootstrap.leaveSlots, {
        dayType: target.dayType ?? null,
        subdivisionKey: subdivisionKey || null,
      });
      if (problems.length > 0) {
        setNotice(leaveSlotsProblemText(problems[0]!));
        return false;
      }
    }
    if (time.mode === "periods") {
      if (time.periodFrom === "" || time.periodTo === "") {
        setNotice("時限を選んでください");
        return false;
      }
      if (Number(time.periodTo) < Number(time.periodFrom)) {
        setNotice("終了時限が開始時限より前になっています");
        return false;
      }
    }
    return true;
  };

  /** Whether this absence save changes the fields a group
   *  shares — 件名・場所・時間 (Issue #204). A leave's texts are
   *  the person's own (the form does not edit them), so for a
   *  leave only the time can spread. */
  const sharedFieldsChanged = (): boolean => {
    const nextTime = JSON.stringify(calendarTimeOf(time, false, bootstrap));
    if (nextTime !== JSON.stringify(record["time"] ?? null)) return true;
    if (isLeaveAbsence) return false;
    return (
      (purpose.trim() || null) !== (stringField(record, "purpose") ?? null) ||
      (absenceLocation.trim() || null) !== (stringField(record, "location") ?? null)
    );
  };

  /** Saves the absence; with syncGroup, the shared fields
   *  （件名・場所・時間） are written to the group's other
   *  members too, each as its own update keeping its own
   *  person, dates and private texts (Issue #204). */
  const saveAbsence = async (syncGroup: boolean, finalCertainty: string) => {
    setBusy(true);
    try {
      const nextTime = calendarTimeOf(time, false, bootstrap);
      if (time.mode === "slots") {
        const slotsTime = leaveSlotsTimeOf(time.slots, bootstrap.leaveSlots);
        if (slotsTime) {
          const warning = await leaveHoursNotice(api, bootstrap, slotsTime, fromDate, toDate);
          if (warning) {
            setNotice(warning);
            return;
          }
        }
      }
      const result = await api.updateAbsence({
        id: recordId,
        revision: revisionOf(record) ?? 0,
        absence: {
          id: recordId,
          staffId,
          fromDate,
          toDate,
          time: nextTime,
          kind: stringField(record, "kind") ?? template.kindCode,
          certainty: finalCertainty,
          purpose: isLeaveAbsence ? (record["purpose"] ?? null) : purpose.trim() || null,
          location: isLeaveAbsence ? (record["location"] ?? null) : absenceLocation.trim() || null,
          note: note || null,
          subdivisionKey: subdivisionKey || null,
          // The style is the form's own for every absence, a
          // leave included: it is not one of the texts the
          // privacy rules keep with the person (Issue #250).
          // The badge stands with the style (Issue #251).
          textColor,
          bold,
          badgeId,
          ...marks,
        },
      });
      setRecord(result.record);
      if (syncGroup) {
        for (const member of groupMembers) {
          const memberId = stringField(member, "id");
          if (!memberId) continue;
          const memberIsLeave = stringField(member, "kind") === "leave";
          await api.updateAbsence({
            id: memberId,
            revision: revisionOf(member) ?? 0,
            absence: {
              id: memberId,
              staffId: stringField(member, "staffId") ?? "",
              fromDate: stringField(member, "fromDate") ?? fromDate,
              toDate: stringField(member, "toDate") ?? toDate,
              time: nextTime,
              kind: stringField(member, "kind") ?? template.kindCode,
              certainty: stringField(member, "certainty") ?? "confirmed",
              purpose: memberIsLeave ? (member["purpose"] ?? null) : purpose.trim() || null,
              location: memberIsLeave
                ? (member["location"] ?? null)
                : absenceLocation.trim() || null,
              note: (member["note"] as string | null) ?? null,
              subdivisionKey: stringField(member, "subdivisionKey") ?? null,
            },
          });
        }
      }
      if (await saveValues()) {
        onSaved();
        onClose();
      } else {
        onSaved();
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  /** Hands this event's attachments to the absence it is being
   *  converted into (Issue #253 必須4, ODN's decision (a) of
   *  2026-12-17): the files move before the event goes away, as
   *  a step of the same save, so the undo walks them back with
   *  the rest and no file is left on the event's side. An
   *  adapter without the calls (a test fake) has nothing to
   *  hand over. */
  const handOverAttachments = async (absenceId: string): Promise<void> => {
    if (!api.moveAttachments || !api.listAttachments) return;
    const items = await api.listAttachments({ subjectKind: "event", subjectId: recordId });
    if (items.length === 0) return;
    await api.moveAttachments({
      fromKind: "event",
      fromId: recordId,
      toKind: "absence",
      toId: absenceId,
      ids: items.map((item) => item.id),
    });
  };

  const save = async (certaintyOverride?: string) => {
    if (busy) return;
    if (canCancel && movedFrom !== null) {
      const start = provisional ? provisionalDate : subjectKind === "absence" ? fromDate : startsOn;
      if (!movedFrom || (dated && movedFrom === start)) {
        setNotice("移動先と異なる元の日を指定してください");
        return;
      }
    }
    const finalCertainty = certaintyOverride ?? certainty;
    setNotice(null);

    if (subjectKind === "absence") {
      if (!staffId) {
        setNotice(`${template.personLabel}を選んでください`);
        return;
      }
      if (!fromDate || !toDate || toDate < fromDate) {
        setNotice("日付を確認してください（終了日が開始日より前になっています）");
        return;
      }
      if (!validateTime(fromDate === toDate)) return;
      // A group member's shared edit asks first (Issue #204):
      // the question stands under the form, and its buttons run
      // this save with the answer. The default answer — the one
      // the question leads with — is to spread to everyone.
      if (groupMembers.length > 0 && sharedFieldsChanged()) {
        setGroupSyncAsk(true);
        return;
      }
      await saveAbsence(false, finalCertainty);
      return;
    }

    if (provisional) {
      const text = provisionalText.trim();
      if (!text && !eventRoleId) {
        setNotice("名前または件名を入力してください");
        return;
      }
      if (!provisionalDate) {
        setNotice("日付を入力してください");
        return;
      }
      if (!validateTime(true)) return;
      if (eventRoleId) {
        // An undecided role entry (Issue #204) saves as the
        // event it is: the role assignee rides along untouched,
        // the form's text is its 件名 (the purpose), and its
        // place and time follow the form. Settling who goes is
        // the separate act below the form （参加者を決めて不在
        // にする), never a side effect of this save.
        setBusy(true);
        try {
          const roleLocation = locationText.trim();
          const roleMatchedLocation = roleLocation
            ? bootstrap.locations.find((l) => normalizeName(l.name) === normalizeName(roleLocation))
            : undefined;
          const result = await api.updateEvent({
            id: recordId,
            revision: revisionOf(record) ?? 0,
            event: {
              ...record,
              startsOn: provisionalDate,
              endsOn: provisionalDate,
              purpose: text || null,
              locationId: roleMatchedLocation?.id ?? null,
              locationText: roleMatchedLocation ? null : roleLocation || null,
              time: calendarTimeOf(time, record["time"] == null, bootstrap),
              description: description || null,
              textColor,
              bold,
              ...marks,
              visibility,
              certainty: finalCertainty,
            },
          });
          setRecord(result.record);
          if (await saveValues()) {
            onSaved();
            onClose();
          } else {
            onSaved();
          }
        } catch (cause) {
          fail(cause);
        } finally {
          setBusy(false);
        }
        return;
      }
      // A name that matches the roster registers the entry as
      // that person's real absence and removes the provisional
      // event (Issue #174; the conversion PR #75 put in the
      // cell's inline re-edit, moved here with it). The absence
      // takes the form's date; a title-only entry keeps its
      // title as the absence's purpose, as before. A named
      // entry's own texts and time ride along (Issue #200): the
      // purpose the provisional event carries becomes the
      // absence's purpose, its place the absence's location,
      // and its time the absence's time — all as the form now
      // shows them; a named entry with no time becomes all-day,
      // the shape the inline conversion always made. That ride
      // is a purpose-carrying kind's only: a purpose-less kind
      // (leave) converts with the plain built absence, exactly
      // as it did before Issue #200.
      // A person chosen in a title-only entry's picker (Issue
      // #340) goes the same way, ahead of the text's own match:
      // the text is then the 件名 as the form shows it, and with
      // the place and time it rides along as a named entry's do.
      const picked = titleOnlyEntry
        ? (bootstrap.masters.staff.find((s) => s.id === provisionalStaffId) ?? null)
        : null;
      const matched = picked ?? matchStaffByName(text, bootstrap.masters.staff);
      if (matched) {
        if (isViewer && matched.id !== bootstrap.teacherId) {
          setNotice("自分の出張・休暇だけ変更できます");
          return;
        }
        setBusy(true);
        try {
          if (!absenceRegistered) {
            const namedEntry = freeTextNameOf(record) !== null;
            const built = {
              ...buildAbsenceRecord(
                matched.id,
                provisional,
                provisionalDate,
                bootstrap.role,
                !namedEntry && provisional.displaySource === "person_title"
                  ? picked
                    ? text.trim()
                    : eventTitle(record)
                  : null,
              ),
              // The form's メモ becomes the absence's note
              // however the person was settled, and for every
              // kind: a leave has a note too (Issue #340).
              note: description.trim() || null,
            };
            const created = await api.createAbsence({
              absence:
                (namedEntry || picked) && provisionalAsksPurpose
                  ? {
                      ...built,
                      purpose: (picked ? text.trim() : purpose.trim()) || null,
                      location: locationText.trim() || null,
                      time: calendarTimeOf(time, record["time"] == null, bootstrap) ?? {
                        kind: "all_day",
                      },
                      // The converted absence takes the entry's
                      // text style with it (Issue #250): the
                      // style was the entry's own, chosen on
                      // this form.
                      textColor,
                      bold,
                      badgeId,
                      ...marks,
                    }
                  : { ...built, textColor, bold, badgeId, ...marks },
            });
            conversionRef.current.absenceId =
              stringField(created.record, "id") ?? stringField(built, "id");
            setAbsenceRegistered(true);
          }
          // The files follow the entry into its absence form
          // (Issue #253 必須4) — before the event goes away,
          // and only once: a retry after a failed removal
          // finds them already handed over.
          if (!conversionRef.current.attachmentsMoved && conversionRef.current.absenceId) {
            await handOverAttachments(conversionRef.current.absenceId);
            conversionRef.current.attachmentsMoved = true;
          }
        } catch (cause) {
          fail(cause);
          setBusy(false);
          return;
        }
        try {
          await api.deleteEvent({ id: recordId, revision: revisionOf(record) ?? 0 });
        } catch (cause) {
          if (cause instanceof UnauthorizedError) {
            fail(cause);
          } else {
            // The absence stands; the provisional event could
            // not be removed. The form stays open on it, so it
            // can be deleted here by hand (PR #75's wording).
            setNotice("不在は登録しました。仮の予定は消せなかったので、削除してください");
            onSaved();
          }
          setBusy(false);
          return;
        }
        setBusy(false);
        onSaved();
        onClose();
        return;
      }
      setBusy(true);
      try {
        const namedEntry = freeTextNameOf(record) !== null;
        const base = namedEntry
          ? { ...buildFreeTextEntry(text, provisional, provisionalDate), id: recordId }
          : { ...buildTitleOnlyEntry(text, provisional, provisionalDate), id: recordId };
        // A named entry's 件名・場所 ride in the event's own
        // fields (Issue #200), resolved against the location
        // master the way a plain event's save resolves them.
        // Where they are not this form's to settle — a
        // title-only entry, a purpose-less kind (leave) — the
        // save carries the event's stored values exactly as
        // they stand: the base shape's nulls would read as an
        // explicit clear on the platform, and a field the form
        // never showed must not be dropped by a save (the same
        // preservation the absence save gives a leave's
        // purpose).
        const provLocation = locationText.trim();
        const provMatchedLocation = provLocation
          ? bootstrap.locations.find((l) => normalizeName(l.name) === normalizeName(provLocation))
          : undefined;
        const result = await api.updateEvent({
          id: recordId,
          revision: revisionOf(record) ?? 0,
          event: {
            ...base,
            ...(namedEntry && provisionalAsksPurpose
              ? {
                  purpose: purpose.trim() || null,
                  locationId: provMatchedLocation?.id ?? null,
                  locationText: provMatchedLocation ? null : provLocation || null,
                }
              : {
                  purpose: stringField(record, "purpose") ?? null,
                  locationId: stringField(record, "locationId") ?? null,
                  locationText: stringField(record, "locationText") ?? null,
                }),
            time: calendarTimeOf(time, record["time"] == null, bootstrap),
            description: description || null,
            textColor,
            bold,
            badgeId,
            ...marks,
            visibility,
            certainty: finalCertainty,
          },
        });
        setRecord(result.record);
        if (await saveValues()) {
          onSaved();
          onClose();
        } else {
          onSaved();
        }
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
      return;
    }

    // A plain event.
    if (!title.trim()) {
      setNotice("件名を入力してください");
      return;
    }
    let nextStartsOn: string | null = null;
    let nextEndsOn: string | null = null;
    if (precision === "day") {
      if (!startsOn) {
        setNotice("日付を入力してください");
        return;
      }
      nextStartsOn = startsOn;
      nextEndsOn = startsOn;
    } else if (precision === "range") {
      if (!startsOn || !endsOn || endsOn < startsOn) {
        setNotice("日付を確認してください（終了日が開始日より前になっています）");
        return;
      }
      nextStartsOn = startsOn;
      nextEndsOn = endsOn;
    } else if (precision === "month") {
      if (!monthVal) {
        setNotice("対象月を選んでください");
        return;
      }
      const dayPart = (stringField(record, "startsOn") ?? "01").slice(8, 10) || "01";
      nextStartsOn = `${monthVal}-${dayPart}`;
      nextEndsOn = nextStartsOn;
    } else {
      const year = Number(schoolYear);
      if (!Number.isFinite(year) || year < 2000 || year > 2100) {
        setNotice("年度を確認してください");
        return;
      }
      nextStartsOn = `${year}-04-01`;
      nextEndsOn = null;
    }
    if (!validateTime(nextStartsOn !== null && nextStartsOn === nextEndsOn)) return;
    const location = locationText.trim();
    const matchedLocation = location
      ? bootstrap.locations.find((l) => normalizeName(l.name) === normalizeName(location))
      : undefined;
    const keptTargets = storedTargets.filter(
      (ref) => !offeredTargets.some((o) => o.key === refKey(ref)),
    );
    const chosenTargets = offeredTargets
      .filter((o) => targetKeys.includes(o.key))
      .map((o) => o.ref);
    setBusy(true);
    try {
      const result = await api.updateEvent({
        id: recordId,
        revision: revisionOf(record) ?? 0,
        event: {
          ...record,
          title: title.trim(),
          kind: chosenTemplate.kindCode,
          kindLabel: chosenTemplate.key === template.key ? (record["kindLabel"] ?? null) : null,
          datePrecision: precision,
          startsOn: nextStartsOn,
          endsOn: nextEndsOn,
          time: calendarTimeOf(time, record["time"] == null, bootstrap),
          locationId: matchedLocation?.id ?? null,
          locationText: matchedLocation ? null : location || null,
          description: description || null,
          textColor,
          bold,
          badgeId,
          ...marks,
          certainty: finalCertainty,
          visibility,
          targets: [...keptTargets, ...chosenTargets],
          assignees,
        },
      });
      setRecord(result.record);
      if (await saveValues()) {
        onSaved();
        onClose();
      } else {
        onSaved();
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const revision = revisionOf(record) ?? 0;
      if (subjectKind === "event") await api.deleteEvent({ id: recordId, revision });
      else await api.deleteAbsence({ id: recordId, revision });
      onSaved();
      onClose();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Settles an undecided role entry (Issue #204): one absence
   * per chosen participant, each naming the role and sharing
   * one group, inheriting the entry's 件名・場所・時間 — then
   * the undecided event goes away. The absences count for duty
   * conflicts from here on, as any absence does; the event
   * never did.
   */
  const convertWithParticipants = async () => {
    if (busy || !provisional || !eventRoleId || convertPicks.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const groupId = newEntryId();
      let firstAbsenceId: string | null = null;
      for (const participantId of convertPicks) {
        const built = buildAbsenceRecord(
          participantId,
          provisional,
          provisionalDate,
          bootstrap.role,
          null,
        );
        const created = await api.createAbsence({
          absence: {
            ...built,
            purpose: provisionalText.trim() || null,
            location: locationText.trim() || null,
            time: calendarTimeOf(time, record["time"] == null, bootstrap) ?? {
              kind: "all_day",
            },
            // The settled absences take the entry's text style
            // with them (Issue #250), as the direct conversion
            // above does.
            textColor,
            bold,
            badgeId,
            ...marks,
            roleId: eventRoleId,
            groupId,
          },
        });
        firstAbsenceId ??= stringField(created.record, "id") ?? stringField(built, "id");
      }
      // The entry's files go to the first of the absences it
      // settles into (Issue #253 必須4): one owner per file,
      // and the group keeps the rest a click away.
      if (firstAbsenceId) await handOverAttachments(firstAbsenceId);
      await api.deleteEvent({ id: recordId, revision: revisionOf(record) ?? 0 });
      onSaved();
      onClose();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  // Keep the saved confirmation available on the summary, without
  // rendering raw staff IDs or timestamps below the form control.
  const confirmedAt = stringField(record, "confirmedAt");
  const confirmer = bootstrap.masters.staff.find(
    (person) => person.id === record["confirmedBy"],
  )?.name;
  const confirmation =
    !request &&
    certainty === "confirmed" &&
    record["certainty"] === "confirmed" &&
    confirmer &&
    confirmedAt &&
    Number.isFinite(Date.parse(confirmedAt))
      ? `確定：${confirmer}（${formatIssuedAt(confirmedAt)}）`
      : undefined;
  const certaintyField = request ? null : (
    <div>
      <span className="detail-label">確定度</span>
      {isViewer ? (
        <p className="detail-static">{certainty === "tentative" ? "仮" : "確定"}</p>
      ) : (
        <select
          aria-label="確定度"
          value={certainty}
          onChange={(e) => setCertainty(e.target.value)}
        >
          <option value="tentative">仮</option>
          <option value="confirmed">確定</option>
        </select>
      )}
    </div>
  );

  const dateLabel = (iso: string) => {
    const date = new Date(iso + "T00:00:00");
    return Number.isNaN(date.getTime())
      ? "日付未定"
      : new Intl.DateTimeFormat("ja-JP", {
          month: "long",
          day: "numeric",
          weekday: "short",
        }).format(date);
  };
  const start = absence ? fromDate : provisional ? provisionalDate : startsOn;
  const end = absence ? toDate : !provisional && precision === "range" ? endsOn : start;
  const partial = !absence && !provisional && (precision === "month" || precision === "undecided");
  const when = partial
    ? precision === "month"
      ? monthVal
      : schoolYear + "年度（時期未定）"
    : dateLabel(start) +
      (start !== end ? "〜" + dateLabel(end) : "") +
      " " +
      {
        all_day: "終日",
        clock: time.start + "〜" + time.end,
        am: "午前",
        pm: "午後",
        slots: "区分指定",
        periods: time.periodFrom + "〜" + time.periodTo + "限",
      }[time.mode];
  const audience = absence
    ? "職員のみ"
    : VISIBILITY_OPTIONS.find((o) => o.value === visibility)?.label;
  const preview = absence
    ? absenceLineTextWithName(
        {
          ...record,
          purpose,
          location: absenceLocation,
          subdivisionKey: "subdivisionKey" in record ? subdivisionKey || null : null,
          time: calendarTimeOf(time, false, bootstrap),
        },
        bootstrap,
        bootstrap.masters.staff.find((person) => person.id === staffId)?.name ??
          template.personLabel,
        false,
      )
    : provisional
      ? provisionalText
      : title;
  const fields = (defs: typeof itemDefs) => (
    <ItemFields
      defs={defs}
      drafts={valueDrafts}
      onDraftChange={(defId, draft) =>
        setValueDrafts((current) => ({ ...current, [defId]: draft }))
      }
      valuesLoaded={valueRows !== null}
      valuesFailed={valuesFailed}
      bootstrap={bootstrap}
    />
  );

  const destination = (def: (typeof itemDefs)[number]) =>
    !absence && !provisional && def.name === "提出先";
  const itemFields = fields(itemDefs.filter((def) => !destination(def)));
  return (
    <div
      className="duty-panel-overlay"
      onClick={(e) => {
        // The modal renders inside the entry cell, whose table
        // cell activates on any click that reaches it: a click
        // inside the modal must not also start the cell's inline
        // editor behind the modal.
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="duty-panel detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <div>
            <h2 id={headingId}>{heading}</h2>
            <div className="detail-summary" title={confirmation}>
              <span data-kind={kind}>{kind}</span>
              {[
                when,
                audience,
                request ? null : certainty === "tentative" ? "仮" : "確定",
                cancelled ? "中止" : null,
                movedFrom ? dateLabel(movedFrom) + "から移動" : null,
              ]
                .filter(Boolean)
                .join("・")}
            </div>
          </div>
        </div>
        <div className="detail-columns">
          <div className="detail-form">
            <h3>{absence || provisional ? "だれが・だれに" : "いつ・何を"}</h3>
            {request?.lead}
            {subjectKind === "absence" && absenceRoleId && (
              <div>
                <span className="detail-label">役職</span>
                <p className="detail-static">
                  {roleNameOf(bootstrap, absenceRoleId)}
                  {stringField(record, "staffId") &&
                  !isRoleHolderOn(
                    bootstrap,
                    absenceRoleId,
                    stringField(record, "staffId") as string,
                    stringField(record, "fromDate") ?? target.date,
                  )
                    ? "（代理）"
                    : ""}
                </p>
                {groupMembers.length > 0 && (
                  <>
                    <span className="detail-label">一緒に参加</span>
                    <p className="detail-static">
                      {groupMembers
                        .map((m) => {
                          const memberId = stringField(m, "staffId");
                          return memberId ? staffNameOf(bootstrap, memberId) : "（不明）";
                        })
                        .join("・")}
                    </p>
                  </>
                )}
              </div>
            )}
            {subjectKind === "absence" ? (
              <AbsenceForm
                template={template}
                bootstrap={bootstrap}
                staffId={staffId}
                onStaffIdChange={setStaffId}
                isLeaveAbsence={isLeaveAbsence}
                purpose={purpose}
                onPurposeChange={setPurpose}
                location={absenceLocation}
                onLocationChange={setAbsenceLocation}
                subdivisionOptions={subdivisionOptions}
                subdivisionKey={subdivisionKey}
                onSubdivisionKeyChange={setSubdivisionKey}
                fromDate={fromDate}
                onFromDateChange={setFromDate}
                toDate={toDate}
                onToDateChange={setToDate}
                time={time}
                periods={periods}
                onTimeChange={setTime}
                dayType={target.dayType ?? null}
                canSeeNames={"subdivisionKey" in record}
                itemFields={itemFields}
                note={note}
                onNoteChange={setNote}
              />
            ) : provisional ? (
              <ProvisionalForm
                template={provisional}
                bootstrap={bootstrap}
                note={
                  eventRoleId
                    ? `役職「${roleNameOf(bootstrap, eventRoleId)}」の予定です。参加する人が決まったら、下の「参加する人」で選んで不在にできます。`
                    : undefined
                }
                textLabel={
                  freeTextNameOf(record) !== null ? `${template.personLabel}の名前` : "件名"
                }
                text={provisionalText}
                onTextChange={setProvisionalText}
                staffId={titleOnlyEntry ? provisionalStaffId : undefined}
                onStaffIdChange={setProvisionalStaffId}
                titleCarried={
                  provisionalAsksPurpose || provisional.displaySource === "person_title"
                }
                purpose={
                  freeTextNameOf(record) !== null && provisionalAsksPurpose ? purpose : undefined
                }
                onPurposeChange={setPurpose}
                location={
                  (freeTextNameOf(record) !== null || eventRoleId !== null) &&
                  provisionalAsksPurpose
                    ? locationText
                    : undefined
                }
                onLocationChange={setLocationText}
                date={provisionalDate}
                onDateChange={setProvisionalDate}
                time={time}
                periods={periods}
                onTimeChange={setTime}
                itemFields={itemFields}
                description={description}
                onDescriptionChange={setDescription}
              />
            ) : (
              <EventForm
                destination={fields(itemDefs.filter(destination))}
                bootstrap={bootstrap}
                title={title}
                onTitleChange={setTitle}
                eventTemplates={eventTemplates}
                kindKey={kindKey}
                onKindKeyChange={setKindKey}
                precision={precision}
                onPrecisionChange={setPrecision}
                startsOn={startsOn}
                onStartsOnChange={setStartsOn}
                endsOn={endsOn}
                onEndsOnChange={setEndsOn}
                onDayDateChange={(value) => {
                  setStartsOn(value);
                  setEndsOn(value);
                }}
                monthVal={monthVal}
                onMonthValChange={setMonthVal}
                schoolYear={schoolYear}
                onSchoolYearChange={setSchoolYear}
                time={time}
                periods={periods}
                onTimeChange={setTime}
                locationText={locationText}
                onLocationTextChange={setLocationText}
                personLabel={personLabel}
                assignees={assignees}
                setAssignees={setAssignees}
                offeredTargets={offeredTargets}
                targetKeys={targetKeys}
                setTargetKeys={setTargetKeys}
                itemFields={itemFields}
                description={description}
                onDescriptionChange={setDescription}
              />
            )}
            {request
              ? request.memo && (
                  <div>
                    <label className="detail-label" htmlFor="detail-request-memo">
                      ひとことメモ（承認する人への伝言。予定には残りません）
                    </label>
                    <textarea
                      id="detail-request-memo"
                      aria-label="ひとことメモ"
                      rows={2}
                      maxLength={500}
                      value={request.memo.value}
                      onChange={(e) => request.memo?.onChange(e.target.value)}
                    />
                  </div>
                )
              : null}
            {provisional && eventRoleId && (
              <div>
                <span className="detail-label">参加する人</span>
                <p className="detail-static">
                  その日の担当：
                  {roleHoldersOn(bootstrap, eventRoleId, provisionalDate)
                    .map((id) => staffNameOf(bootstrap, id))
                    .join("・") || "なし"}
                </p>
                <div className="detail-people">
                  {participantCandidates(bootstrap, eventRoleId, provisionalDate).map((c) => (
                    <label key={c.staffId} className="detail-person-check">
                      <input
                        type="checkbox"
                        checked={convertPicks.includes(c.staffId)}
                        onChange={(e) =>
                          setConvertPicks((current) =>
                            e.target.checked
                              ? [...current, c.staffId]
                              : current.filter((id) => id !== c.staffId),
                          )
                        }
                      />
                      {c.name}
                      {c.isHolder ? "（担当）" : ""}
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || convertPicks.length === 0}
                  onClick={() => void convertWithParticipants()}
                >
                  参加者を決めて不在にする
                </button>
              </div>
            )}
          </div>

          <aside className="detail-side">
            <h3>公開と状態</h3>
            {absence ? (
              <p className="detail-static">職員のみ</p>
            ) : (
              <label>
                <span className="detail-label">見せる相手</span>
                <select
                  aria-label="見せる相手"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value)}
                >
                  {VISIBILITY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {certaintyField}
            <div className="detail-marks">
              {canCancel && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  aria-pressed={cancelled}
                  onClick={() => setCancelled(!cancelled)}
                >
                  {cancelled ? "中止を解除する" : "中止にする"}
                </button>
              )}

              {canCancel && (dated || movedFrom !== null) && (
                <div>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => setMovedFrom(movedFrom === null ? "" : null)}
                  >
                    {movedFrom === null ? "移動の印を付ける" : "移動の印を外す"}
                  </button>
                  {movedFrom !== null && (
                    <label>
                      元の日（期間の初日）
                      <input
                        type="date"
                        disabled={busy}
                        value={movedFrom}
                        onChange={(e) => setMovedFrom(e.target.value)}
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
            {(canEditStyle || canEditBadge) && (
              <>
                <h3>表での見た目</h3>
                {canEditStyle && (
                  <EntryStyleFields
                    textColor={textColor}
                    bold={bold}
                    onTextColorChange={setTextColor}
                    onBoldChange={setBold}
                  />
                )}
                {canEditBadge && (
                  <BadgeField
                    badges={bootstrap.badges ?? []}
                    value={badgeId}
                    onChange={setBadgeId}
                  />
                )}
                <div>
                  <span className="detail-label">表示の見本</span>
                  <div className="detail-preview">
                    {canEditBadge && <BadgeMark badge={badgeDefinitionOf(bootstrap, badgeId)} />}{" "}
                    <span className={canEditStyle ? entryStyleClassName({ textColor, bold }) : ""}>
                      {cancelled ? <s>{preview}</s> : preview || kind}
                    </span>
                  </div>
                </div>
              </>
            )}
            {!request && (
              <AttachmentsSection
                api={api}
                subjectKind={subjectKind}
                subjectId={recordId}
                canWrite={!isViewer}
                onError={fail}
                onNotice={setNotice}
                onChanged={onSaved}
              />
            )}
          </aside>
        </div>
        {groupSyncAsk && (
          <div className="detail-group-sync" role="group" aria-label="まとまりへの反映の確認">
            <p>
              この予定は、ほかの参加者と一緒に登録されています。件名・場所・時間の変更を、ほかの参加者（
              {groupMembers.length}人）にも合わせますか？
            </p>
            <div className="detail-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => {
                  setGroupSyncAsk(false);
                  void saveAbsence(true, certainty);
                }}
              >
                全員に合わせる
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setGroupSyncAsk(false);
                  void saveAbsence(false, certainty);
                }}
              >
                この人だけにする
              </button>
              <button type="button" className="btn" onClick={() => setGroupSyncAsk(false)}>
                やめる
              </button>
            </div>
          </div>
        )}

        {notice && (
          <p className="cell-notice" role="alert">
            {notice}
          </p>
        )}

        <div className="detail-actions">
          {request ? null : confirmDelete ? (
            <span className="detail-delete-confirm">
              本当に削除しますか？
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void remove()}
              >
                削除する
              </button>
              <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                やめる
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn detail-delete"
              onClick={() => setConfirmDelete(true)}
            >
              この{kind}を削除
            </button>
          )}
          <span className="detail-spacer" />
          {!request && !isViewer && certainty === "tentative" && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void save("confirmed")}
            >
              確定する
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            閉じる
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void save()}
          >
            {request?.submitLabel ?? "保存する"}
          </button>
        </div>
      </div>
    </div>
  );
}
