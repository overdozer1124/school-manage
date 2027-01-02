import { movementOrigin } from "@school-manage/calendar-types";
import { defineActions } from "@school-manage/platform-client";
import {
  audienceColumns,
  audienceItems,
  datesInRange,
  dayGanttEntries,
  defaultDayType,
  eventDateSpan,
  viewAudienceRank,
  type Audience,
  type AudienceColumn,
  type AudienceItem,
  type DatePrecision,
} from "@school-manage/calendar-types";
import * as definitionsStore from "../db/definitions.js";
import * as dailyValuesStore from "../db/dailyValues.js";
import * as monthNotesStore from "../db/monthNotes.js";
import * as entryOrderStore from "../db/entryOrder.js";
import * as dutiesStore from "../db/duties.js";
import * as eventValuesStore from "../db/eventValues.js";
import * as templatesStore from "../db/kindTemplates.js";
import * as viewsStore from "../db/views.js";
import { getFirstSchoolYear } from "../db/firstSchoolYear.js";
import { tenantDb } from "../db/tenant.js";
import { deriveDutyConflictsForRange, deriveDutyWarningsForRange } from "../duties/conflicts.js";
import type { DutyPlatformSource } from "../duties/platformSource.js";
import { scheduleAction, schedulePermissions } from "../permissions.js";
import { maybeAutoApplyStandardSetup } from "../standardSetup.js";
import {
  STANDARD_OPENING_VIEW_NAME,
  parseNameMarkStyle,
  parseSpanStyle,
} from "@school-manage/calendar-types";
import { unwrapPlatformResult, type PlatformApiClient } from "../platformClient.js";
import {
  MAX_RANGE_DAYS,
  getBootstrapInputSchema,
  getDayGanttInputSchema,
  getRangeInputSchema,
  setDayEntryOrderInputSchema,
  type DayGanttResult,
  type RangeDay,
  type RangeResult,
  type RangeUndecided,
} from "./types.js";

/** The database handle type, taken from tenantDb so this module
 *  never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof tenantDb>[0];

const DAYS_PATH = "/platform/api/v1/calendar/days";
const HOLIDAYS_PATH = "/platform/api/v1/calendar/holidays";
const EVENTS_PATH = "/platform/api/v1/calendar/events";
const ABSENCES_PATH = "/platform/api/v1/calendar/absences";
const ME_PATH = "/platform/api/v1/auth/me";
const MASTERS_PATH = "/platform/api/v1/masters";
const SUBDIVISIONS_PATH = "/platform/api/v1/calendar/absence-subdivisions";
const EARLIEST_PATH = "/platform/api/v1/calendar/earliest";

/** The `items` of a platform list answer, as opaque records: the
 *  platform validated them against the shared schemas at its own
 *  boundary, and this server passes them through untouched. */
function itemsOf(body: unknown): Record<string, unknown>[] {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

export async function platformItems(
  platformClient: PlatformApiClient,
  path: string,
  cookie: string,
): Promise<Record<string, unknown>[]> {
  return itemsOf(unwrapPlatformResult(await platformClient.getJson(path, cookie)));
}

/** The platform's oldest dated record's date — its events'
 *  and absences' — or null when it has none (the year list's
 *  lower end counts them, Issue #252 review). The answer's
 *  shape is the platform's own; a missing or mistyped date
 *  reads as none rather than breaking the bootstrap. A
 *  failed read reads as none too (Issue #242 review): the
 *  lower end is a value the bootstrap can do without —
 *  unlike the masters, whose failure the caller should hear
 *  about — and while a release rolls out, this product can
 *  be newer than the platform for a few seconds and meet a
 *  404 here. */
async function platformEarliestDate(
  platformClient: PlatformApiClient,
  cookie: string,
): Promise<string | null> {
  try {
    const body = unwrapPlatformResult(await platformClient.getJson(EARLIEST_PATH, cookie));
    const earliest = (body as { earliest?: unknown } | null)?.earliest;
    return typeof earliest === "string" ? earliest : null;
  } catch {
    return null;
  }
}

/**
 * The day type one date counts as, as a code: the platform's
 * recorded type when a record exists (and names one), a closed
 * day for a date on the holiday list, and Issue #23's weekday
 * default otherwise. dayFor below synthesizes a missing day by
 * this same rule, and getSummary (Issue #47) counts days by it,
 * so the summary and the table it foots can never disagree
 * about what a date was.
 */
export function dayTypeFor(
  date: string,
  recorded: Record<string, unknown> | undefined,
  onHolidayList: boolean,
): string {
  const recordedType = recorded ? stringField(recorded, "dayType") : null;
  if (recordedType) return recordedType;
  return onHolidayList ? "closed_day" : defaultDayType(date);
}

/**
 * The day a range reports for one date; every date gets one. The
 * platform's record wins when one exists — the record itself,
 * marked `source: "recorded"`. Otherwise the default day is
 * synthesized here, so the rule lives in this one place instead of
 * being re-derived by every screen (month table, week table, PDF,
 * public URL): a date on the platform's holiday list is a closed
 * day, and any other date takes the weekday default of Issue #23's
 * convention (calendar-types' defaultDayType: a class day on a
 * weekday, a closed day on a weekend). A synthesized day carries
 * the day's own fields only, marked `source: "default"` — there is
 * no record, so there is no identity, revision or stamp to report.
 */
function dayFor(
  date: string,
  recorded: Record<string, unknown> | undefined,
  onHolidayList: boolean,
): Record<string, unknown> {
  if (recorded) return { ...recorded, source: "recorded" };
  return {
    date,
    dayType: dayTypeFor(date, undefined, onHolidayList),
    dayTypeLabel: null,
    dayScheduleId: null,
    weekdaySwap: null,
    note: null,
    source: "default",
  };
}

/**
 * The getRange bundle itself, apart from the action wrapper:
 * Issue #40's publishing renders its document from exactly this
 * bundle, so the issued paper and the screen are drawn from one
 * computation and cannot drift apart (DESIGN schedule 9.1).
 */
export async function computeRange(
  db: Db,
  platformClient: PlatformApiClient,
  dutyPlatform: DutyPlatformSource | undefined,
  schoolId: string,
  input: { from: string; to: string; viewId: string; cookie: string },
): Promise<RangeResult> {
  const dates = datesInRange(input.from, input.to);
  if (dates.length > MAX_RANGE_DAYS) {
    throw new Error(
      `range is too long: ${dates.length} days (one call covers at most ${MAX_RANGE_DAYS})`,
    );
  }

  const view = (await viewsStore.getViews(db, schoolId)).find((v) => v.id === input.viewId);
  if (!view) {
    throw new Error(`view definition not found: ${input.viewId}`);
  }
  const staffView = view.audience === "staff";
  const rank = viewAudienceRank(view.audience as Audience);
  // Conflicts are staff dynamics, like the duties themselves:
  // a staff view derives them, so it needs the duty platform
  // source — and refuses explicitly without one, exactly as
  // getDutyConflicts does (Issue #69). A non-staff view never
  // derives them and never needs the source.
  if (staffView && !dutyPlatform) {
    throw new Error("conflict derivation needs the platform source, which is not configured");
  }

  const range = `from=${input.from}&to=${input.to}`;
  const [
    definitionSet,
    dayRecords,
    holidayRecords,
    events,
    absenceRecords,
    dailyValues,
    assignments,
    conflicts,
    dutyWarnings,
    monthNotes,
    entryOrders,
  ] = await Promise.all([
    definitionsStore.getDefinitionSet(db, schoolId),
    platformItems(platformClient, `${DAYS_PATH}?${range}`, input.cookie),
    platformItems(platformClient, `${HOLIDAYS_PATH}?${range}`, input.cookie),
    platformItems(
      platformClient,
      `${EVENTS_PATH}?${range}&audience=${view.audience}&includeMoved=1`,
      input.cookie,
    ),
    // Absences are staff dynamics (DESIGN schedule 5.2
    // scenario 8): a non-staff view never receives them, so
    // the platform is not even asked.
    staffView
      ? platformItems(platformClient, `${ABSENCES_PATH}?${range}&includeMoved=1`, input.cookie)
      : [],
    dailyValuesStore.getDailyValues(db, schoolId, {
      from: input.from,
      to: input.to,
    }),
    // Duties name people; they belong to staff views only
    // (DESIGN-AUTH-TENANCY 4.5), like the duty columns below.
    staffView ? dutiesStore.getAssignments(db, schoolId, { from: input.from, to: input.to }) : [],
    // The same derivation getDutyConflicts runs, over the
    // same range (Issue #69). For a non-staff view this is
    // empty and the duty source is not asked for absences
    // at all.
    staffView
      ? deriveDutyConflictsForRange(db, dutyPlatform, schoolId, {
          from: input.from,
          to: input.to,
        })
      : Promise.resolve([]),
    // The duty warnings (Issue #215) ride the same bundle, for
    // staff views only, beside the conflicts they are shown
    // with.
    staffView
      ? deriveDutyWarningsForRange(db, dutyPlatform, schoolId, {
          from: input.from,
          to: input.to,
        })
      : [],
    // The view's monthly accompanying notes (Issue #46), for
    // the months this range touches: the student table's header
    // is drawn from the same bundle as its days. The notes are
    // written to be read by the view's audience, so every view
    // reads its own — no audience condition applies.
    monthNotesStore.getViewMonthNotes(
      db,
      schoolId,
      view.id,
      input.from.slice(0, 7),
      input.to.slice(0, 7),
    ),
    // The days' saved entry orders (Issue #178), read from
    // this database like the month notes.
    entryOrderStore.getDayEntryOrders(db, schoolId, input.from, input.to),
  ]);

  // The view's own filter (Issue #32): which columns the
  // audience sees, and which daily items may appear at all.
  // The pure functions read slices (the database rows carry
  // the enum fields as text), so they judge slices and the
  // full rows are kept by id.
  const itemSlices = definitionSet.itemDefinitions as unknown as readonly Pick<
    AudienceItem,
    "id" | "defaultVisibility"
  >[];
  const keptColumns = audienceColumns(
    view.columns.map((column): AudienceColumn & { id: string } => ({
      id: column.id,
      sourceKind: column.sourceKind as AudienceColumn["sourceKind"],
      itemDefinitionId: column.itemDefinitionId,
      dutyDefinitionId: column.dutyDefinitionId,
    })),
    itemSlices,
    rank,
  );
  const keptColumnIds = new Set(keptColumns.map((column) => column.id));
  const columns = view.columns.filter((column) => keptColumnIds.has(column.id));
  const allowedItemIds = new Set(
    audienceItems(itemSlices, keptColumns, rank).map((item) => item.id),
  );

  const dayByDate = new Map<string, Record<string, unknown>>();
  for (const record of dayRecords) {
    const date = stringField(record, "date");
    if (date) dayByDate.set(date, record);
  }
  const holidaysByDate = new Map<string, Record<string, unknown>[]>();
  for (const record of holidayRecords) {
    const date = stringField(record, "date");
    if (!date) continue;
    const list = holidaysByDate.get(date) ?? [];
    list.push(record);
    holidaysByDate.set(date, list);
  }

  const entryOrderByDate = new Map(entryOrders.map((o) => [o.date, o.entries]));
  const days: RangeDay[] = dates.map((date) => ({
    date,
    day: dayFor(date, dayByDate.get(date), (holidaysByDate.get(date) ?? []).length > 0),
    holidays: holidaysByDate.get(date) ?? [],
    events: [],
    absences: [],
    entryOrder: entryOrderByDate.get(date) ?? [],
    dailyValues: [],
    dutyAssignments: [],
  }));
  const dayIndex = new Map(days.map((day, i) => [day.date, i]));
  const pushOn = (date: string, key: "events" | "absences", record: Record<string, unknown>) => {
    const i = dayIndex.get(date);
    if (i !== undefined) days[i]?.[key].push(record);
  };

  // Events: day and range precision are placed on their days;
  // month and undecided precision are that month's (or the
  // school year's) undecided events, kept apart (scenario 9).
  const undecidedByMonth = new Map<string | null, Record<string, unknown>[]>();
  for (const event of events) {
    const precision = stringField(event, "datePrecision");
    if (precision === "month" || precision === "undecided") {
      const startsOn = stringField(event, "startsOn");
      const month = precision === "month" && startsOn ? startsOn.slice(0, 7) : null;
      const list = undecidedByMonth.get(month) ?? [];
      list.push(event);
      undecidedByMonth.set(month, list);
      continue;
    }
    const span = eventDateSpan({
      datePrecision: (precision ?? "day") as DatePrecision,
      startsOn: stringField(event, "startsOn"),
      endsOn: stringField(event, "endsOn"),
    });
    if (!span) continue;
    const origin = movementOrigin(event, span.start);
    if (origin) pushOn(origin.date, "events", origin.record);
    for (const date of dates) {
      if (date >= span.start && date <= span.end) pushOn(date, "events", event);
    }
  }
  const undecided: RangeUndecided[] = [...undecidedByMonth.entries()]
    .sort(([a], [b]) => ((a ?? "9999") < (b ?? "9999") ? -1 : 1))
    .map(([month, monthEvents]) => ({ month, events: monthEvents }));

  for (const absence of absenceRecords) {
    const fromDate = stringField(absence, "fromDate");
    const toDate = stringField(absence, "toDate");
    if (!fromDate || !toDate) continue;
    const origin = movementOrigin(absence, fromDate);
    if (origin) pushOn(origin.date, "absences", origin.record);
    for (const date of dates) {
      if (date >= fromDate && date <= toDate) pushOn(date, "absences", absence);
    }
  }
  for (const value of dailyValues) {
    if (!allowedItemIds.has(value.itemDefinitionId)) continue;
    const i = dayIndex.get(value.date);
    if (i !== undefined) days[i]?.dailyValues.push(value);
  }
  for (const assignment of assignments) {
    const i = dayIndex.get(assignment.date);
    if (i !== undefined) days[i]?.dutyAssignments.push(assignment);
  }

  // Additional items for everything in the result, in two
  // queries. An absence the platform showed in its restricted
  // shape (no purpose field) contributes none — the platform's
  // judgment, read off the shape, exactly as getEventValues
  // does; an item the audience may not see contributes none
  // either.
  const absenceById = new Map<string, Record<string, unknown>>();
  for (const absence of absenceRecords) {
    const id = stringField(absence, "id");
    if (id) absenceById.set(id, absence);
  }
  const eventIds = events
    .map((event) => stringField(event, "id"))
    .filter((id): id is string => id !== null);
  const absenceIds = [...absenceById.keys()];
  const [eventValueRows, absenceValueRows] = await Promise.all([
    eventValuesStore.getEventValuesForSubjects(db, schoolId, "event", eventIds),
    eventValuesStore.getEventValuesForSubjects(db, schoolId, "absence", absenceIds),
  ]);
  const eventValues = [
    ...eventValueRows,
    ...absenceValueRows.filter((row) => {
      const absence = absenceById.get(row.subjectId);
      return absence !== undefined && "purpose" in absence;
    }),
  ].filter((row) => allowedItemIds.has(row.itemDefinitionId));

  // The saved order leaves this layer only for entries this
  // response actually carries (Issue #178 review): a family
  // audience's range holds no staff-only events and no absences,
  // so their ids must not ride along in the day's order either.
  // The staff range carries everything and keeps the full order.
  for (const day of days) {
    const present = new Set<string>();
    for (const event of day.events) {
      const id = stringField(event as Record<string, unknown>, "id");
      if (id) present.add(`event:${id}`);
    }
    for (const absence of day.absences) {
      const id = stringField(absence as Record<string, unknown>, "id");
      if (id) present.add(`absence:${id}`);
    }
    day.entryOrder = day.entryOrder.filter((ref) => present.has(`${ref.kind}:${ref.id}`));
  }

  return {
    view: { ...view, columns },
    from: input.from,
    to: input.to,
    days,
    undecided,
    eventValues,
    conflicts,
    dutyWarnings,
    monthNotes,
  };
}

/**
 * The range actions (Issue #33): getRange, the one call a month or
 * week table is drawn from, and getBootstrap, the definitions and
 * masters a screen starts with. Both are view.read (DESIGN-AUTH-
 * TENANCY 4.4).
 *
 * getRange bundles, per date, the platform's school calendar (days,
 * holidays, events, absences — read with the caller's cookie, the
 * view's audience named to the platform, so the platform applies
 * the audience filter and the absence privacy shaping itself) with
 * this database's daily values, duty assignments and additional
 * items. The bundle is computed per read and never stored (DESIGN
 * schedule 4.6). What the platform returns is passed through as-is
 * — the leave subdivision a reader may not see is absent because
 * the platform left it out, not because this layer removed it —
 * and this layer then applies the view's own filter (Issue #32's
 * pure functions): the columns and daily items the view's audience
 * may see, duties and absences only for a staff view. A staff
 * view's conflicts are derived by the same shared function
 * getDutyConflicts uses (Issue #69), reading the platform through
 * the same duty source; without that source a staff view's range
 * is refused with the same explicit error, never silently emptied.
 * Every date's
 * day is filled — the platform's record, or the default day
 * synthesized by dayFor for a date with no record. A platform
 * refusal (401 / 403) is relayed as-is, as in the event relay.
 */
export function createRangeActions(
  db: Db,
  platformClient: PlatformApiClient,
  dutyPlatform?: DutyPlatformSource,
) {
  return defineActions({
    getRange: scheduleAction("view.read", async ({ auth, request }): Promise<RangeResult> => {
      const input = getRangeInputSchema.parse(request);
      return computeRange(db, platformClient, dutyPlatform, auth.schoolId, input);
    }),

    // The one-day gantt (Issue #395): a day's events and who is
    // away, for the staff alone — view.read, and the platform's own
    // judgment of the caller on every read. The leave privacy
    // shaping is the platform's first; dayGanttEntries then drops a
    // leave's own words for every reader. Moved entries' old days
    // are not asked for: nobody is away on a day a trip has left.
    getDayGantt: scheduleAction("view.read", async ({ auth, request }): Promise<DayGanttResult> => {
      const { date, cookie } = getDayGanttInputSchema.parse(request);
      const range = `from=${date}&to=${date}`;
      const [dayRecords, holidayRecords, events, absences, templates] = await Promise.all([
        platformItems(platformClient, `${DAYS_PATH}?${range}`, cookie),
        platformItems(platformClient, `${HOLIDAYS_PATH}?${range}`, cookie),
        platformItems(platformClient, `${EVENTS_PATH}?${range}&audience=staff`, cookie),
        platformItems(platformClient, `${ABSENCES_PATH}?${range}`, cookie),
        templatesStore.getKindTemplates(db, auth.schoolId),
      ]);
      const recorded = dayRecords.find((record) => record["date"] === date);
      const holidays = holidayRecords.filter((record) => record["date"] === date);
      return {
        date,
        day: {
          dayType: dayTypeFor(date, recorded, holidays.length > 0),
          dayTypeLabel: recorded ? stringField(recorded, "dayTypeLabel") : null,
          dayScheduleId: recorded ? stringField(recorded, "dayScheduleId") : null,
        },
        holidays: holidays.map((record) => ({ name: stringField(record, "name") ?? "" })),
        ...dayGanttEntries(date, events, absences, templates),
      };
    }),

    // Saving one day's entry order (Issue #178) is a
    // day-to-day running change like the month notes, so it
    // takes daily.write (Admin and Editor); a Viewer never
    // reorders. The platform's records are not touched — the
    // order is display state of this product only. The save
    // merges into the stored sequence (mergeDayEntryOrder):
    // a family table's save cannot drop the positions of the
    // staff-only entries it never saw. The one exception is a
    // save that names `replace` (Issue #224): the undo of a
    // reorder, which must stand the day exactly as it stood
    // before — the merge could never take an order away. A
    // replacement names the `scope` of the view its step was
    // taken in (Issue #224 re-review) and rewrites only the
    // scoped entries' slots, so an undo in a family table
    // restores its own view's order and still keeps the
    // unseen entries' positions; the input schema refuses a
    // replacement that names no scope, so the whole-day
    // replacement below stands only as the store's own
    // fallback, unreachable through this action.
    setDayEntryOrder: scheduleAction("daily.write", async ({ auth, request }) => {
      const input = setDayEntryOrderInputSchema.parse(request);
      if (input.replace && input.scope) {
        await entryOrderStore.replaceScopedDayEntryOrder(
          db,
          auth.schoolId,
          input.date,
          input.entries,
          input.scope,
        );
      } else if (input.replace) {
        await entryOrderStore.replaceDayEntryOrder(db, auth.schoolId, input.date, input.entries);
      } else {
        await entryOrderStore.mergeDayEntryOrder(db, auth.schoolId, input.date, input.entries);
      }
      return { saved: true };
    }),

    getBootstrap: scheduleAction("view.read", async ({ auth, request }) => {
      const input = getBootstrapInputSchema.parse(request);
      // Issue #159: a school with no item definitions and no
      // views at all receives its type's standard setup before
      // the bootstrap answers (Issue #157 判断1: automatic, no
      // initialized marker). Best effort — see standardSetup.ts.
      await maybeAutoApplyStandardSetup(db, platformClient, auth, input.cookie);
      // Issue #251: a school's badge definitions are seeded
      // with the first words （確認・重要！) the first time the
      // bootstrap reads them, so every school — set up before
      // this Issue or after — starts with the two. The seeding
      // runs once per school (the settings row carries the
      // marker), and an admin who deleted every badge on
      // purpose never has them put back.
      await definitionsStore.ensureBadgeSeeds(db, auth.schoolId);
      const [
        me,
        staff,
        grades,
        dayPatterns,
        leaveSlots,
        roles,
        roleAssignments,
        subdivisions,
        views,
        definitionSet,
        kindTemplates,
        dutyDefinitions,
        earliestDate,
      ] = await Promise.all([
        unwrapPlatformResult(await platformClient.getJson(ME_PATH, input.cookie)),
        platformItems(platformClient, `${MASTERS_PATH}/staff`, input.cookie),
        platformItems(platformClient, `${MASTERS_PATH}/grades`, input.cookie),
        platformItems(platformClient, `${MASTERS_PATH}/day-patterns`, input.cookie),
        // The school's leave slots (Issue #202): the platform
        // master the leave input's 区分 step offers by, read like
        // the other masters. Every staff reader may read the
        // marks and times; the client shows the names only where
        // the classification itself may be seen.
        platformItems(platformClient, `${MASTERS_PATH}/leave-slots`, input.cookie),
        // The school's roles and their assignments (Issue #204):
        // the platform masters the staff-movement input offers
        // beside the staff names, read like the other masters.
        platformItems(platformClient, `${MASTERS_PATH}/roles`, input.cookie),
        platformItems(platformClient, `${MASTERS_PATH}/role-assignments`, input.cookie),
        // The school's absence subdivisions (the leave step of the
        // quick-entry popover, DESIGN schedule 6.5): the platform
        // owns them (Issue #25), so they are read like the masters.
        platformItems(platformClient, SUBDIVISIONS_PATH, input.cookie),
        viewsStore.getViews(db, auth.schoolId),
        definitionsStore.getDefinitionSet(db, auth.schoolId),
        templatesStore.getKindTemplates(db, auth.schoolId),
        // The duty definitions (with their rotation rules) name
        // the table's duty columns and drive the duty panel
        // (Issue #38). They are this database's own rows, read
        // like the views and item definitions; duties belong to
        // staff screens, and getBootstrap serves staff only
        // (view.read, DESIGN-AUTH-TENANCY 4.5).
        dutiesStore.getDutyDefinitions(db, auth.schoolId),
        // The platform's oldest dated record, for the year
        // list's lower end (see firstSchoolYear below): read
        // alongside the rest — it never fails the bootstrap
        // (platformEarliestDate reads a failed read as none).
        platformEarliestDate(platformClient, input.cookie),
      ]);
      const school = (me as { school?: { name?: unknown } } | null)?.school;
      // The header's session area (Issue #131): the signed-in
      // person's name and the schools they may switch to, both
      // read from the platform's /auth/me the bootstrap already
      // fetches — the screens keep talking only to this server
      // (DESIGN-INTEGRATION 10, implementation 1).
      const meUser = (me as { user?: { name?: unknown } } | null)?.user;
      const meSchools = (me as { schools?: unknown } | null)?.schools;
      const schools = (Array.isArray(meSchools) ? meSchools : [])
        .filter(
          (s): s is { schoolId: string; name: string; slug: unknown } =>
            typeof s === "object" &&
            s !== null &&
            typeof (s as { schoolId?: unknown }).schoolId === "string" &&
            typeof (s as { name?: unknown }).name === "string",
        )
        .map((s) => ({
          schoolId: s.schoolId,
          name: s.name,
          slug: typeof s.slug === "string" ? s.slug : null,
        }));
      // The platform's /me carries the person's per-product roles
      // (Issue #130): Admin in either product makes them a school
      // administrator, the same judgment the platform's members
      // API makes. The header offers the administration link only
      // then; the platform checks again on every members call.
      const meRoles = (me as { roles?: unknown } | null)?.roles;
      const isSchoolAdmin =
        Array.isArray(meRoles) &&
        meRoles.some(
          (entry) =>
            entry !== null &&
            typeof entry === "object" &&
            (entry as { role?: unknown }).role === "Admin",
        );
      const permissions = Object.entries(schedulePermissions)
        .filter(([, roles]) => (roles as readonly string[]).includes(auth.role))
        .map(([name]) => name);
      return {
        school: {
          id: auth.schoolId,
          name: typeof school?.name === "string" ? school.name : null,
        },
        user: { name: typeof meUser?.name === "string" ? meUser.name : null },
        schools,
        userId: auth.userId,
        teacherId: auth.teacherId,
        role: auth.role,
        isSchoolAdmin,
        // An operator's entry (Issue #417), from the context the
        // platform answered: the screens show it at all times.
        operatorEntry: auth.operatorEntry === true,
        permissions,
        // The standard 職員用月表 opens first (Issue #159): the
        // store orders views by name, so the bootstrap puts the
        // opening view ahead of the rest, keeping their order.
        views: [
          ...views.filter((v) => v.name === STANDARD_OPENING_VIEW_NAME),
          ...views.filter((v) => v.name !== STANDARD_OPENING_VIEW_NAME),
        ],
        itemDefinitions: definitionSet.itemDefinitions,
        targetGroups: definitionSet.targetGroups,
        kindTemplates,
        dutyDefinitions,
        // The quick-entry popover's raw materials (Issue #36): the
        // school's registered places for the location step, the
        // platform's subdivision definitions for the leave step,
        // and the school's default input behaviour (DESIGN
        // schedule 6.5: popover or modal, school_settings since
        // Issue #27 — a school with no settings row yet takes the
        // schema's default, the popover).
        locations: definitionSet.locations,
        // The school's badge definitions (Issue #251): the
        // tables resolve an entry's badge id against these, and
        // the input screens offer them.
        badges: definitionSet.badges,
        absenceSubdivisions: subdivisions,
        leaveSlots,
        roles,
        roleAssignments,
        inputOpener: definitionSet.settings?.inputOpener ?? "popover",
        // How an entry covering several days stands in the
        // tables (Issue #267): the school's choice, or 案C for a
        // school with no settings row yet.
        spanStyle: parseSpanStyle(definitionSet.settings?.spanStyle),
        // How a title's leading 【名前】 is drawn (Issue #317):
        // the school's choice, or the rounded box for a school
        // with no settings row yet.
        nameMarkStyle: parseNameMarkStyle(definitionSet.settings?.nameMarkStyle),
        masters: { staff, grades, dayPatterns },
        // The oldest school year with a dated record anywhere
        // (Issue #252 論点3): the year list in the period move
        // starts there. This product's own tables are half of
        // it; the platform's events and absences count too
        // (ODN's decision on the Issue #252 review, 2026-12-17:
        // 「(a) 行事・不在も含めて最も古い年度から出す
        // （決定どおりに直す）」), and the platform answers
        // their oldest date through /calendar/earliest. Read
        // after the standard setup's automatic application, so
        // a fresh school's answer is its own (empty) one.
        firstSchoolYear: await getFirstSchoolYear(db, auth.schoolId, earliestDate),
      };
    }),
  });
}
