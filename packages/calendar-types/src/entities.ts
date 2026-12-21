import { z } from "zod";
import {
  absenceKindSchema,
  certaintySchema,
  datePrecisionSchema,
  dayTypeSchema,
  eventKindSchema,
  holidayKindSchema,
  nonEmptyString,
  productSchema,
  visibilitySchema,
  weekdaySchema,
  type AbsenceKind,
  type DatePrecision,
} from "./codes.js";
import { calendarTimeSchema, dateStringSchema } from "./time.js";
import { targetRefSchema } from "./targets.js";

/** Fields every school-calendar entity carries (optimistic locking by
 *  revision, DESIGN-INTEGRATION 3.1). */
export const entityMetaSchema = z.object({
  schoolId: nonEmptyString,
  id: nonEmptyString,
  revision: z.number().int().min(1),
  updatedBy: nonEmptyString,
  updatedVia: productSchema,
});
export type EntityMeta = z.infer<typeof entityMetaSchema>;

/** The fields a calendar day carries besides identity and meta. */
const dayFields = {
  date: dateStringSchema,
  dayType: dayTypeSchema,
  /** The school's own word for the day type (8-1-1: a fixed meaning
   *  code plus the school's wording), or null when it has none. */
  dayTypeLabel: nonEmptyString.nullable(),
  /** A day pattern of the shared master; null means the school's
   *  default pattern. */
  dayScheduleId: nonEmptyString.nullable(),
  weekdaySwap: weekdaySchema.nullable(),
  note: z.string().nullable(),
};

/** A day of the school calendar (2.1), as the platform stores and
 *  returns it (Issue #23). Only days a school has recorded exist in
 *  this shape: a date with no row has the default day (a class day on
 *  a weekday, a closed day on a weekend), which the readers derive
 *  from the weekday — the API returns recorded days only. */
export const calendarDaySchema = entityMetaSchema.extend(dayFields);
export type CalendarDay = z.infer<typeof calendarDaySchema>;

/** What a create or update of a day sends: the day without its stamps. */
export const calendarDayInputSchema = z.object({
  schoolId: nonEmptyString,
  id: nonEmptyString,
  ...dayFields,
});
export type CalendarDayInput = z.infer<typeof calendarDayInputSchema>;

/** The fields a holiday carries besides identity and meta. */
const holidayFields = {
  date: dateStringSchema,
  name: nonEmptyString,
  kind: holidayKindSchema,
};

/**
 * A holiday or other non-teaching day kept as its own list (schedule
 * DESIGN 4.1 `holidays`, Issue #23): the material for weekend /
 * holiday colouring and class-day judgement, separate from the day
 * records so a school can keep the official holiday list on its own.
 * A date may carry more than one holiday row (a national holiday that
 * is also a school closed day, say), so the date is not unique here.
 */
export const holidaySchema = entityMetaSchema.extend(holidayFields);
export type Holiday = z.infer<typeof holidaySchema>;

/** What a create or update of a holiday sends. */
export const holidayInputSchema = z.object({
  schoolId: nonEmptyString,
  id: nonEmptyString,
  ...holidayFields,
});
export type HolidayInput = z.infer<typeof holidayInputSchema>;

// No .refine here: zod 3's discriminatedUnion rejects refined options,
// so the range check lives in the superRefine on eventImpactSchema below.
const periodRange = z.object({
  from: z.number().int().min(1),
  to: z.number().int().min(1),
});

/** How an event affects the timetable (2.2). No impacts = display only. */
export const eventImpactSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("block_periods"),
      periods: periodRange,
      targets: z.array(targetRefSchema),
    }),
    z.object({
      kind: z.literal("replace_periods"),
      periods: periodRange,
      /** 数える／数えない／自動 */
      countsAs: z.enum(["count", "not_count", "auto"]),
      label: nonEmptyString.nullable(),
    }),
    z.object({
      kind: z.literal("room_use"),
      roomId: nonEmptyString,
      time: calendarTimeSchema,
    }),
  ])
  .superRefine((v, ctx) => {
    if (v.kind !== "room_use" && v.periods.to < v.periods.from) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "period range: to must be >= from",
        path: ["periods", "to"],
      });
    }
  });
export type EventImpact = z.infer<typeof eventImpactSchema>;

/** An event of the school calendar (2.2). */
export const calendarEventSchema = entityMetaSchema
  .extend({
    title: nonEmptyString,
    kind: eventKindSchema,
    date: dateStringSchema,
    endDate: dateStringSchema.nullable(),
    time: calendarTimeSchema,
    location: nonEmptyString.nullable(),
    assigneeIds: z.array(nonEmptyString),
    visibility: visibilitySchema,
    certainty: certaintySchema,
    impacts: z.array(eventImpactSchema),
  })
  .refine((v) => v.endDate === null || v.endDate >= v.date, {
    message: "endDate must not be before date",
  });
export type CalendarEvent = z.infer<typeof calendarEventSchema>;

/**
 * One assignee of an event (schedule DESIGN 4.5, event_assignees): a
 * staff member of the shared master, or a free-text name for someone
 * who is not registered (an external helper, an unregistered
 * spelling). role is the school's wording for the part they play
 * （担当／引率など）, or null when no role is recorded.
 */
export const eventAssigneeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("staff"),
    staffId: nonEmptyString,
    role: nonEmptyString.nullable(),
  }),
  z.object({
    kind: z.literal("free_text"),
    name: nonEmptyString,
    role: nonEmptyString.nullable(),
  }),
  /** A role （役職） of the shared master, named while the person
   *  who will go is not decided yet (Issue #204): the event
   *  carries the post, not a person, so it never counts as a
   *  duty conflict. A reader that does not know this kind must
   *  be able to skip it without failing the whole event — the
   *  platform's public shapes drop assignees entirely, and the
   *  schedule relay passes records through opaquely. */
  z.object({
    kind: z.literal("role"),
    roleId: nonEmptyString,
    role: nonEmptyString.nullable(),
  }),
]);
export type EventAssignee = z.infer<typeof eventAssigneeSchema>;

/**
 * The fixed palette an entry's text colour is chosen from
 * (Issue #250): a record carries the colour's symbol, never a
 * raw colour value, so a screen — or the printed publications —
 * may re-tune the shade later without touching stored records.
 * Every shade is dark enough to read as text (contrast 4.5:1 or
 * more) on white and on every day tint the tables use (the
 * Saturday blue, the Sunday / holiday pink, the closed-day
 * lavender, today's pale yellow); ENTRY_TEXT_COLOR_HEX is the
 * canonical shade per symbol, which the publications' renderer
 * uses — the screen's stylesheet names the same shades.
 */
export const entryTextColorSchema = z.enum(["red", "blue", "green", "orange", "purple", "pink"]);
export type EntryTextColor = z.infer<typeof entryTextColorSchema>;

export const ENTRY_TEXT_COLOR_HEX: Record<EntryTextColor, string> = {
  red: "#b91c1c",
  blue: "#1d4ed8",
  green: "#166534",
  orange: "#c2410c",
  purple: "#7e22ce",
  pink: "#be185d",
};

/** The per-entry text style (Issue #250): a colour from the
 *  fixed palette (or null for the plain colour) and a bold flag.
 *  The style is presentation, not content — but for a leave
 *  whose subdivision is hidden it is private all the same: a
 *  school that colours its classifications ("病休は赤") would
 *  give the classification away to anyone who can see the
 *  colour. So every absence shape but the restricted one
 *  carries it, and a hidden leave's style stays with the Admin
 *  and the person, under the subdivision's judgment
 *  (canViewAbsenceStyle; ODN's decision, 2026-12-18). */
const entryStyleFields = {
  textColor: entryTextColorSchema.nullable(),
  bold: z.boolean(),
};

/** The fields an event carries besides identity and meta. The time is
 *  a CalendarTime stored exactly as entered (DESIGN-INTEGRATION
 *  8-1-2). The location master lives in the schedule app, so the
 *  platform holds a location id as a bare string plus free text
 *  (Issue #24). */
const eventFields = {
  title: nonEmptyString,
  /** The fixed kind code, and the school's own word for it, if any. */
  kind: eventKindSchema,
  kindLabel: nonEmptyString.nullable(),
  datePrecision: datePrecisionSchema,
  startsOn: dateStringSchema.nullable(),
  endsOn: dateStringSchema.nullable(),
  time: calendarTimeSchema.nullable(),
  locationId: nonEmptyString.nullable(),
  locationText: nonEmptyString.nullable(),
  /** What the event is for （用務）, or null. Added for Issue #200:
   *  a provisional entry (a placeholder name standing in for an
   *  absence kind) carries its 件名 here, in the same field shape
   *  an absence's purpose has; the field is a general event field,
   *  not provisional-only. Its visibility is the event's own. */
  purpose: nonEmptyString.nullable(),
  description: z.string().nullable(),
  /** The entry's own text style (Issue #250): a palette colour
   *  or null, and bold or not. Chosen per entry, in the input
   *  and detail screens. */
  ...entryStyleFields,
  /** The badge on the entry (Issue #251): the id of one of the
   *  school's badge definitions, or null for no badge. The
   *  definitions live in the schedule product (the school's own
   *  settings there), so the platform holds the id as a bare
   *  string, exactly as it holds a location id; the word and
   *  its colour are read off the definition where the entry is
   *  drawn. Chosen per entry, in the input and detail screens. */
  badgeId: nonEmptyString.nullable(),
  cancelled: z.boolean().optional(),
  movedFrom: dateStringSchema.nullable().optional(),
  certainty: certaintySchema,
  visibility: visibilitySchema,
  targets: z.array(targetRefSchema),
  impacts: z.array(eventImpactSchema),
  assignees: z.array(eventAssigneeSchema),
};

interface EventDateFields {
  datePrecision: DatePrecision;
  startsOn: string | null;
  endsOn: string | null;
}

function checkEventDates(v: EventDateFields, ctx: z.RefinementCtx): void {
  const fail = (message: string, path: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] });
  switch (v.datePrecision) {
    case "day":
      if (v.startsOn === null) fail("a day-precision event needs startsOn", "startsOn");
      else if (v.endsOn !== null && v.endsOn !== v.startsOn)
        fail("a day-precision event ends on its start date", "endsOn");
      break;
    case "range":
      if (v.startsOn === null) fail("a range event needs startsOn", "startsOn");
      else if (v.endsOn === null) fail("a range event needs endsOn", "endsOn");
      else if (v.endsOn < v.startsOn) fail("endsOn must not be before startsOn", "endsOn");
      break;
    case "month":
      if (v.startsOn === null) fail("a month-precision event needs startsOn", "startsOn");
      else if (
        v.endsOn !== null &&
        (v.endsOn < v.startsOn || v.endsOn.slice(0, 7) !== v.startsOn.slice(0, 7))
      )
        fail("a month-precision event ends within its month", "endsOn");
      break;
    case "undecided":
      // An undecided event still belongs to one school year: startsOn
      // carries April 1 of that year and only the year has meaning
      // (the same treatment "month" gives its year and month). Without
      // it, a school-year query could not tell which year the event
      // is undecided for, and it would surface in every year.
      if (v.startsOn === null)
        fail("an undecided event needs startsOn (April 1 of its school year)", "startsOn");
      else if (v.startsOn.slice(5) !== "04-01")
        fail("an undecided event's startsOn is April 1 of its school year", "startsOn");
      if (v.endsOn !== null) fail("an undecided event has no endsOn", "endsOn");
      break;
  }
}

/** The confirmation stamps a record carries once an Editor has
 *  confirmed it (DESIGN-AUTH-TENANCY 4.6 / 4.7): who confirmed it
 *  and when. Both are null while the record is tentative — the
 *  database check keeps the pair consistent with the certainty. */
const confirmationStamps = {
  confirmedBy: nonEmptyString.nullable(),
  confirmedAt: z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), { message: "expected an ISO 8601 timestamp" })
    .nullable(),
};

/**
 * An event as the platform stores and returns it (Issue #24): the
 * record the events API speaks in, with the shared entity meta, the
 * creator stamp (createdBy — DESIGN-INTEGRATION 3.1 records who made
 * it as well as who last changed it), the confirmation stamps
 * (Issue #85 — DESIGN-AUTH-TENANCY 4.7 names them for events as it
 * does for absences) and the subordinate targets, impacts and
 * assignees inlined. The stamps are staff information: the events
 * API removes them from a non-staff audience's response, and the
 * public-read shapes do not carry them at all.
 */
export const calendarEventRecordSchema = entityMetaSchema
  .extend({ createdBy: nonEmptyString, ...confirmationStamps, ...eventFields })
  .superRefine(checkEventDates);
export type CalendarEventRecord = z.infer<typeof calendarEventRecordSchema>;

/** What a create or update sends: the record without its stamps. The
 *  revision travels alongside on an update, as with the masters.
 *  The purpose is the one field a sender may leave out entirely
 *  (Issue #200): a caller that does not know the field — an older
 *  screen, another product — must not lose a stored purpose by
 *  saving over it, so on an update an omitted purpose keeps the
 *  stored value, and on a create it reads as null. Sending null
 *  explicitly still clears it. The text style (Issue #250) takes
 *  the same arrangement: textColor and bold may be left out
 *  entirely, an omitted one keeps the stored value on an update
 *  and reads as plain (null / false) on a create, and an explicit
 *  null / false still clears it. The badge (Issue #251) takes
 *  the same arrangement again: badgeId may be left out entirely,
 *  an omitted one keeps the stored badge on an update and reads
 *  as no badge on a create, and an explicit null still clears
 *  it. */
export const calendarEventInputSchema = z
  .object({
    schoolId: nonEmptyString,
    id: nonEmptyString,
    ...eventFields,
    purpose: nonEmptyString.nullable().optional(),
    textColor: entryTextColorSchema.nullable().optional(),
    bold: z.boolean().optional(),
    badgeId: nonEmptyString.nullable().optional(),
  })
  .superRefine(checkEventDates)
  // Provisional trips are stored as labelled "other" events until a traveller is chosen.
  .refine(
    (v) =>
      (!v.cancelled && !v.movedFrom) ||
      v.kind === "event" ||
      (v.kind === "other" && v.kindLabel !== null),
    "only events and provisional trips can be cancelled or marked as moved",
  );
export type CalendarEventInput = z.infer<typeof calendarEventInputSchema>;

/** The fields every absence shape shares, before the text
 *  style: the restricted shape is built from this core alone,
 *  so a hidden leave's style never rides in it. */
const absenceBaseCore = {
  /** Shared-master staff id. */
  staffId: nonEmptyString,
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
  time: calendarTimeSchema,
  kind: absenceKindSchema,
  certainty: certaintySchema,
  /** The role （役職） this absence was entered under, when it
   *  was (Issue #204): entering by role saves one absence per
   *  participant, each naming the role it came from, so the
   *  detail screen can say 「役職：○○」 and a later change of
   *  holders can offer to re-point the row. Null for an absence
   *  entered by name, as before. */
  roleId: nonEmptyString.nullable(),
  /** The group the absences entered together under one role
   *  share (Issue #204): the table gathers a group into one
   *  line, and a shared edit of 件名・場所・時間 asks before it
   *  spreads to the others. Null for a lone absence. */
  groupId: nonEmptyString.nullable(),
};

const absenceBase = {
  ...absenceBaseCore,
  /** The absence's own text style (Issue #250), in the base so
   *  every shape but the restricted one carries it: a hidden
   *  leave's style is private under the subdivision's judgment
   *  (canViewAbsenceStyle). */
  ...entryStyleFields,
  /** The badge on the absence (Issue #251): the id of one of
   *  the school's badge definitions, or null. In the base, with
   *  the text style, for the same reason: a badge word a school
   *  keeps for one classification ("病休は要確認") would name
   *  the classification as plainly as a colour would, so a
   *  hidden leave's badge is private under the same judgment
   *  (canViewAbsenceBadge). */
  badgeId: nonEmptyString.nullable(),
  cancelled: z.boolean().optional(),
  movedFrom: dateStringSchema.nullable().optional(),
};

/** The absence's own texts. For a leave absence these are private in
 *  the same way the subdivision is — see absenceRestrictedSchema. */
const absenceTexts = {
  /** What the trip / training is for （用務）, or null. */
  purpose: nonEmptyString.nullable(),
  /** A free-text memo, or null. */
  note: z.string().nullable(),
  /** Where the trip / training takes the person （場所）, or null.
   *  A plain text, not a reference to the locations master: an
   *  absence's place is the person's own word for it (Issue #177). */
  location: z.string().nullable(),
};

/** The creator and confirmation stamps an absence carries besides
 *  the entity meta (DESIGN-AUTH-TENANCY 4.6 / 4.7): who registered
 *  it, and — once an Editor has confirmed it — who confirmed it and
 *  when. Both confirmation fields are null while it is tentative. */
const absenceStamps = {
  createdBy: nonEmptyString,
  ...confirmationStamps,
};

/** A staff absence (2.3), as the platform stores and returns it to a
 *  reader who may see the subdivision (Issue #25). subdivisionKey is
 *  the key of a school-specific subdivision under kind (for example
 *  "annual" under "leave"). */
export const absenceSchema = entityMetaSchema
  .extend({
    ...absenceBase,
    ...absenceTexts,
    ...absenceStamps,
    subdivisionKey: nonEmptyString.nullable(),
  })
  .refine((v) => v.toDate >= v.fromDate, { message: "toDate must not be before fromDate" });
export type Absence = z.infer<typeof absenceSchema>;

/** What a create or update of an absence sends: the record without
 *  its stamps. The certainty in here is the sender's wish — the
 *  server decides what is stored (a non-Editor's save is always
 *  tentative, DESIGN-AUTH-TENANCY 4.6). roleId and groupId are the
 *  fields a sender may leave out entirely (Issue #204, the Issue
 *  #200 purpose arrangement): a caller that does not know them —
 *  an older screen, another product — must not strip them from a
 *  stored absence by saving over it, so on an update an omitted
 *  value keeps the stored one, and on a create it reads as null.
 *  Sending null explicitly still clears it. The text style
 *  (Issue #250) takes the same arrangement: textColor and bold
 *  may be left out entirely, an omitted one keeps the stored
 *  value on an update and reads as plain on a create. The badge
 *  (Issue #251) takes the same arrangement again: badgeId may
 *  be left out entirely, an omitted one keeps the stored badge
 *  on an update and reads as no badge on a create. */
export const absenceInputSchema = z
  .object({
    schoolId: nonEmptyString,
    id: nonEmptyString,
    ...absenceBase,
    roleId: nonEmptyString.nullable().optional(),
    groupId: nonEmptyString.nullable().optional(),
    textColor: entryTextColorSchema.nullable().optional(),
    bold: z.boolean().optional(),
    badgeId: nonEmptyString.nullable().optional(),
    ...absenceTexts,
    subdivisionKey: nonEmptyString.nullable(),
  })
  .refine(
    (v) => (!v.cancelled && !v.movedFrom) || v.kind === "business_trip",
    "only trips can be cancelled or marked as moved",
  )
  .refine((v) => v.toDate >= v.fromDate, { message: "toDate must not be before fromDate" });
export type AbsenceInput = z.infer<typeof absenceInputSchema>;

/**
 * The shape handed to a reader who may not see the subdivision: the
 * leave subdivision is private (DESIGN-AUTH-TENANCY D-5), so this
 * schema has no subdivisionKey at all and parsing an Absence with it
 * drops the field. The absence itself — who is away, when, and that
 * it is leave — stays visible to staff, who need it for duty
 * conflict checks.
 */
export const absencePublicSchema = entityMetaSchema
  .extend({ ...absenceBase, ...absenceTexts, ...absenceStamps })
  .refine((v) => v.toDate >= v.fromDate, { message: "toDate must not be before fromDate" });
export type AbsencePublic = z.infer<typeof absencePublicSchema>;

/**
 * The shape handed to a reader who may see the subdivision but
 * not the texts (Issue #203): a colleague reading a leave whose
 * classification the school set visible to staff. The record
 * names its classification, and its time — a slots leave keeps
 * its slot ids and added hours — while the purpose, note and
 * location stay out, exactly as in the restricted shape.
 */
export const absenceSubdivisionPublicSchema = entityMetaSchema
  .extend({
    ...absenceBase,
    ...absenceStamps,
    subdivisionKey: nonEmptyString.nullable(),
  })
  .refine((v) => v.toDate >= v.fromDate, { message: "toDate must not be before fromDate" });
export type AbsenceSubdivisionPublic = z.infer<typeof absenceSubdivisionPublicSchema>;

/**
 * The most restricted shape, handed to a reader who may see neither
 * the subdivision nor the texts of a leave absence: a leave's purpose
 * and note can name the very circumstances the private subdivision
 * stands for (通院, say), so for kind "leave" they are private under
 * the same judgment as the subdivision (DESIGN-AUTH-TENANCY 4.5,
 * extended by the Issue #25 follow-up). The text style is out of
 * this shape too (Issue #250 follow-up, ODN's decision 2026-12-18):
 * a colour chosen for a classification can name it as plainly as a
 * purpose can. Other kinds keep their texts in the public shape —
 * a trip's purpose is working information for the colleagues who
 * cover for the absentee.
 */
export const absenceRestrictedSchema = entityMetaSchema
  .extend({ ...absenceBaseCore, ...absenceStamps })
  .refine((v) => v.toDate >= v.fromDate, { message: "toDate must not be before fromDate" });
export type AbsenceRestricted = z.infer<typeof absenceRestrictedSchema>;

/**
 * One of a school's own subdivision definitions under a fixed absence
 * kind (8-1-1), as the platform stores and returns it: the record
 * form of absenceSubdivisionSchema, with the shared entity meta.
 */
export const absenceSubdivisionRecordSchema = entityMetaSchema.extend({
  code: absenceKindSchema,
  key: nonEmptyString,
  label: nonEmptyString,
  /** The school's own display order within the kind (Issue #91):
   *  lists come back by kind, then this, then key. The key itself
   *  cannot carry the order — absences name their subdivision by
   *  key through a composite foreign key, so a key never changes
   *  once a record uses it. */
  sort: z.number().int(),
  /** Whether staff other than an Admin and the person the
   *  absence is about may see this classification (Issue #203):
   *  a school may show 年休 to colleagues while keeping 病休
   *  back. The default is false — the standing rule
   *  (DESIGN-AUTH-TENANCY D-5) — and only an Admin of the school
   *  may change it. The setting never opens the absence's texts:
   *  those stay with the Admin and the person (canViewAbsenceTexts). */
  visibleToStaff: z.boolean(),
});
export type AbsenceSubdivisionRecord = z.infer<typeof absenceSubdivisionRecordSchema>;

/** What a create or update of a subdivision definition sends.
 *  The sort is optional: a create that omits it is appended after
 *  its kind's current last entry, and an update that omits it
 *  keeps the stored order (Issue #91). */
export const absenceSubdivisionInputSchema = z.object({
  schoolId: nonEmptyString,
  id: nonEmptyString,
  code: absenceKindSchema,
  key: nonEmptyString,
  label: nonEmptyString,
  sort: z.number().int().min(0).optional(),
  /** The staff-visibility setting (Issue #203), optional like
   *  the sort: a create that omits it stores the default
   *  (hidden), and an update that omits it keeps the stored
   *  setting — a reorder or a rename never flips it by accident. */
  visibleToStaff: z.boolean().optional(),
});
export type AbsenceSubdivisionInput = z.infer<typeof absenceSubdivisionInputSchema>;

/** The slice of a viewer the absence judgments need. */
export interface AbsenceViewer {
  /** The staff id the viewer's membership is linked to
   *  (memberships.teacher_id, DESIGN-INTEGRATION 10), or null when
   *  the membership names no staff member. */
  teacherId: string | null | undefined;
  /** Admin in either product of the absence's school. */
  isAdmin: boolean;
}

/**
 * "Mine" is judged by the membership's teacher_id against the
 * absence's staff id (DESIGN-INTEGRATION 10) — never by the person
 * id, which belongs to a different table.
 */
export function isOwnAbsence(
  absence: { staffId: string },
  teacherId: string | null | undefined,
): boolean {
  return teacherId != null && absence.staffId === teacherId;
}

/** The private standing an absence's own details start from:
 *  an Admin of the school (either product) and the person the
 *  absence is about (DESIGN-AUTH-TENANCY 4.5). */
function canViewAbsencePrivate(absence: { staffId: string }, viewer: AbsenceViewer): boolean {
  return viewer.isAdmin || isOwnAbsence(absence, viewer.teacherId);
}

/**
 * Who may see an absence's subdivision (the leave classification):
 * an Admin of the school and the person the absence is about —
 * and, since Issue #203, any other staff member when the school
 * set that classification visible to staff (the subdivision's
 * own `visibleToStaff`, passed in by the caller, who reads the
 * definitions). A viewer with no staff link is not staff, so the
 * setting never opens the classification to them. Everyone else
 * gets a shape in which the field does not exist.
 */
export function canViewAbsenceSubdivision(
  absence: { staffId: string },
  viewer: AbsenceViewer,
  subdivisionVisibleToStaff = false,
): boolean {
  return (
    canViewAbsencePrivate(absence, viewer) ||
    (subdivisionVisibleToStaff && viewer.teacherId != null)
  );
}

/**
 * Who may see an absence's texts — its purpose, note and location
 * (Issue #177: the location follows the texts' rule). For any kind but leave
 * the texts are ordinary staff information — colleagues covering for
 * the absentee work from them — so every member may see them. For
 * leave, the texts are private: an Admin of the school and the
 * person the absence is about, no one else. The classification's
 * staff-visibility setting (Issue #203) takes no part here — a
 * school that shows 年休 to colleagues still keeps the leave's
 * own words with the Admin and the person.
 */
export function canViewAbsenceTexts(
  absence: { staffId: string; kind: AbsenceKind },
  viewer: AbsenceViewer,
): boolean {
  return absence.kind !== "leave" || canViewAbsencePrivate(absence, viewer);
}

/**
 * Who may see an absence's text style — its colour and bold
 * (Issue #250). For any kind but leave the style is ordinary
 * presentation, shown to every member like the time. For leave
 * it follows the subdivision's judgment (ODN's decision,
 * 2026-12-18): a school that colours its classifications —
 * "病休は赤" — would give the classification away to anyone
 * who can see the colour, so a hidden leave's style stays with
 * the Admin and the person, exactly as its subdivision does.
 * A classification the school set visible to staff carries its
 * style to staff too: the colour can tell them nothing the
 * classification's name does not.
 */
export function canViewAbsenceStyle(
  absence: { staffId: string; kind: AbsenceKind },
  viewer: AbsenceViewer,
  subdivisionVisibleToStaff = false,
): boolean {
  return (
    absence.kind !== "leave" ||
    canViewAbsenceSubdivision(absence, viewer, subdivisionVisibleToStaff)
  );
}

/**
 * Who may see an absence's badge (Issue #251): the same
 * judgment as the text style's. A badge is a word the school
 * registered, and a word kept for one classification — a
 * "要確認" the school only ever puts on 病休 — names the
 * classification as plainly as a colour would, so a hidden
 * leave's badge stays with the Admin and the person, exactly
 * as its style and its subdivision do. A classification the
 * school set visible to staff carries its badge to staff too.
 */
export function canViewAbsenceBadge(
  absence: { staffId: string; kind: AbsenceKind },
  viewer: AbsenceViewer,
  subdivisionVisibleToStaff = false,
): boolean {
  return (
    absence.kind !== "leave" ||
    canViewAbsenceSubdivision(absence, viewer, subdivisionVisibleToStaff)
  );
}
