import { movementOrigin, entryMarks, removeDutyChange } from "@school-manage/calendar-types";
import {
  MAX_LINKS_PER_ENTRY,
  linkUrlOf,
  isGradeLunch,
  audienceColumns,
  canDecideEntryRequest,
  canViewEntryRequest,
  canViewLeaveRequestPrivate,
  isLeaveRequest,
  withoutLeavePrivateFields,
  audienceItems,
  datesInRange,
  dayGanttEntries,
  isVisibleTo,
  standardViewsFor,
  summarizeRange,
  viewAudienceRank,
  weekdayOf,
  type Audience,
  type DayType,
  type EntryRequestReader,
  type RequestVisibility,
  type StandardViewDef,
  type Visibility,
} from "@school-manage/calendar-types";
import {
  ApiError,
  UnauthorizedError,
  type PublicApi,
  type RelaySaveResult,
  type ScheduleApi,
} from "./api";
import {
  absenceDisplayEntries,
  calendarWeeks,
  columnLabel,
  dailyCellText,
  dayAttributeText,
  dayMark,
  dutyCellLines,
  eventTimeText,
  eventTitle,
  monthEndOf,
  showEventTimeOf,
  showWeekdayOf,
  weekendColorOf,
  provisionalLineText,
  provisionalTemplateOf,
  publicationPeriodOf,
  schoolYearMonths,
  schoolYearOf,
  weekdayLabel,
  weekStartOf,
} from "./lib";
import { splitEntryTime } from "./cellText";
import { columnStandsVertical } from "./columnWidth";
import type {
  AbsenceSubdivisionData,
  AttachmentData,
  BadgeDefinitionData,
  BootstrapData,
  DailyValueData,
  DefinitionSetData,
  DutyAssignmentData,
  DutyChangeData,
  DutyConflictData,
  DutyPeriodData,
  EntryRequestData,
  EventValueData,
  ItemDefinitionData,
  LocationData,
  MastersData,
  PrintSettingsData,
  PublicationData,
  PublicationDayChangeData,
  PublicationDiffData,
  PublicBootstrapData,
  PublicRangeData,
  PublicViewTokenData,
  RangeData,
  RangeDayData,
  SchoolSettingsData,
  SummaryData,
  ViewDefinitionData,
  ViewMonthNoteData,
  TaskData,
} from "./types";

/**
 * The development adapter for the screens (Issue #34): a
 * ScheduleApi that answers from fixture data instead of the server,
 * so the screens can be started, checked and screenshotted before
 * the platform and this server are wired together in an environment
 * (the same role the platform-client's dev auth adapter plays for
 * the server, DESIGN-AUTH-TENANCY 5). It is used only when a
 * development build is opened with `?dev=1`, or the page was built
 * with VITE_SCHEDULE_DEV_ADAPTER=1; production code paths never
 * touch it.
 *
 * The fixture is the elementary-with-bus preset (DESIGN schedule
 * 5.1, schedule/src/definitions/presets.ts `elementary_bus`): the
 * same item definitions, target groups and options, plus sample
 * values for November 2026 — events, lunch, per-grade dismissal
 * times (grouped on screen by Issue #32's pure function), bus
 * times, a duty rotation, one national holiday on a weekday, and
 * undecided events. The shapes are exactly the server actions'
 * result shapes (src/types.ts).
 *
 * Issue #35: the adapter is stateful — each createDevApi() keeps
 * its own events, absences and daily values in memory, and the
 * write actions change them, so the cell editors can be exercised
 * by hand and in tests exactly as against the real server (a saved
 * write is what the next getRange shows). The bootstrap carries
 * the shipped default kind templates and an Admin's permissions.
 * Since Issue #38 the duty side is stateful, like the real
 * server: assignments, changes and waivers live in the adapter
 * instance, the panel's operations rewrite them, and the
 * conflicts getRange returns are derived from them — so applying
 * a substitute in the panel clears the table's warning mark here
 * exactly as it does against the server. Two fixture absences
 * overlap the rotation: a confirmed business trip on 2026-11-12
 * (鈴木先生) and a tentative leave on 2026-11-16 (田中先生).
 */

const GRADES = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `grade-${n}`, name: `${n}年` }));
const STAFF = [
  { id: "teacher-1", name: "田中先生" },
  { id: "teacher-2", name: "佐藤先生" },
  { id: "teacher-3", name: "鈴木先生" },
];

const item = (
  id: string,
  key: string,
  name: string,
  valueType: string,
  sort: number,
  extra: Partial<BootstrapData["itemDefinitions"][number]> = {},
): BootstrapData["itemDefinitions"][number] => ({
  id,
  key,
  name,
  valueType,
  targetGroupId: null,
  targetPlatformAxis: null,
  granularity: "day",
  defaultVisibility: "family",
  sort,
  options: [],
  ...extra,
});

const yesNo = (itemKey: string) => [
  { id: `opt-${itemKey}-yes`, code: "yes", label: "○", sort: 1 },
  { id: `opt-${itemKey}-no`, code: "no", label: "×", sort: 2 },
];

/** The club symbols of the junior-high preset
 *  (schedule/src/definitions/presets.ts clubOptions). */
const clubOptions = (itemKey: string) => [
  { id: `opt-${itemKey}-practice`, code: "practice", label: "練", sort: 1 },
  { id: `opt-${itemKey}-off`, code: "off", label: "休", sort: 2 },
  { id: `opt-${itemKey}-tournament`, code: "tournament", label: "大", sort: 3 },
  { id: `opt-${itemKey}-morning`, code: "morning", label: "前", sort: 4 },
  { id: `opt-${itemKey}-afternoon`, code: "afternoon", label: "後", sort: 5 },
  { id: `opt-${itemKey}-meeting`, code: "meeting", label: "ミ", sort: 6 },
];

const CLUB_TARGETS = [
  { id: "tgt-club-baseball", targetGroupId: "tg-club", code: null, name: "野球部", sort: 1 },
  { id: "tgt-club-soccer", targetGroupId: "tg-club", code: null, name: "サッカー部", sort: 2 },
  { id: "tgt-club-brass", targetGroupId: "tg-club", code: null, name: "吹奏楽部", sort: 3 },
];

export const DEV_BOOTSTRAP: BootstrapData = {
  school: { id: "dev-school", name: "開発用小学校" },
  // The school's badge words (Issue #251): the two shipped
  // defaults, as a fresh school's first read seeds them.
  badges: [
    { id: "badge-confirm", label: "確認", color: "blue", sort: 1 },
    { id: "badge-important", label: "重要！", color: "red", sort: 2 },
  ],
  // The header's session area (Issue #131): one fixture person,
  // signed in at the one fixture school — a single school, so the
  // header offers no school switch here.
  user: { name: "田中先生" },
  schools: [{ schoolId: "dev-school", name: "開発用小学校", slug: "dev-school" }],
  userId: "dev-user",
  teacherId: "teacher-1",
  role: "Admin",
  isSchoolAdmin: true,
  permissions: [
    "view.read",
    "daily.write",
    "event.write",
    "duty.write",
    "definition.write",
    "publish",
    "view.layout",
    "master.write",
  ],
  views: [], // filled below (needs the column helper)
  itemDefinitions: [
    item("item-events", "events", "行事", "event_list", 1),
    // Lunch and dismissal carry the preset's family reach in
    // this school, as every shipped item now does (Issue #163):
    // the family month tables below show them as they are.
    item("item-lunch", "lunch", "給食", "symbol", 2, {
      targetPlatformAxis: "grade",
      defaultVisibility: "family",
      // Aggregatable, as in the shipped preset: the ○ counts as
      // a lunch day, the × does not (Issue #47's summary).
      isAggregatable: true,
      options: [
        { id: "opt-lunch-yes", code: "yes", label: "○", sort: 1, countsAs: { lunch_day: true } },
        { id: "opt-lunch-no", code: "no", label: "×", sort: 2, countsAs: { lunch_day: false } },
      ],
    }),
    item("item-dismissal", "dismissal", "下校時刻", "time", 3, {
      targetPlatformAxis: "grade",
      defaultVisibility: "family",
    }),
    item("item-bus", "bus", "スクールバス", "time", 4, { targetGroupId: "tg-bus-route" }),
    item("item-cleaning", "cleaning", "清掃", "symbol", 5, {
      defaultVisibility: "staff_only",
      options: yesNo("cleaning"),
    }),
    item("item-staff-movement", "staff_movement", "職員動静", "event_list", 7, {
      defaultVisibility: "staff_only",
    }),
    item("item-deadline", "deadline", "〆切", "event_list", 8, {
      defaultVisibility: "staff_only",
    }),
    // The leave column (Issue #217): the standard views place it
    // right of 職員動静, as the shipped standard setup does.
    item("item-leave", "leave", "休暇", "event_list", 9, {
      defaultVisibility: "staff_only",
    }),
    // The junior-high preset's per-club item (Issue #45): the
    // dev school runs a club programme alongside the bus
    // preset, so the transposed club table has its axis and
    // item from the start, as the other layouts' views do.
    item("item-club-activity", "club_activity", "部活動（部別）", "symbol", 10, {
      targetGroupId: "tg-club",
      defaultVisibility: "staff_only",
      options: clubOptions("club-activity"),
    }),
  ],
  targetGroups: [
    {
      id: "tg-bus-route",
      key: "bus_route",
      name: "スクールバス便",
      sort: 1,
      targets: [1, 2, 3, 4].map((n) => ({
        id: `tgt-bus-${n}`,
        targetGroupId: "tg-bus-route",
        code: String(n),
        name: `${["①", "②", "③", "④"][n - 1]}便`,
        sort: n,
      })),
    },
    {
      id: "tg-club",
      key: "club",
      name: "部活動",
      sort: 2,
      targets: CLUB_TARGETS,
    },
  ],
  // The shipped defaults of schedule/src/events/templates.ts.
  kindTemplates: [
    {
      id: "tpl-event",
      key: "event",
      name: "行事",
      subjectKind: "event",
      kindCode: "event",
      personLabel: "担当者",
      displaySource: "title",
      steps: [{ kind: "person" }, { kind: "location" }, { kind: "time" }],
      itemDefinitionIds: [],
      sort: 1,
    },
    {
      id: "tpl-business-trip",
      key: "business_trip",
      name: "出張",
      subjectKind: "absence",
      kindCode: "business_trip",
      personLabel: "出張者",
      displaySource: "person_title",
      steps: [{ kind: "person" }, { kind: "purpose" }, { kind: "location" }, { kind: "time" }],
      itemDefinitionIds: [],
      sort: 2,
    },
    {
      id: "tpl-deadline",
      key: "deadline",
      name: "〆切",
      subjectKind: "event",
      kindCode: "deadline",
      personLabel: "担当者",
      displaySource: "title",
      steps: [{ kind: "person" }, { kind: "item", itemDefinitionId: null }, { kind: "time" }],
      itemDefinitionIds: [],
      sort: 3,
    },
    {
      id: "tpl-leave",
      key: "leave",
      name: "休暇",
      subjectKind: "absence",
      kindCode: "leave",
      personLabel: "取得者",
      displaySource: "person",
      steps: [{ kind: "person" }, { kind: "subdivision" }, { kind: "time" }],
      itemDefinitionIds: [],
      sort: 4,
    },
  ],
  dutyDefinitions: [
    {
      id: "duty-day",
      name: "日番",
      granularity: "day",
      applicablePeriod: "all_year",
      applicableStartsOn: null,
      applicableEndsOn: null,
      targetGroupId: null,
      sort: 1,
      isActive: true,
      rotation: { personIds: STAFF.map((s) => s.id), changeWeekdays: null },
      periods: [],
    },
  ],
  // The quick-entry popover's raw materials (Issue #36): a few
  // registered places, the platform's shipped leave subdivisions
  // (packages/calendar-types defaultLeaveSubdivisions), and the
  // default input behaviour — the popover.
  locations: [
    { id: "loc-gym", name: "体育館", kind: null, sort: 1, isActive: true },
    { id: "loc-music", name: "音楽室", kind: null, sort: 2, isActive: true },
    { id: "loc-field", name: "運動場", kind: null, sort: 3, isActive: true },
  ],
  // The shipped defaults carry the platform's apply-defaults
  // order (Issue #91): 年休・特休・夏特・病休・看護・振休・
  // 職専免・その他, in steps of ten.
  absenceSubdivisions: [
    ["annual", "年休", 10],
    ["special", "特休", 20],
    ["summer_special", "夏特", 30],
    ["sick", "病休", 40],
    ["nursing", "看護", 50],
    ["compensatory", "振休", 60],
    ["duty_exempt", "職専免", 70],
    ["other", "その他", 80],
  ].map(([key, label, sort]) => ({
    id: `subdiv-leave-${key}`,
    code: "leave",
    key: key as string,
    label: label as string,
    sort: sort as number,
    // The shipped defaults start hidden, as on the platform
    // (Issue #203).
    visibleToStaff: false,
    revision: 1,
  })),
  // The leave slots (Issue #202): a development fixture in the
  // shape of one municipality's divisions — ①②③ on class days,
  // ④⑤ on long vacations, all under 年休 — so the 区分 input
  // and the settings screen have something to show. A real
  // school starts with none and registers its own.
  leaveSlots: [
    {
      id: "slot-1",
      name: "年休①",
      mark: "①",
      startsAt: "08:10",
      endsAt: "12:55",
      dayTypes: ["class_day"],
      subdivisionKeys: ["annual"],
      sortOrder: 10,
      active: true,
      revision: 1,
    },
    {
      id: "slot-2",
      name: "年休②",
      mark: "②",
      startsAt: "13:25",
      endsAt: "16:00",
      dayTypes: ["class_day"],
      subdivisionKeys: ["annual"],
      sortOrder: 20,
      active: true,
      revision: 1,
    },
    {
      id: "slot-3",
      name: "年休③",
      mark: "③",
      startsAt: "16:15",
      endsAt: "16:40",
      dayTypes: ["class_day"],
      subdivisionKeys: ["annual"],
      sortOrder: 30,
      active: true,
      revision: 1,
    },
    {
      id: "slot-4",
      name: "年休④",
      mark: "④",
      startsAt: "08:10",
      endsAt: "12:10",
      dayTypes: ["long_vacation"],
      subdivisionKeys: ["annual"],
      sortOrder: 40,
      active: true,
      revision: 1,
    },
    {
      id: "slot-5",
      name: "年休⑤",
      mark: "⑤",
      startsAt: "12:55",
      endsAt: "16:40",
      dayTypes: ["long_vacation"],
      subdivisionKeys: ["annual"],
      sortOrder: 50,
      active: true,
      revision: 1,
    },
  ],
  // The roles and their assignments (Issue #204): a development
  // fixture so the role input, the gathered group line and the
  // settings screen have something to show — 教務主任 held by
  // 田中先生， 学年主任 held by 佐藤先生 and 鈴木先生 (two
  // holders, so the participant choice starts unchecked).
  roles: [
    { id: "role-1", name: "教務主任", shortName: "教務", sortOrder: 10, active: true, revision: 1 },
    { id: "role-2", name: "学年主任", shortName: "学年", sortOrder: 20, active: true, revision: 1 },
  ],
  roleAssignments: [
    {
      id: "ra-1",
      roleId: "role-1",
      staffId: "teacher-1",
      fromDate: "2026-04-01",
      toDate: null,
      revision: 1,
    },
    {
      id: "ra-2",
      roleId: "role-2",
      staffId: "teacher-2",
      fromDate: "2026-04-01",
      toDate: null,
      revision: 1,
    },
    {
      id: "ra-3",
      roleId: "role-2",
      staffId: "teacher-3",
      fromDate: "2026-04-01",
      toDate: null,
      revision: 1,
    },
  ],
  inputOpener: "popover",
  // The dev school's dated records begin in the 2026 school
  // year (Issue #252 論点3).
  firstSchoolYear: 2026,
  masters: {
    staff: STAFF,
    grades: GRADES,
    dayPatterns: [
      {
        id: "pattern-a",
        code: "A",
        name: "A日課",
        // The pattern's lesson periods, in the platform record's
        // shape: the detail modal's 時限指定 offers them
        // (Issue #37).
        periods: [
          { period: 1, label: "1限", startsAt: "08:50", endsAt: "09:40" },
          { period: 2, label: "2限", startsAt: "09:50", endsAt: "10:40" },
          { period: 3, label: "3限", startsAt: "10:50", endsAt: "11:40" },
          { period: 4, label: "4限", startsAt: "11:50", endsAt: "12:40" },
          { period: 5, label: "5限", startsAt: "13:30", endsAt: "14:20" },
          { period: 6, label: "6限", startsAt: "14:30", endsAt: "15:20" },
        ],
      },
    ],
  },
};

const col = (
  id: string,
  viewDefinitionId: string,
  sourceKind: "event_category" | "daily_item" | "duty" | "day_attribute",
  sort: number,
  extra: Partial<ViewDefinitionData["columns"][number]> = {},
): ViewDefinitionData["columns"][number] => ({
  id,
  viewDefinitionId,
  sourceKind,
  itemDefinitionId: null,
  dutyDefinitionId: null,
  targetGroupId: null,
  groupSameValues: true,
  verticalWriting: false,
  lineBreakParts: false,
  widthHint: null,
  sort,
  ...extra,
});

/**
 * Builds one fixture view from the shared standard-setup
 * definition (Issue #159): the definition names items by key,
 * and the fixture's item ids are the preset's (`item-<key>`,
 * hyphens for underscores), the duty is the standard duty-day.
 */
const standardView = (def: StandardViewDef): ViewDefinitionData => ({
  id: def.id,
  name: def.name,
  layout: def.layout,
  layoutParams: def.layoutParams ?? null,
  audience: def.audience,
  periodScope: def.periodScope,
  printSettings: null,
  isArchived: false,
  columns: def.columns.map((column) =>
    col(
      `${def.id}-${column.sourceKind === "daily_item" ? column.itemKey : column.sourceKind === "duty" ? "duty" : "events"}`,
      def.id,
      column.sourceKind,
      column.sort,
      column.sourceKind === "daily_item"
        ? {
            itemDefinitionId: `item-${(column.itemKey ?? "").replaceAll("_", "-")}`,
            ...(column.targetGroupKey
              ? { targetGroupId: `tg-${column.targetGroupKey.replaceAll("_", "-")}` }
              : {}),
          }
        : column.sourceKind === "duty"
          ? { dutyDefinitionId: "duty-day" }
          : {},
    ),
  ),
});

const staffColumns = (viewId: string): ViewDefinitionData["columns"] => {
  const monthStaff = standardViewsFor("elementary").find((v) => v.id === "view-month-staff");
  if (!monthStaff) return [];
  return standardView(monthStaff).columns.map((column) => ({
    ...column,
    id: column.id.replace("view-month-staff", viewId),
    viewDefinitionId: viewId,
  }));
};

DEV_BOOTSTRAP.views = [
  // The standard views come from the shared standard-setup
  // definition (Issue #159): this fixture is an elementary
  // school, so its default views are the elementary standard
  // set, built by standardView below — never a second copy.
  ...standardViewsFor("elementary").map(standardView),
  // Demo extras beyond the standard set: the timeline views
  // (Issue #44) and the club table (Issue #45) stay available
  // in the fixture so their screens can be exercised by hand.
  {
    // The L5 week timeline (Issue #44): the clock axis with its
    // default range (7:00–19:00, 30-minute step). The columns
    // name what the timeline's band input creates and reads —
    // events, with lunch kept for the day detail's sake.
    id: "view-timeline-staff",
    name: "職員用タイムライン",
    layout: "week_timeline",
    layoutParams: null,
    audience: "staff",
    periodScope: "week",
    printSettings: null,
    isArchived: false,
    columns: [
      col("view-timeline-staff-events", "view-timeline-staff", "event_category", 1),
      col("view-timeline-staff-lunch", "view-timeline-staff", "daily_item", 2, {
        itemDefinitionId: "item-lunch",
      }),
    ],
  },
  {
    // The timeline's period axis （時限軸モード）: the same view
    // with layoutParams.axis = "period" — the rows become the
    // day patterns' periods instead of clock hours.
    id: "view-timeline-period",
    name: "職員用タイムライン（時限）",
    layout: "week_timeline",
    layoutParams: { axis: "period" },
    audience: "staff",
    periodScope: "week",
    printSettings: null,
    isArchived: false,
    columns: [
      col("view-timeline-period-events", "view-timeline-period", "event_category", 1),
      col("view-timeline-period-lunch", "view-timeline-period", "daily_item", 2, {
        itemDefinitionId: "item-lunch",
      }),
    ],
  },
  {
    // The transposed table (Issue #45; DESIGN schedule 5.2
    // scenario 5): rows are the clubs, columns the month's
    // days, cells each club's 部活動（部別） value. The scope
    // is the month, as the club tables are kept.
    id: "view-club-staff",
    name: "部活動表",
    layout: "transposed",
    layoutParams: null,
    audience: "staff",
    periodScope: "month",
    printSettings: null,
    isArchived: false,
    columns: [
      col("view-club-staff-club", "view-club-staff", "daily_item", 1, {
        itemDefinitionId: "item-club-activity",
        targetGroupId: "tg-club",
      }),
    ],
  },
];

const HOLIDAYS: Record<string, string> = {
  "2026-11-03": "文化の日",
  "2026-11-23": "勤労感謝の日",
};

const EVENTS: Record<string, string[]> = {
  "2026-11-06": ["授業参観"],
  "2026-11-12": ["マラソン大会"],
  "2026-11-18": ["避難訓練"],
  "2026-11-25": ["音楽発表会"],
  "2026-11-30": ["委員会活動"],
};

/** The timed fixture events (Issue #44): what the week timeline
 *  draws as blocks — two overlapping pairs (so the lanes show),
 *  one periods-timed event (so the period axis has a native
 *  entry), and one all-day event for the band, in the weeks of
 *  November 9 and November 16, 2026. */
const TIMED_EVENTS: { date: string; title: string; time: unknown }[] = [
  {
    date: "2026-11-10",
    title: "研究授業",
    time: { kind: "clock", startsAt: "09:00", endsAt: "10:30" },
  },
  {
    date: "2026-11-10",
    title: "学年会議",
    time: { kind: "clock", startsAt: "10:00", endsAt: "11:00" },
  },

  {
    date: "2026-11-11",
    title: "クラブ活動",
    time: { kind: "clock", startsAt: "13:30", endsAt: "14:20" },
  },
  {
    date: "2026-11-12",
    title: "遠足",
    time: { kind: "all_day" },
  },
  {
    date: "2026-11-16",
    title: "朝会",
    time: { kind: "clock", startsAt: "08:30", endsAt: "08:50" },
  },
  {
    date: "2026-11-16",
    title: "打ち合わせ",
    time: { kind: "clock", startsAt: "08:40", endsAt: "09:30" },
  },
  {
    date: "2026-11-16",
    title: "職員会議",
    time: { kind: "clock", startsAt: "15:30", endsAt: "16:30" },
  },
  {
    date: "2026-11-17",
    title: "総合学習発表",
    time: { kind: "periods", from: 2, to: 3 },
  },
];

/** The fixture absences (platform-shaped records): who is away,
 *  when, and whether the absence is confirmed yet. They overlap
 *  the rotation on purpose — see the file header. */
const ABSENCES = [
  {
    id: "abs-trip-1112",
    staffId: "teacher-3",
    kind: "business_trip",
    fromDate: "2026-11-12",
    toDate: "2026-11-12",
    certainty: "confirmed",
  },
  {
    id: "abs-leave-1116",
    staffId: "teacher-1",
    kind: "leave",
    fromDate: "2026-11-16",
    toDate: "2026-11-16",
    certainty: "tentative",
  },
];

function isClassDay(date: string): boolean {
  const weekday = weekdayOf(date);
  return weekday !== "sat" && weekday !== "sun" && !HOLIDAYS[date];
}

/** The rotation's holder for a date: a stable per-date rule (the
 *  roster in order, one step per day from 2026-11-01), so the
 *  same date names the same teacher whatever range is asked. */
function rotationHolder(date: string): string {
  const days = Math.round((Date.parse(date) - Date.parse("2026-11-01")) / 86_400_000);
  const index = ((days % STAFF.length) + STAFF.length) % STAFF.length;
  return (STAFF[index] as (typeof STAFF)[number]).id;
}

let valueSeq = 0;
function value(
  partial: Partial<DailyValueData> & { date: string; itemDefinitionId: string },
): DailyValueData {
  valueSeq += 1;
  return {
    id: `dv-${valueSeq}`,
    targetId: null,
    targetRef: null,
    slot: "all_day",
    valueText: null,
    valueTime: null,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: null,
    valuePersonId: null,
    textColor: null,
    bold: false,
    badgeId: null,
    ...partial,
  };
}

/** One fixture event as a full platform record (the writes of
 *  Issue #35 need the revision to offer re-edit and delete). */
function fixtureEvent(
  date: string,
  title: string,
  i: number,
  time: unknown = null,
  visibility: string = "family",
): Record<string, unknown> {
  return {
    schoolId: "dev-school",
    id: `ev-${date}-${i}`,
    updatedBy: "dev-user",
    updatedVia: "schedule",
    kind: "event",
    kindLabel: null,
    title,
    datePrecision: "day",
    startsOn: date,
    endsOn: date,
    time,
    locationId: null,
    locationText: null,
    purpose: null,
    description: null,
    // The entry's text style (Issue #250): the platform's shapes
    // always carry the two keys, so the fixtures do too — a
    // record without them reads as one whose style its reader
    // may not see (a hidden leave's restricted shape).
    textColor: null,
    bold: false,
    badgeId: null,
    certainty: "confirmed",
    // The seeded events are whole-school events, written with
    // family reach: the family month tables' 行事 column is
    // filled from them. The timed fixtures below name their own
    // reach (family as well): they are the staff timeline's
    // material.
    visibility,
    targets: [],
    impacts: [],
    assignees: [],
    revision: 1,
    // The confirmation record the platform keeps (Issue #85), so
    // the detail modal shows its 確定 line here as in production.
    createdBy: "dev-user",
    confirmedBy: "dev-user",
    confirmedAt: "2026-11-01T09:00:00.000Z",
  };
}

/** The fixture absences: one leave (shown holder-led, 6.3.1) and
 *  one business trip with its purpose. */
function fixtureAbsences(): Record<string, unknown>[] {
  const base = {
    schoolId: "dev-school",
    updatedBy: "dev-user",
    updatedVia: "schedule",
    time: { kind: "all_day" },
    certainty: "confirmed",
    roleId: null,
    groupId: null,
    note: null,
    location: null,
    // The text style (Issue #250), carried as the platform's
    // shapes carry it — see fixtureEvent. The badge rides with
    // it (Issue #251).
    textColor: null,
    bold: false,
    badgeId: null,
    revision: 1,
    createdBy: "dev-user",
    confirmedBy: "dev-user",
    confirmedAt: null,
  };
  return [
    {
      ...base,
      id: "abs-1",
      staffId: "teacher-2",
      fromDate: "2026-11-13",
      toDate: "2026-11-13",
      kind: "leave",
      purpose: null,
      // The stored key; the cell line resolves it to the school's
      // word （年休） through the bootstrap's subdivisions.
      subdivisionKey: "annual",
    },
    {
      ...base,
      id: "abs-2",
      staffId: "teacher-1",
      fromDate: "2026-11-20",
      toDate: "2026-11-20",
      kind: "business_trip",
      purpose: "県教研大会",
      subdivisionKey: null,
    },
    {
      // A tentative trip, so the confirmation queue (Issue #39)
      // has an absence to show next to the provisional events.
      ...base,
      id: "abs-3",
      staffId: "teacher-3",
      fromDate: "2026-11-24",
      toDate: "2026-11-24",
      kind: "business_trip",
      purpose: "市教研研修会",
      subdivisionKey: null,
      certainty: "tentative",
      confirmedBy: null,
    },
    {
      // A part-day leave with clock times (Issue #44): the week
      // timeline draws it as a timed block, not in the band.
      ...base,
      id: "abs-4",
      staffId: "teacher-2",
      fromDate: "2026-11-17",
      toDate: "2026-11-17",
      kind: "leave",
      purpose: null,
      subdivisionKey: "annual",
      time: { kind: "clock", startsAt: "10:00", endsAt: "11:00" },
    },
    {
      // 田中先生's tentative leave on 2026-11-16 — the same
      // leave the rotation fixture (ABSENCES above) pits
      // against that day's duty. The day's three timed events
      // fill the calendar grid's cell cap, so this leave is
      // the entry the screen counts as 他1件 — and the one a
      // calendar publication must print (Issue #49).
      ...base,
      id: "abs-5",
      staffId: "teacher-1",
      fromDate: "2026-11-16",
      toDate: "2026-11-16",
      kind: "leave",
      purpose: null,
      subdivisionKey: "annual",
      certainty: "tentative",
      confirmedBy: null,
    },
    {
      // A trip over several days (Issue #267): the 職員動静
      // column draws it across its days, as the school chose.
      ...base,
      id: "abs-span-1",
      staffId: "teacher-2",
      fromDate: "2026-11-04",
      toDate: "2026-11-06",
      kind: "business_trip",
      purpose: "県外視察",
      subdivisionKey: null,
    },
  ];
}

/** Events over several days (Issue #267): two that overlap in
 *  November (so the lanes show, the first beside the day's
 *  授業参観), and one on each side of the month's edge (so the
 *  cut ends show). */
function fixtureSpanEvents(): Record<string, unknown>[] {
  const span = (
    id: string,
    title: string,
    startsOn: string,
    endsOn: string,
    clubs: string[] = [],
  ) => ({
    ...fixtureEvent(startsOn, title, 0),
    id,
    datePrecision: "range",
    startsOn,
    endsOn,
    targets: clubs.map((club) => ({
      axis: "app",
      app: "schedule",
      axisKey: "tg-club",
      id: club,
    })),
  });
  return [
    span("ev-span-trip", "修学旅行", "2026-11-04", "2026-11-06"),
    span("ev-span-week", "読書週間", "2026-11-05", "2026-11-09"),
    span("ev-span-autumn", "秋の作品展", "2026-10-29", "2026-11-02"),
    span("ev-span-winter", "個人面談", "2026-11-27", "2026-12-02"),
    // Two club events over several days (the transposed 部活動表
    // draws them across its row), the second overlapping the
    // first so the row's lanes show.
    span("ev-span-camp", "吹奏楽部 合宿", "2026-11-07", "2026-11-09", ["tgt-club-brass"]),
    span("ev-span-concert", "定期演奏会準備", "2026-11-08", "2026-11-09", ["tgt-club-brass"]),
  ];
}

/** The provisional entries (PR #75 review, 推奨 3): a business
 *  trip whose person is a placeholder name, and one known only
 *  by its title. Both are events of kind "other" carrying the
 *  absence template's name as kindLabel, and both read in the
 *  職員動静 column exactly as typed. */
function fixtureProvisionals(): Record<string, unknown>[] {
  const base = {
    kind: "other",
    kindLabel: "出張",
    datePrecision: "day",
    time: null,
    locationId: null,
    locationText: null,
    description: null,
    // The text style (Issue #250), carried as the platform's
    // shapes carry it — see fixtureEvent.
    textColor: null,
    bold: false,
    certainty: "tentative",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    revision: 1,
  };
  return [
    {
      ...base,
      id: "ev-provisional-name",
      title: "生徒指導担当（出張）",
      startsOn: "2026-11-19",
      endsOn: "2026-11-19",
      assignees: [{ kind: "free_text", name: "生徒指導担当", role: "出張者" }],
    },
    {
      ...base,
      id: "ev-provisional-title",
      title: "生徒指導担当者部会",
      startsOn: "2026-11-26",
      endsOn: "2026-11-26",
      assignees: [],
    },
  ];
}

/** One entry line as dev-document HTML: the server renderer's
 *  entryLineHtml (publications/render.ts) mirrored — a leading
 *  time stands in the fixed time column, so the dev document's
 *  titles line up the way the issued document's do (Issue
 *  #191). The line's text is unchanged. */
function devEntryLineHtml(line: string, record: Record<string, unknown>): string {
  const { cancelled, movement } = entryMarks(record);
  const title = (text: string) =>
    (movement?.origin
      ? `<s>${escHtml(text)}</s>`
      : cancelled
        ? `<span class="entry-badge">中止</span> <s>${escHtml(text)}</s>`
        : escHtml(text)) + (movement ? ` <small>${escHtml(movement.label)}</small>` : "");
  const split = splitEntryTime(line);
  if (!split) return title(line);
  const timeHtml =
    split.timeEnd !== null
      ? `<span class="entry-time-start">${escHtml(split.timeStart)}</span><span class="entry-time-end">${escHtml(split.timeEnd)}</span>`
      : `<span class="entry-time-start">${escHtml(split.timeStart)}</span>`;
  return `<span class="entry-timed"><span class="entry-time">${timeHtml}</span> <span class="entry-title">${title(split.title)}</span></span>`;
}

function escHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const PRINT_FONT_SIZES: Record<PrintSettingsData["fontScale"], string> = {
  small: "9px",
  medium: "10.5px",
  large: "12px",
};

/** The event kinds the view's own columns claim (the server
 *  renderer's claimedEventKinds, mirrored): a column bound to
 *  one event template (the 〆切 column to the deadline template)
 *  takes that kind's events, and the event column leaves them
 *  to it (Issue #217, 論点5). */
function claimedEventKindsOf(
  bootstrap: BootstrapData,
  columns: ViewDefinitionData["columns"],
): Set<string> {
  const claimed = new Set<string>();
  for (const c of columns) {
    if (c.sourceKind !== "daily_item") continue;
    const item = bootstrap.itemDefinitions.find((i) => i.id === c.itemDefinitionId);
    if (!item || item.valueType !== "event_list") continue;
    const bound =
      bootstrap.kindTemplates.find((t) => t.key === item.key || t.kindCode === item.key) ?? null;
    if (bound?.subjectKind === "event" && bound.kindCode !== "event") claimed.add(bound.kindCode);
  }
  return claimed;
}

/**
 * The lines one cell of a dev document prints: the dev mirror
 * of the server renderer's cell composition (the audience rules
 * applied the way getRange applies them — a non-staff view's
 * cells hold no staff-only events, no absences and no duty
 * names). Shared by the document builder and the publication
 * snapshot builder (Issue #48), so the dev snapshot's texts are
 * the dev document's texts.
 */
function devCellLines(input: {
  entry?: (text: string, record: Record<string, unknown>) => string;
  bootstrap: BootstrapData;
  staffView: boolean;
  claimedEventKinds: Set<string>;
  showEventTime: boolean;
  conflicts: RangeData["conflicts"];
  day: RangeDayData;
  column: ViewDefinitionData["columns"][number];
}): string[] {
  const {
    bootstrap,
    staffView,
    claimedEventKinds,
    showEventTime,
    day,
    column,
    entry = (text: string) => text,
  } = input;
  if (column.sourceKind === "event_category") {
    // Events only (Issue #217, 論点1 (b)): no absences and no
    // provisional entries print here, and an event whose kind
    // one of the view's columns claims (a deadline) prints in
    // that column instead.
    return day.events
      .filter((e) => staffView || e["visibility"] !== "staff_only")
      .filter((e) => !provisionalTemplateOf(e, bootstrap))
      .filter((e) => {
        const kind = typeof e["kind"] === "string" ? (e["kind"] as string) : null;
        return kind === null || !claimedEventKinds.has(kind);
      })
      .map((e) => entry(`${eventTimeText(e, showEventTime)}${eventTitle(e)}`, e));
  }
  if (column.sourceKind === "daily_item") {
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    if (item?.valueType === "event_list") {
      if (item.key === "staff_movement") {
        // The absence bundle except leave (Issue #217, 論点2),
        // as the server's renderer composes it.
        const leave = bootstrap.kindTemplates.find(
          (t) => t.subjectKind === "absence" && t.kindCode === "leave",
        );
        return [
          ...day.events
            .filter((e) => {
              const provisional = provisionalTemplateOf(e, bootstrap);
              return provisional !== null && provisional.key !== leave?.key;
            })
            .map((e) => entry(provisionalLineText(e, bootstrap), e)),
          ...(staffView
            ? absenceDisplayEntries(
                leave ? day.absences.filter((a) => a["kind"] !== leave.kindCode) : day.absences,
                bootstrap,
                day.date,
                showEventTime,
              ).map((e) => entry(e.text, e.record))
            : []),
        ];
      }
      const bound =
        bootstrap.kindTemplates.find((t) => t.key === item.key || t.kindCode === item.key) ?? null;
      if (bound?.subjectKind === "absence") {
        return [
          ...day.events
            .filter((e) => provisionalTemplateOf(e, bootstrap)?.key === bound.key)
            .map((e) => entry(provisionalLineText(e, bootstrap), e)),
          ...(staffView
            ? absenceDisplayEntries(
                day.absences.filter((a) => a["kind"] === bound.kindCode),
                bootstrap,
                day.date,
                showEventTime,
              ).map((e) => entry(e.text, e.record))
            : []),
        ];
      }
      const kindCode = bound?.kindCode ?? "event";
      return day.events
        .filter((e) => e["kind"] === kindCode)
        .map((e) => entry(`${eventTimeText(e, showEventTime)}${eventTitle(e)}`, e));
    }
    const text = dailyCellText(day, column, bootstrap);
    // A column whose parts stand one per line (Issue #240)
    // hands the document one line per part, as the server's
    // renderer wraps each part in its own block.
    return text === "" ? [] : text.split("\n");
  }
  if (column.sourceKind === "duty") {
    if (!staffView) return [];
    return dutyCellLines(day, column, bootstrap, input.conflicts).map(
      (line) => `${line.text}${line.swapped ? "（交代）" : ""}`,
    );
  }
  const text = dayAttributeText(day);
  return text === "" ? [] : [text];
}

/**
 * One day's lines in a dev calendar document (Issue #49): the
 * screen grid's cell composition (CalendarGrid.tsx), without
 * its cap — the day's events as their lines (a provisional
 * entry by its placeholder text), then the day's absences by
 * theirs, then one compact line for each symbol / boolean
 * daily item among the view's columns (「給食：○」). The
 * composition is the day's, not the columns': an absence
 * prints whatever columns the view carries, and what the
 * grid leaves to the day detail — the longer daily values,
 * the duties, the day attributes — stays out, as on the
 * server (calendarDayText in the print renderer). The range
 * the adapter hands over is already audience-shaped, as the
 * grid's bundle is: a non-staff view's days hold no absences
 * and no staff-only events. Shared by the document builder
 * and the snapshot builder, so the dev snapshot's calendar
 * cell is the dev document's cell.
 */
function devCalendarLines(input: {
  html?: boolean;
  bootstrap: BootstrapData;
  day: RangeDayData;
  columns: ViewDefinitionData["columns"];
  showEventTime: boolean;
}): string[] {
  const { bootstrap, day, columns, showEventTime } = input;
  const lines: string[] = [];
  for (const event of day.events) {
    const text = provisionalTemplateOf(event, bootstrap)
      ? provisionalLineText(event, bootstrap)
      : `${eventTimeText(event, showEventTime)}${eventTitle(event)}`;
    lines.push(input.html ? devEntryLineHtml(text, event) : text);
  }
  for (const entry of absenceDisplayEntries(day.absences, bootstrap, day.date, showEventTime)) {
    lines.push(input.html ? devEntryLineHtml(entry.text, entry.record) : entry.text);
  }
  for (const column of columns) {
    if (column.sourceKind !== "daily_item") continue;
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    if (!item || (item.valueType !== "symbol" && item.valueType !== "boolean")) continue;
    const text = dailyCellText(day, column, bootstrap);
    if (text) {
      const line = `${item.name}：${text}`;
      lines.push(input.html ? escHtml(line) : line);
    }
  }
  return lines;
}

/** A span as a document header names it (Issue #49): the first
 *  day in full, the last day shortened while it stays in the
 *  same year — the server renderer's spanText, mirrored. */
function devSpanText(from: string, to: string): string {
  const fromText = `${from.slice(0, 4)}年${Number(from.slice(5, 7))}月${Number(from.slice(8, 10))}日`;
  if (from.slice(0, 4) === to.slice(0, 4)) {
    return `${fromText}〜${Number(to.slice(5, 7))}月${Number(to.slice(8, 10))}日`;
  }
  return `${fromText}〜${to.slice(0, 4)}年${Number(to.slice(5, 7))}月${Number(to.slice(8, 10))}日`;
}

/**
 * The columns whose entry lines take the narrow (stacked
 * time) form in the dev document (Issue #212): the server
 * renderer's narrowEntryColumnIds (publications/render.ts)
 * mirrored — the printable width from the print settings,
 * halved for the two-column layout, divided by the year
 * table's twelve month blocks, the date column's 101px box,
 * each column's widthHint, and an equal share for the rest.
 */
function devNarrowEntryColumnIds(
  columns: readonly { id: string; widthHint: number | null }[],
  settings: PrintSettingsData,
  layout: string,
): Set<string> {
  const paper = settings.paper === "A3" ? { short: 297, long: 420 } : { short: 210, long: 297 };
  const printableMm =
    (settings.orientation === "landscape" ? paper.long : paper.short) - 2 * settings.marginMm;
  let tablePx = printableMm * (96 / 25.4);
  if (layout === "two_column") tablePx = (tablePx - 12) / 2;
  if (layout === "year_columns") tablePx = tablePx / 12;
  const hintedTotal = columns.reduce((sum, column) => sum + (column.widthHint ?? 0), 0);
  const unhinted = columns.filter((column) => !column.widthHint);
  const share = unhinted.length > 0 ? (tablePx - 101 - hintedTotal) / unhinted.length : 0;
  const narrow = new Set<string>();
  for (const column of columns) {
    if ((column.widthHint ?? share) - 9 < 153) narrow.add(column.id);
  }
  return narrow;
}

/**
 * The issued document of the dev adapter (Issue #40): a mirror
 * of the server's print renderer over the adapter's own range,
 * so the publishing panel can be exercised by hand exactly as
 * against the real server. The audience rules are applied the
 * way getRange applies them on the server: a non-staff view's
 * document holds no staff-only events, no absences and no duty
 * names. The document is built once, at publish time, and the
 * stored string is what later reads return — later edits to the
 * fixture state do not reach it, as on the server.
 *
 * Issue #49 mirrors the other layouts' paper forms as well:
 * the week table headed by its span, the year table as the
 * twelve month blocks side by side, and the month calendar
 * printing ALL of each day's entries (no 「他○件」 — paper
 * cannot be clicked).
 */
function buildDevDocument(input: {
  bootstrap: BootstrapData;
  view: ViewDefinitionData;
  range: RangeData;
  targetMonth: string;
  versionLabel: string;
  publishedAt: Date;
  settings: PrintSettingsData;
}): string {
  const { bootstrap, view, range, settings } = input;
  const staffView = view.audience === "staff";
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  const claimedEventKinds = claimedEventKindsOf(bootstrap, columns);
  // The weekday after a date's number, as the server prints it
  // (Issue #249): nothing when the view hides it.
  const weekdaySpan = (date: string): string =>
    showWeekdayOf(view) ? ` <span class="date-weekday">${weekdayLabel(date)}</span>` : "";
  const cellLines = (day: RangeDayData, column: (typeof columns)[number]): string[] =>
    devCellLines({
      entry: devEntryLineHtml,
      bootstrap,
      staffView,
      claimedEventKinds,
      showEventTime: showEventTimeOf(view),
      conflicts: range.conflicts,
      day,
      column,
    });
  // Entry columns print their lines with the time column, as
  // the server's cellHtml does; every other line prints plain.
  const isEntryColumn = (column: (typeof columns)[number]): boolean =>
    column.sourceKind === "event_category" ||
    (column.sourceKind === "daily_item" &&
      bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId)?.valueType ===
        "event_list");
  // The narrow (stacked time) columns, decided the way the
  // server's narrowEntryColumnIds decides (Issue #212): from
  // the printable width and each column's widthHint.
  const narrowColumns = devNarrowEntryColumnIds(columns, settings, view.layout);
  // Vertical writing (Issue #241), the server renderer's form
  // mirrored: a vertical column's parts stand as upright
  // strips side by side — a duty's holders without their slot
  // labels, the afternoon holder left of the morning one, a
  // daily value by its "／" parts, an entry column by its
  // lines.
  const verticalCellHtml = (day: RangeDayData, column: (typeof columns)[number]): string => {
    if (column.sourceKind === "duty") {
      if (!staffView) return "";
      const lines = dutyCellLines(day, column, bootstrap, range.conflicts);
      const parts = lines.map((line) => ({
        slot: line.slot,
        text:
          (line.slot === "am" || line.slot === "pm"
            ? line.text.replace(/^(午前|午後) /, "")
            : line.text) + (line.swapped ? "（交代）" : ""),
      }));
      const amIndex = parts.findIndex((p) => p.slot === "am");
      const pmIndex = parts.findIndex((p) => p.slot === "pm");
      if (amIndex >= 0 && pmIndex === amIndex + 1) {
        const am = parts[amIndex] as (typeof parts)[number];
        parts[amIndex] = parts[pmIndex] as (typeof parts)[number];
        parts[pmIndex] = am;
      }
      return `<span class="cell-vertical cell-vertical-duty">${parts
        .map((p) => `<span class="v-strip">${escHtml(p.text)}</span>`)
        .join("")}</span>`;
    }
    if (isEntryColumn(column)) {
      return `<span class="cell-vertical">${cellLines(day, column)
        .map((line) => `<span class="v-strip">${line}</span>`)
        .join("")}</span>`;
    }
    // The cell's text, composed the way the server's
    // dailyCellText composes it — its parts joined by "／" —
    // and split back into parts. Free text is the exception
    // (Issue #241 re-review): its own "／" belong to the
    // prose, and the server keeps it whole, as one strip —
    // as it keeps a day attribute's text.
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    const text = cellLines(day, column).join("／");
    const parts =
      column.sourceKind === "daily_item" && item?.valueType !== "text"
        ? text.split("／").filter((part) => part !== "")
        : text === ""
          ? []
          : [text];
    return parts.length > 0
      ? `<span class="cell-vertical">${parts
          .map((part) => `<span class="v-strip">${escHtml(part)}</span>`)
          .join("")}</span>`
      : "";
  };
  const cellHtml = (day: RangeDayData, column: (typeof columns)[number]): string =>
    columnStandsVertical(column, column.widthHint)
      ? verticalCellHtml(day, column)
      : cellLines(day, column)
          .map((line) =>
            isEntryColumn(column)
              ? `<div class="entry-line${narrowColumns.has(column.id) ? " entry-narrow" : ""}">${line}</div>`
              : `<div>${escHtml(line)}</div>`,
          )
          .join("");
  const monthText = `${input.targetMonth.slice(0, 4)}年${Number(input.targetMonth.slice(5, 7))}月`;
  // The period the header names (Issue #49): a week table its
  // span, a year table its school year, the month-shaped
  // layouts their month.
  const periodText =
    view.layout === "week_rows"
      ? devSpanText(range.from, range.to)
      : view.layout === "year_columns"
        ? `${schoolYearOf(range.from)}年度`
        : monthText;
  const publishedText = input.publishedAt.toLocaleString("ja-JP");
  // Whether a heading stands upright, the server renderer's
  // rule in its own terms (Issue #241 re-review): a column in
  // vertical writing, a narrowed duty column (Issue #384), or
  // a short-value column narrowed under the shared floor — not
  // the vertical flag alone.
  const headingVertical = (column: (typeof columns)[number]): boolean => {
    if (columnStandsVertical(column, column.widthHint)) return true;
    if (column.widthHint == null || column.widthHint >= 80) return false;
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    return (
      item !== undefined &&
      (item.valueType === "symbol" || item.valueType === "code" || item.valueType === "boolean") &&
      item.targetGroupId == null &&
      item.targetPlatformAxis == null
    );
  };
  const head = columns
    .map((column) => {
      const verticalHead = headingVertical(column);
      return `<th scope="col"${verticalHead ? ' class="col-vertical"' : ""}>${
        verticalHead
          ? `<span class="v-head">${escHtml(columnLabel(column, bootstrap))}</span>`
          : escHtml(columnLabel(column, bootstrap))
      }</th>`;
    })
    .join("");
  const rowFor = (day: RangeDayData): string => {
    const mark = dayMark(day, bootstrap.masters.dayPatterns, {
      weekendColor: weekendColorOf(view),
    });
    const cells = columns.map((column) => `<td>${cellHtml(day, column)}</td>`).join("");
    return `<tr${mark.closed ? ' class="closed"' : ""}><th scope="row" class="date-cell kind-${mark.kind}"><span class="date-num">${Number(day.date.slice(8, 10))}</span>${weekdaySpan(day.date)}${mark.sub ? `<span class="date-sub">${escHtml(mark.sub)}</span>` : ""}</th>${cells}</tr>`;
  };
  const tableFor = (days: RangeDayData[]): string => `<table>
<thead><tr><th scope="col" class="date-cell">日</th>${head}</tr></thead>
<tbody>
${days.map(rowFor).join("\n")}
</tbody>
</table>`;
  // The two-column document (Issue #46), the server renderer's
  // shape: the month in two half tables side by side, headed by
  // the month's notes when the view carries them.
  const note = range.monthNotes.find((n) => n.month === input.targetMonth) ?? null;
  const monthNotesHtml =
    view.layout === "two_column" && note && (note.lifeGoal !== null || note.healthGoal !== null)
      ? `<section class="month-notes">${note.lifeGoal !== null ? `<div><span class="goal-label">生活目標</span> ${escHtml(note.lifeGoal)}</div>` : ""}${note.healthGoal !== null ? `<div><span class="goal-label">健康目標</span> ${escHtml(note.healthGoal)}</div>` : ""}</section>`
      : "";
  // The year table (Issue #49), the server renderer's shape:
  // one wide table, the school year's twelve month blocks side
  // by side, rows aligned on the day of the month, a date that
  // does not exist standing blank.
  const yearTableFor = (): string => {
    const byDate = new Map(range.days.map((day) => [day.date, day]));
    const blocks = schoolYearMonths(schoolYearOf(range.from));
    const headRow1 = blocks
      .map(
        (block) =>
          `<th colspan="${columns.length + 1}" class="year-month-head">${block.month}月</th>`,
      )
      .join("");
    const headRow2 = blocks.map(() => `<th scope="col" class="date-cell">日</th>${head}`).join("");
    const bodyRows = Array.from({ length: 31 }, (_, r) => {
      const dayNum = r + 1;
      const cells = blocks
        .map((block) => {
          const date = `${block.year}-${String(block.month).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
          const day = byDate.get(date);
          if (!day) {
            return `<th scope="row" class="date-cell no-date"></th>${columns.map(() => `<td class="no-date"></td>`).join("")}`;
          }
          const mark = dayMark(day, bootstrap.masters.dayPatterns, {
            weekendColor: weekendColorOf(view),
          });
          const dateCell = `<th scope="row" class="date-cell kind-${mark.kind}${mark.closed ? " closed" : ""}"><span class="date-num">${dayNum}</span>${weekdaySpan(day.date)}${mark.sub ? `<span class="date-sub">${escHtml(mark.sub)}</span>` : ""}</th>`;
          return dateCell + columns.map((column) => `<td>${cellHtml(day, column)}</td>`).join("");
        })
        .join("");
      return `<tr>${cells}</tr>`;
    }).join("\n");
    return `<table class="year-table">\n<thead><tr>${headRow1}</tr><tr>${headRow2}</tr></thead>\n<tbody>\n${bodyRows}\n</tbody>\n</table>`;
  };
  // The month calendar (Issue #49), the server renderer's
  // shape: week rows × weekday columns from the view's week
  // start; each cell prints ALL of its day's lines — no
  // 「他○件」, paper cannot be clicked. Padding days of the
  // neighbouring months stand blank but for their number.
  const calendarGridFor = (): string => {
    const byDate = new Map(range.days.map((day) => [day.date, day]));
    const weeks = calendarWeeks(view, range.from);
    const headCells = (weeks[0] ?? [])
      .map((date) => {
        const weekday = weekdayOf(date);
        return `<th scope="col" class="cal-weekday${!weekendColorOf(view) ? "" : weekday === "sat" ? " wd-sat" : weekday === "sun" ? " wd-sun" : ""}">${weekdayLabel(date)}</th>`;
      })
      .join("");
    const weekRows = weeks
      .map((week) => {
        const cells = week
          .map((date) => {
            const day = byDate.get(date);
            if (!day) {
              return `<td class="cal-cell outside"><div class="cal-date">${Number(date.slice(8, 10))}</div></td>`;
            }
            const mark = dayMark(day, bootstrap.masters.dayPatterns, {
              weekendColor: weekendColorOf(view),
            });
            const lines = devCalendarLines({
              html: true,
              bootstrap,
              day,
              columns,
              showEventTime: showEventTimeOf(view),
            });
            return `<td class="cal-cell kind-${mark.kind}${mark.closed ? " closed" : ""}"><div class="cal-date">${Number(day.date.slice(8, 10))}</div>${mark.sub ? `<div class="cal-sub">${escHtml(mark.sub)}</div>` : ""}${lines.map((line) => `<div class="cal-entry">${line}</div>`).join("")}</td>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      })
      .join("\n");
    return `<table class="calendar-grid">\n<thead><tr>${headCells}</tr></thead>\n<tbody>\n${weekRows}\n</tbody>\n</table>`;
  };
  const tableSection =
    view.layout === "two_column"
      ? `<div class="two-column">${tableFor(range.days.slice(0, Math.ceil(range.days.length / 2)))}${tableFor(range.days.slice(Math.ceil(range.days.length / 2)))}</div>`
      : view.layout === "year_columns"
        ? yearTableFor()
        : view.layout === "calendar_grid"
          ? calendarGridFor()
          : tableFor(range.days);
  const fromMonth = range.from.slice(0, 7);
  const toMonth = range.to.slice(0, 7);
  const undecided = range.undecided.filter(
    (group) => group.month === null || (group.month >= fromMonth && group.month <= toMonth),
  );
  const undecidedHtml =
    undecided.length > 0
      ? `<section class="undecided"><h2>${fromMonth === toMonth ? "その月の未定" : "未定の行事"}</h2><ul>${undecided
          .flatMap((group) =>
            group.events.map(
              (event) =>
                `<li>${devEntryLineHtml(eventTitle(event), event)}（${event["datePrecision"] === "undecided" ? "時期未定" : "月のみ確定"}）</li>`,
            ),
          )
          .join("")}</ul></section>`
      : "";
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>${escHtml(bootstrap.school.name ?? "行事予定")} ${escHtml(periodText)} 行事予定表（${escHtml(input.versionLabel)}）</title>
<style>
@page {
  size: ${settings.paper} ${settings.orientation};
  margin: ${settings.marginMm}mm;
  @bottom-center { content: counter(page) " / " counter(pages); font-size: 9px; color: #555; }
}
body { font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans CJK JP", "Yu Gothic", sans-serif; font-size: ${PRINT_FONT_SIZES[settings.fontScale]}; color: #111; margin: 0; }
header.print-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 2px solid #333; padding-bottom: 4px; margin-bottom: 6px; }
header.print-head h1 { font-size: 1.5em; margin: 0; }
header.print-head .meta { text-align: right; white-space: nowrap; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #999; padding: 2px 4px; vertical-align: top; text-align: left; }
thead th { background: #eee; }
tr.closed { background: #f3f4f6; }
.date-cell { white-space: nowrap; width: 92px; }
.date-num { display: inline-block; min-width: 2ch; padding: 0 6px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
.kind-sat .date-num, .kind-sat .date-weekday { color: #2563eb; }
.kind-holiday .date-num, .kind-holiday .date-weekday { color: #b91c1c; }
.date-sub { display: block; font-size: 0.85em; color: #555; white-space: normal; }
.entry-badge { border:1px solid; font-size:0.85em; white-space:nowrap; }
.entry-timed { display: inline-flex; flex-wrap: nowrap; align-items: baseline; column-gap: 6px; max-width: 100%; vertical-align: top; }
.entry-time { flex: none; width: 11ch; white-space: nowrap; font-variant-numeric: tabular-nums; }
.entry-title { flex: 1 1 0; min-width: 4em; overflow-wrap: anywhere; }
.entry-narrow .entry-time { width: 64px; }
.entry-narrow .entry-time-end { display: block; }
.cell-vertical { display: inline-flex; flex-wrap: wrap; gap: 2px; }
.cell-vertical-duty { flex-wrap: nowrap; }
.v-strip { writing-mode: vertical-rl; }
th.col-vertical .v-head { writing-mode: vertical-rl; }
section.undecided { margin-top: 10px; }
section.undecided h2 { font-size: 1.1em; margin: 0 0 4px; }
section.undecided ul { margin: 0; padding-left: 18px; }
.two-column { display: flex; gap: 12px; align-items: flex-start; }
.two-column table { flex: 1; }
th.year-month-head { text-align: center; font-size: 1.15em; }
.date-cell.closed { background: #f3f4f6; }
th.no-date, td.no-date { background: #fafafa; }
table.calendar-grid { table-layout: fixed; }
td.cal-cell { height: 68px; }
td.cal-cell.closed { background: #f3f4f6; }
td.cal-cell.outside { background: #fafafa; }
.cal-date { font-weight: 600; }
td.cal-cell.outside .cal-date { color: #aaa; font-weight: 400; }
.kind-sat .cal-date { color: #2563eb; }
.kind-holiday .cal-date { color: #b91c1c; }
.cal-sub { font-size: 0.85em; color: #555; }
.cal-weekday.wd-sat { color: #2563eb; }
.cal-weekday.wd-sun { color: #b91c1c; }
section.month-notes { border: 1px solid #999; padding: 4px 8px; margin-bottom: 6px; }
section.month-notes .goal-label { font-weight: 600; margin-right: 8px; }
</style>
</head>
<body>
<header class="print-head">
<h1>${escHtml(bootstrap.school.name ?? "行事予定")} ${escHtml(periodText)} 行事予定表</h1>
<div class="meta"><div>${escHtml(view.name)}</div><div>版：${escHtml(input.versionLabel)}</div><div>発行：${escHtml(publishedText)}</div></div>
</header>
${monthNotesHtml}
${tableSection}
${undecidedHtml}
</body>
</html>
`;
}

/**
 * The structured snapshot of a dev publication (Issue #48):
 * the mirror of the server's PublicationSnapshot — every date
 * of the range in order, its day type, and every column's cell
 * text, composed by the same devCellLines the dev document
 * prints, so the dev diff compares what the dev document
 * shows. A calendar version's days carry the one calendar
 * cell instead (Issue #49), as on the server.
 */
interface DevPublicationSnapshot {
  version: 1;
  days: Array<{
    date: string;
    dayType: string;
    cells: Array<{ columnId: string; label: string; text: string }>;
  }>;
}

function buildDevSnapshot(input: {
  bootstrap: BootstrapData;
  view: ViewDefinitionData;
  range: RangeData;
}): DevPublicationSnapshot {
  const { bootstrap, view, range } = input;
  const staffView = view.audience === "staff";
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  const claimedEventKinds = claimedEventKindsOf(bootstrap, columns);
  const linesFor = (day: RangeDayData, column: (typeof columns)[number]): string[] =>
    devCellLines({
      bootstrap,
      staffView,
      claimedEventKinds,
      showEventTime: showEventTimeOf(view),
      conflicts: range.conflicts,
      day,
      column,
    });
  return {
    version: 1,
    days: range.days.map((day) => ({
      date: day.date,
      dayType: typeof day.day["dayType"] === "string" ? (day.day["dayType"] as string) : "",
      // The month calendar (Issue #49) carries the one cell it
      // prints — the day's full entry text, composed by
      // devCalendarLines as the document composes it — as on
      // the server.
      cells:
        view.layout === "calendar_grid"
          ? [
              {
                columnId: "calendar",
                label: "予定",
                text: devCalendarLines({
                  bootstrap,
                  day,
                  columns,
                  showEventTime: showEventTimeOf(view),
                }).join("\n"),
              },
            ]
          : columns.map((column) => ({
              columnId: column.id,
              label: columnLabel(column, bootstrap),
              text: linesFor(day, column).join("\n"),
            })),
    })),
  };
}

/**
 * The version diff over the dev snapshots (Issue #48): a mirror
 * of the server's diffSnapshots (schedule/src/publications/
 * diff.ts) — the client cannot import the server module, so the
 * same rules are kept here: only the changed days are listed,
 * cells are compared by column id in the later version's
 * order, and a side that lacks the day or the column reads as
 * an empty text.
 */
function diffDevSnapshots(
  before: DevPublicationSnapshot,
  after: DevPublicationSnapshot,
): PublicationDayChangeData[] {
  const beforeDays = new Map(before.days.map((day) => [day.date, day]));
  const afterDays = new Map(after.days.map((day) => [day.date, day]));
  const dates = [...new Set([...beforeDays.keys(), ...afterDays.keys()])].sort();
  const changes: PublicationDayChangeData[] = [];
  for (const date of dates) {
    const beforeDay = beforeDays.get(date);
    const afterDay = afterDays.get(date);
    const dayChange: PublicationDayChangeData = { date, cells: [] };
    const beforeType = beforeDay?.dayType ?? "";
    const afterType = afterDay?.dayType ?? "";
    if (beforeType !== afterType) {
      dayChange.dayType = { before: beforeType, after: afterType };
    }
    const beforeCells = new Map((beforeDay?.cells ?? []).map((cell) => [cell.columnId, cell]));
    const afterCells = new Map((afterDay?.cells ?? []).map((cell) => [cell.columnId, cell]));
    const columnIds: string[] = [];
    for (const cell of afterDay?.cells ?? []) {
      if (!columnIds.includes(cell.columnId)) columnIds.push(cell.columnId);
    }
    for (const cell of beforeDay?.cells ?? []) {
      if (!columnIds.includes(cell.columnId)) columnIds.push(cell.columnId);
    }
    for (const columnId of columnIds) {
      const beforeCell = beforeCells.get(columnId);
      const afterCell = afterCells.get(columnId);
      const beforeText = beforeCell?.text ?? "";
      const afterText = afterCell?.text ?? "";
      if (beforeText !== afterText) {
        dayChange.cells.push({
          columnId,
          label: afterCell?.label ?? beforeCell?.label ?? "",
          before: beforeText,
          after: afterText,
        });
      }
    }
    if (dayChange.dayType !== undefined || dayChange.cells.length > 0) {
      changes.push(dayChange);
    }
  }
  return changes;
}

export function createDevApi(
  options: { role?: "Admin" | "Editor" | "Viewer"; seedRequests?: boolean } = {},
): ScheduleApi {
  // The fixture person's role (Issue #266): Admin by default, as
  // before; `?devRole=Viewer` (or Editor) on a development page
  // signs the same person in under that role, so the requests'
  // screens can be walked from either side.
  const devRole = options.role ?? "Admin";
  // The definition state of this adapter instance (Issue #39):
  // the settings screens edit these copies, and getBootstrap /
  // getRange read them back, so a saved setting is what the
  // table behind the panel is drawn from — the same contract as
  // the duty state below. The shared masters are kept in their
  // full platform record shape; the bootstrap's slimmer masters
  // are derived from them on every read.
  const boot = structuredClone(DEV_BOOTSTRAP);
  const locationsState: LocationData[] = [
    { id: "loc-gym", name: "体育館", kind: "屋内", sort: 1, isActive: true },
    { id: "loc-ground", name: "運動場", kind: "屋外", sort: 2, isActive: true },
    { id: "loc-music", name: "音楽室", kind: "特別教室", sort: 3, isActive: true },
  ];
  // The school's badge words (Issue #251): the two shipped
  // defaults, as a fresh school's settings screen opens with.
  const badgesState: BadgeDefinitionData[] = [
    { id: "badge-confirm", label: "確認", color: "blue", sort: 1 },
    { id: "badge-important", label: "重要！", color: "red", sort: 2 },
  ];
  let settingsState: SchoolSettingsData = {
    inputOpener: "popover",
    dutyConflictAbsenceKinds: null,
    spanStyle: "line",
    nameMarkStyle: "rounded",
    requestVisibility: "requester_and_editors",
  };
  const mastersState: MastersData = {
    staff: STAFF.map((s, i) => ({
      id: s.id,
      name: s.name,
      shortName: s.name.replace("先生", ""),
      sortOrder: i + 1,
      active: true,
      personId: i === 0 ? "dev-user" : null,
      revision: 1,
    })),
    grade: GRADES.map((g, i) => ({
      id: g.id,
      name: g.name,
      sortOrder: i + 1,
      stage: null,
      revision: 1,
    })),
    class: [
      { id: "class-1-1", gradeId: "grade-1", name: "1組", sortOrder: 1, revision: 1 },
      { id: "class-1-2", gradeId: "grade-1", name: "2組", sortOrder: 2, revision: 1 },
    ],
    special_needs_class: [{ id: "snc-1", name: "ひまわり", sortOrder: 1, revision: 1 }],
    day_pattern: [
      {
        id: "pattern-a",
        code: "A",
        name: "A日課",
        kind: "normal",
        periods: [
          { period: 1, label: "1限", startsAt: "08:45", endsAt: "09:35" },
          { period: 2, label: "2限", startsAt: "09:45", endsAt: "10:35" },
          { period: 3, label: "3限", startsAt: "10:45", endsAt: "11:35" },
          { period: 4, label: "4限", startsAt: "11:45", endsAt: "12:35" },
          { period: 5, label: "5限", startsAt: "13:30", endsAt: "14:20" },
          { period: 6, label: "6限", startsAt: "14:30", endsAt: "15:20" },
        ],
        revision: 1,
      },
    ],
    leave_slot: boot.leaveSlots.map((slot) => ({ ...slot })),
    role: (boot.roles ?? []).map((role) => ({ ...role })),
    role_assignment: (boot.roleAssignments ?? []).map((assignment) => ({ ...assignment })),
  };

  // The platform's subdivision order (Issue #91): by kind,
  // then the school's sort, then key. The bootstrap's
  // subdivisions come from the platform's list on the real
  // path, so both reads sort the boot copy the same way.
  const subdivisionsInOrder = (): AbsenceSubdivisionData[] =>
    [...boot.absenceSubdivisions].sort((a, b) =>
      a.code === b.code ? a.sort - b.sort || (a.key < b.key ? -1 : 1) : a.code < b.code ? -1 : 1,
    );

  const bootstrapNow = (): BootstrapData =>
    structuredClone({
      ...boot,
      ...(devRole === "Admin"
        ? {}
        : {
            role: devRole,
            isSchoolAdmin: false,
            permissions:
              devRole === "Editor"
                ? [
                    "view.read",
                    "daily.write",
                    "event.write",
                    "duty.write",
                    "publish",
                    "view.layout",
                    "master.write",
                    "request.decide",
                  ]
                : ["view.read", "duty.write"],
          }),
      badges: badgesState,
      leaveSlots: mastersState.leave_slot.map((slot) => ({
        id: String(slot["id"]),
        name: String(slot["name"] ?? ""),
        mark: String(slot["mark"] ?? ""),
        startsAt: String(slot["startsAt"] ?? ""),
        endsAt: String(slot["endsAt"] ?? ""),
        dayTypes: (slot["dayTypes"] as string[] | undefined) ?? [],
        subdivisionKeys: (slot["subdivisionKeys"] as string[] | undefined) ?? [],
        sortOrder: typeof slot["sortOrder"] === "number" ? slot["sortOrder"] : 0,
        active: slot["active"] !== false,
        revision: typeof slot["revision"] === "number" ? slot["revision"] : 1,
      })),
      absenceSubdivisions: subdivisionsInOrder(),
      // The school's span drawing (Issue #267), as the settings
      // screen last saved it.
      spanStyle: settingsState.spanStyle ?? "line",
      // The school's name frame (Issue #317), likewise.
      nameMarkStyle: settingsState.nameMarkStyle ?? "rounded",
      roles: mastersState.role.map((role) => ({
        id: String(role["id"]),
        name: String(role["name"] ?? ""),
        shortName: String(role["shortName"] ?? ""),
        sortOrder: typeof role["sortOrder"] === "number" ? role["sortOrder"] : 0,
        active: role["active"] !== false,
        revision: typeof role["revision"] === "number" ? role["revision"] : 1,
      })),
      roleAssignments: mastersState.role_assignment.map((assignment) => ({
        id: String(assignment["id"]),
        roleId: String(assignment["roleId"] ?? ""),
        staffId: String(assignment["staffId"] ?? ""),
        fromDate: String(assignment["fromDate"] ?? ""),
        toDate: (assignment["toDate"] as string | null) ?? null,
        revision: typeof assignment["revision"] === "number" ? assignment["revision"] : 1,
      })),
      masters: {
        staff: mastersState.staff.map((s) => ({ id: String(s["id"]), name: String(s["name"]) })),
        grades: mastersState.grade.map((g) => ({ id: String(g["id"]), name: String(g["name"]) })),
        dayPatterns: mastersState.day_pattern.map((p) => ({
          id: String(p["id"]),
          code: String(p["code"]),
          name: String(p["name"]),
          // The pattern's periods ride along, as the platform
          // record carries them: the detail modal's 時限指定
          // offers them (Issue #37).
          periods: p["periods"],
        })),
      },
    });

  const definitionSetNow = (): DefinitionSetData => ({
    settings: structuredClone(settingsState),
    targetGroups: structuredClone(boot.targetGroups),
    itemDefinitions: structuredClone(boot.itemDefinitions),
    locations: structuredClone(locationsState),
    badges: structuredClone(badgesState),
  });

  // The duty state of this adapter instance (Issue #38): the
  // rotation's assignments by date, the recorded changes, and the
  // waived (assignment, absence) pairs. Panel operations rewrite
  // them, and every later read derives from them.
  const assignments = new Map<string, DutyAssignmentData>();
  const changes: DutyChangeData[] = [];
  const waivers = new Set<string>();
  let changeSeq = 0;

  // The issued publications of this adapter instance (Issue
  // #40): the version records, newest first, and their stored
  // documents by id. A document is built once at publish time
  // and never rebuilt, as on the server.
  const publications: PublicationData[] = [];
  const publicationDocuments = new Map<string, string>();
  // The structured snapshots by id (Issue #48), the dev mirror
  // of snapshot_json: what getPublicationDiff compares. A null
  // snapshot is a version issued before snapshots existed.
  const publicationSnapshots = new Map<string, DevPublicationSnapshot | null>();
  let publicationSeq = 0;

  // The seeded version history (Issue #48): two November
  // versions of the staff month view whose snapshots differ on
  // exactly one day's one cell （給食 on the 19th: ○ in the
  // first version, × in the second), and one cancelled October
  // version — so the panel's history, its 取り消し badge and
  // its diff are exercised by hand, not only in tests.
  const seedSnapshot = (lunchOn19: string): DevPublicationSnapshot => ({
    version: 1,
    days: datesInRange("2026-11-01", "2026-11-30").map((date) => {
      const weekday = weekdayOf(date);
      return {
        date,
        dayType: weekday === "sat" || weekday === "sun" ? "closed_day" : "class_day",
        cells: staffColumns("view-month-staff").map((column) => ({
          columnId: column.id,
          label: columnLabel(column, DEV_BOOTSTRAP),
          text:
            date === "2026-11-19" && column.id === "view-month-staff-lunch"
              ? lunchOn19
              : date === "2026-11-21" && column.id === "view-month-staff-events"
                ? "授業参観"
                : "",
        })),
      };
    }),
  });
  const seedDocument = (label: string, monthText: string): string =>
    `<!doctype html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<title>開発用小学校 ${monthText} 行事予定表（${label}）</title>\n</head>\n<body>\n<header class="print-head">\n<h1>開発用小学校 ${monthText} 行事予定表</h1>\n<div class="meta"><div>職員用月表</div><div>版：${label}</div></div>\n</header>\n<p>開発用データの発行済み文書です。</p>\n</body>\n</html>\n`;
  const seedPublications: {
    publication: PublicationData;
    snapshot: DevPublicationSnapshot | null;
  }[] = [
    {
      publication: {
        id: "pub-seed-nov-2",
        viewDefinitionId: "view-month-staff",
        targetMonth: "2026-11",
        versionLabel: "11月18日修正",
        publishedAt: "2026-11-18T09:00:00.000Z",
        publishedBy: "dev-user",
        snapshotNote: "給食の訂正",
        printSettings: { paper: "A4", orientation: "landscape", marginMm: 10, fontScale: "medium" },
        documentFormat: "html",
        cancelledAt: null,
        rangeFrom: null,
        rangeTo: null,
      },
      snapshot: seedSnapshot("×"),
    },
    {
      publication: {
        id: "pub-seed-nov-1",
        viewDefinitionId: "view-month-staff",
        targetMonth: "2026-11",
        versionLabel: "11月10日版",
        publishedAt: "2026-11-10T09:00:00.000Z",
        publishedBy: "dev-user",
        snapshotNote: "最初の配布",
        printSettings: { paper: "A4", orientation: "landscape", marginMm: 10, fontScale: "medium" },
        documentFormat: "html",
        cancelledAt: null,
        rangeFrom: null,
        rangeTo: null,
      },
      snapshot: seedSnapshot("○"),
    },
    {
      publication: {
        id: "pub-seed-oct-1",
        viewDefinitionId: "view-month-staff",
        targetMonth: "2026-10",
        versionLabel: "10月5日版",
        publishedAt: "2026-10-05T09:00:00.000Z",
        publishedBy: "dev-user",
        snapshotNote: "配布を取りやめ",
        printSettings: { paper: "A4", orientation: "landscape", marginMm: 10, fontScale: "medium" },
        documentFormat: "html",
        cancelledAt: "2026-10-06T09:00:00.000Z",
        rangeFrom: null,
        rangeTo: null,
      },
      snapshot: null,
    },
  ];
  for (const seed of seedPublications) {
    publications.push(seed.publication);
    publicationDocuments.set(
      seed.publication.id,
      seedDocument(
        seed.publication.versionLabel,
        `${seed.publication.targetMonth.slice(0, 4)}年${Number(seed.publication.targetMonth.slice(5, 7))}月`,
      ),
    );
    publicationSnapshots.set(seed.publication.id, seed.snapshot);
  }

  // The views' month notes of this adapter instance (Issue
  // #46): keyed by view and month, seeded with the student
  // preset's November note, and rewritten by setViewMonthNote —
  // getRange reads back what was written, as on the server.
  const monthNotes = new Map<string, ViewMonthNoteData>();
  // A day's saved entry order (Issue #178), keyed by date:
  // setDayEntryOrder merges into it (the server's rule, kept
  // in step with schedule/src/db/entryOrder.ts), and devDay
  // reads it back.
  const entryOrders = new Map<string, { kind: "event" | "absence"; id: string }[]>();
  const mergeEntryOrder = (
    saved: { kind: "event" | "absence"; id: string }[],
    sent: { kind: "event" | "absence"; id: string }[],
  ): { kind: "event" | "absence"; id: string }[] => {
    const key = (entry: { kind: string; id: string }): string => `${entry.kind}:${entry.id}`;
    const sentKeys = new Set(sent.map(key));
    const savedKeys = new Set(saved.map(key));
    const extended = [...saved, ...sent.filter((entry) => !savedKeys.has(key(entry)))];
    const slots = extended.flatMap((entry, i) => (sentKeys.has(key(entry)) ? [i] : []));
    const merged = [...extended];
    slots.forEach((slot, j) => {
      const entry = sent[j];
      if (entry) merged[slot] = entry;
    });
    return merged;
  };
  // The scoped replacement (Issue #224 re-review), kept in
  // step with the server's replaceScopedEntryOrder: only the
  // scoped entries' slots are rewritten, in the sent order;
  // a slot the sent sequence does not fill collapses, and
  // every other entry keeps its exact place.
  const replaceScopedEntryOrder = (
    saved: { kind: "event" | "absence"; id: string }[],
    sent: { kind: "event" | "absence"; id: string }[],
    scope: { kind: "event" | "absence"; id: string }[],
  ): { kind: "event" | "absence"; id: string }[] => {
    const key = (entry: { kind: string; id: string }): string => `${entry.kind}:${entry.id}`;
    const scopeKeys = new Set(scope.map(key));
    const savedKeys = new Set(saved.map(key));
    const extended = [...saved, ...sent.filter((entry) => !savedKeys.has(key(entry)))];
    const result: { kind: "event" | "absence"; id: string }[] = [];
    let j = 0;
    let lastFilled = -1;
    for (const entry of extended) {
      if (!scopeKeys.has(key(entry))) {
        result.push(entry);
        continue;
      }
      const next = sent[j];
      if (next) {
        result.push(next);
        j++;
        lastFilled = result.length - 1;
      }
    }
    if (j < sent.length) {
      const rest = sent.slice(j);
      if (lastFilled >= 0) result.splice(lastFilled + 1, 0, ...rest);
      else result.push(...rest);
    }
    return result;
  };
  monthNotes.set("view-month-student|2026-11", {
    month: "2026-11",
    lifeGoal: "あいさつを自分からしよう",
    healthGoal: "早寝・早起き・朝ごはん",
  });
  const monthNotesFor = (viewId: string, from: string, to: string): ViewMonthNoteData[] => {
    const fromMonth = from.slice(0, 7);
    const toMonth = to.slice(0, 7);
    const found: ViewMonthNoteData[] = [];
    for (const [key, note] of monthNotes) {
      if (!key.startsWith(`${viewId}|`)) continue;
      if (fromMonth <= note.month && note.month <= toMonth) found.push({ ...note });
    }
    return found.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  };

  // The fixture world's one duty and its stop switch (Issue
  // #86): while 日番 is stopped, no new rotation assignments
  // appear and no "unassigned" conflicts are derived — the same
  // results the server gives. Standing assignments stay.
  const dutyDayActive = (): boolean =>
    boot.dutyDefinitions.find((d) => d.id === "duty-day")?.isActive !== false;

  const ensureAssignment = (date: string): DutyAssignmentData | null => {
    if (!isClassDay(date)) return null;
    const existing = assignments.get(date);
    if (existing) return existing;
    if (!dutyDayActive()) return null;
    const created: DutyAssignmentData = {
      id: `duty-${date}`,
      dutyDefinitionId: "duty-day",
      date,
      slot: "all_day",
      personId: rotationHolder(date),
      targetId: null,
      origin: "auto",
      note: null,
    };
    assignments.set(date, created);
    return created;
  };

  const deriveConflicts = (from: string, to: string): DutyConflictData[] => {
    const conflicts: DutyConflictData[] = [];
    for (const date of datesInRange(from, to)) {
      const assignment = ensureAssignment(date);
      if (dutyDayActive() && isClassDay(date) && !assignment) {
        conflicts.push({
          kind: "unassigned",
          assignmentId: null,
          otherAssignmentId: null,
          dutyDefinitionId: "duty-day",
          dutyName: "日番",
          date,
          slot: "all_day",
          personId: null,
          absenceId: null,
          absenceKind: null,
          certainty: null,
        });
        continue;
      }
      if (!assignment) continue;
      for (const absence of ABSENCES) {
        if (absence.fromDate > date || absence.toDate < date) continue;
        if (assignment.personId !== absence.staffId) continue;
        if (waivers.has(`${assignment.id}|${absence.id}`)) continue;
        conflicts.push({
          kind: "absence",
          assignmentId: assignment.id,
          otherAssignmentId: null,
          dutyDefinitionId: "duty-day",
          dutyName: "日番",
          date,
          slot: "all_day",
          personId: assignment.personId,
          absenceId: absence.id,
          absenceKind: absence.kind,
          certainty: absence.certainty,
        });
      }
    }
    return conflicts;
  };

  const findAssignment = (id: string): DutyAssignmentData => {
    for (const assignment of assignments.values()) {
      if (assignment.id === id) return assignment;
    }
    throw new Error(`duty assignment not found: ${id}`);
  };

  function devDay(date: string): RangeDayData {
    const weekday = weekdayOf(date);
    const holiday = HOLIDAYS[date];
    const isWeekend = weekday === "sat" || weekday === "sun";
    const classDay = !isWeekend && !holiday;
    const dailyValues: DailyValueData[] = [];
    // Lunch: one unsplit value on most days. On 19–20 November
    // the sixth years are away on their school trip, so lunch
    // is recorded per grade instead — the other grades eat, the
    // sixth years do not — and the month's summary (Issue #47)
    // shows the per-grade difference.
    if (date === "2026-11-19" || date === "2026-11-20") {
      for (const grade of GRADES) {
        dailyValues.push(
          value({
            date,
            itemDefinitionId: "item-lunch",
            targetRef: { axis: "grade", id: grade.id },
            valueOptionId: grade.id === "grade-6" ? "opt-lunch-no" : "opt-lunch-yes",
          }),
        );
      }
    } else {
      dailyValues.push(
        value({
          date,
          itemDefinitionId: "item-lunch",
          valueOptionId: classDay ? "opt-lunch-yes" : "opt-lunch-no",
        }),
      );
    }
    if (classDay) {
      // Dismissal: Mon/Wed/Fri split by grade band, Tue/Thu one time
      // for everyone — the two grouping shapes of DESIGN 4.8.2.
      const split = weekday === "mon" || weekday === "wed" || weekday === "fri";
      for (const grade of GRADES) {
        const n = Number(grade.id.slice(-1));
        dailyValues.push(
          value({
            date,
            itemDefinitionId: "item-dismissal",
            targetRef: { axis: "grade", id: grade.id },
            valueTime: split && n >= 4 ? "15:20" : "14:30",
          }),
        );
      }
      dailyValues.push(
        value({ date, itemDefinitionId: "item-bus", targetId: "tgt-bus-1", valueTime: "14:40" }),
        value({ date, itemDefinitionId: "item-bus", targetId: "tgt-bus-2", valueTime: "15:30" }),
        value({ date, itemDefinitionId: "item-cleaning", valueOptionId: "opt-cleaning-yes" }),
      );
      // Club activities (Issue #45): a fixed weekly pattern per
      // club, so the transposed table's rows read differently —
      // baseball practises Mon/Wed/Fri, soccer starts Monday
      // mornings only, the brass band meets on Fridays.
      const clubPlan: Record<string, Record<string, string>> = {
        "tgt-club-baseball": {
          mon: "practice",
          tue: "off",
          wed: "practice",
          thu: "off",
          fri: "practice",
        },
        "tgt-club-soccer": {
          mon: "morning",
          tue: "practice",
          wed: "off",
          thu: "practice",
          fri: "off",
        },
        "tgt-club-brass": {
          mon: "practice",
          tue: "practice",
          wed: "practice",
          thu: "practice",
          fri: "meeting",
        },
      };
      for (const [targetId, byWeekday] of Object.entries(clubPlan)) {
        const code = byWeekday[weekday];
        if (code) {
          dailyValues.push(
            value({
              date,
              itemDefinitionId: "item-club-activity",
              targetId,
              valueOptionId: `opt-club-activity-${code}`,
            }),
          );
        }
      }
    }
    const assignment = ensureAssignment(date);
    return {
      date,
      day: {
        date,
        dayType: classDay ? "class_day" : "closed_day",
        dayTypeLabel: null,
        dayScheduleId: classDay ? "pattern-a" : null,
        weekdaySwap: null,
        note: null,
        source: "default",
      },
      holidays: holiday
        ? [{ id: `hol-${date}`, date, name: holiday, kind: "national_holiday" }]
        : [],
      // Events and absences live in the adapter's state (below), so
      // writes show up on the next read; devDay itself stays the
      // pure per-day fixture for days, holidays, values and duties.
      events: [],
      absences: [],
      entryOrder: structuredClone(entryOrders.get(date) ?? []),
      dailyValues,
      dutyAssignments: assignment ? [structuredClone(assignment)] : [],
    };
  }

  const state = {
    events: [
      ...Object.entries(EVENTS).flatMap(([date, titles]) =>
        titles.map((title, i) => fixtureEvent(date, title, i)),
      ),
      ...TIMED_EVENTS.map((e, i) => fixtureEvent(e.date, e.title, 100 + i, e.time, "family")),
      ...fixtureProvisionals(),
      ...fixtureSpanEvents(),
    ],
    absences: fixtureAbsences(),
    daily: new Map<string, DailyValueData[]>(),
    // A record's additional items (Issue #36), keyed by subject.
    eventValues: new Map<string, EventValueData[]>(),
  };
  // One entry opens wearing a badge (Issue #251), so the word
  // and its frame are on the screen before anyone attaches
  // one: the excursion wears 重要！.
  for (const event of state.events) {
    if (event["title"] === "遠足") event["badgeId"] = "badge-important";
  }
  let eventValueSeq = 0;

  // Attachments (Issue #253), the fixture's mirror of the
  // platform store: the metadata plus the object URL the bytes
  // are served from here, keyed by owner. A record's delete
  // soft-deletes its files with it, as the platform does, so
  // the undo's restore has something to bring back.
  interface DevAttachment extends AttachmentData {
    deleted: boolean;
    /** The object URL a file's bytes are served from here. */
    contentUrl: string;
  }
  const attachmentsState = new Map<string, DevAttachment[]>();
  let attachmentSeq = 0;
  const attachmentKey = (kind: "event" | "absence", id: string): string => `${kind}:${id}`;
  const liveAttachments = (kind: "event" | "absence", id: string): DevAttachment[] =>
    (attachmentsState.get(attachmentKey(kind, id)) ?? []).filter((a) => !a.deleted);
  /** An attachment as the API reports it: the metadata only,
   *  never the fixture's own bookkeeping or object URL. */
  const attachmentMeta = (a: DevAttachment): AttachmentData => ({
    id: a.id,
    ownerKind: a.ownerKind,
    ownerId: a.ownerId,
    kind: a.kind ?? "file",
    url: a.url ?? null,
    fileName: a.fileName,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    createdBy: a.createdBy,
    createdAt: a.createdAt,
  });
  const blobUrl = (bytes: string, type: string): string =>
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(new Blob([bytes], { type }))
      : "about:blank";
  const liveOfKind = (
    kind: "event" | "absence",
    id: string,
    attachmentKind: "file" | "link",
  ): DevAttachment[] =>
    liveAttachments(kind, id).filter((a) => (a.kind ?? "file") === attachmentKind);
  /** A record as the range serves it: with its live file and
   *  link counts and the attachments its marks open filled in,
   *  the way the platform's staff reads carry them (Issues #253,
   *  #360 and #362). */
  const withAttachmentCount = (
    record: Record<string, unknown>,
    kind: "event" | "absence",
  ): Record<string, unknown> => {
    const files = liveOfKind(kind, String(record["id"]), "file").length;
    const links = liveOfKind(kind, String(record["id"]), "link").length;
    if (files === 0 && links === 0) return record;
    return {
      ...record,
      ...(files > 0 ? { attachmentCount: files } : {}),
      ...(links > 0 ? { linkCount: links } : {}),
      attachmentItems: liveAttachments(kind, String(record["id"])).map((a) => ({
        id: a.id,
        kind: a.kind ?? "file",
        name: a.fileName,
        ...(a.url ? { url: a.url } : {}),
      })),
    };
  };
  const softDeleteOwnerAttachments = (kind: "event" | "absence", id: string): void => {
    for (const attachment of attachmentsState.get(attachmentKey(kind, id)) ?? []) {
      attachment.deleted = true;
    }
  };

  /** The day's stored daily values, seeded from the fixture on
   *  first write (reads alone never copy them into the state). */
  const storedDaily = (date: string): DailyValueData[] => {
    let values = state.daily.get(date);
    if (!values) {
      values = devDay(date).dailyValues.map((v) => ({ ...v }));
      state.daily.set(date, values);
    }
    return values;
  };

  /** A stored value's target identity (target ids are unique
   *  across the fixture's groups and axes). */
  const targetKeyOf = (v: DailyValueData): string | null => v.targetId ?? v.targetRef?.id ?? null;

  /** The stored columns a written value lands in, per value type —
   *  the fixture's loose mirror of the server's validator. */
  const columnsFor = (
    itemDef: BootstrapData["itemDefinitions"][number],
    written: unknown,
  ): Partial<DailyValueData> => {
    switch (itemDef.valueType) {
      case "symbol":
      case "code":
        return {
          valueOptionId: itemDef.options.find((o) => o.code === written)?.id ?? null,
        };
      case "time":
        return { valueTime: written as string };
      case "time_range": {
        const range = written as { startsAt: string; endsAt: string };
        return { valueTime: range.startsAt, valueTimeEnd: range.endsAt };
      }
      case "text":
        return { valueText: written as string };
      case "number":
        return { valueNumber: written as number };
      case "boolean":
        return { valueBoolean: written as boolean };
      case "person":
        return { valuePersonId: written as string };
      default:
        return {};
    }
  };
  const devRange = async (input: {
    from: string;
    to: string;
    viewId: string;
  }): Promise<RangeData> => {
    const view =
      boot.views.find((v) => v.id === input.viewId) ?? (boot.views[0] as ViewDefinitionData);
    const dates = datesInRange(input.from, input.to);
    valueSeq = 0;
    const fullDays = dates.map((date) => {
      const base = devDay(date);
      return {
        ...base,
        events: state.events
          .flatMap((e) => {
            const origin = movementOrigin(e, String(e["startsOn"]));
            return origin?.date === date ? [e, origin.record] : [e];
          })
          .filter(
            (e) =>
              e["movementOrigin"] === true ||
              (typeof e["startsOn"] === "string" &&
                typeof e["endsOn"] === "string" &&
                (e["startsOn"] as string) <= date &&
                date <= (e["endsOn"] as string)),
          )
          .map((e) => withAttachmentCount(e, "event")),
        absences: state.absences
          .flatMap((a) => {
            const origin = movementOrigin(a, String(a["fromDate"]));
            return origin?.date === date ? [a, origin.record] : [a];
          })
          .filter(
            (a) =>
              a["movementOrigin"] === true ||
              (typeof a["fromDate"] === "string" &&
                typeof a["toDate"] === "string" &&
                (a["fromDate"] as string) <= date &&
                date <= (a["toDate"] as string)),
          )
          .map((a) => withAttachmentCount(a, "absence")),
        dailyValues: state.daily.get(date) ?? base.dailyValues,
      };
    });
    const fullUndecided: RangeData["undecided"] = [
      {
        month: "2026-11",
        events: [
          {
            id: "ev-undecided-month",
            kind: "event",
            title: "作品展",
            datePrecision: "month",
            startsOn: "2026-11-15",
            endsOn: "2026-11-15",
            certainty: "tentative",
            visibility: "family",
          },
        ],
      },
      {
        month: null,
        events: [
          {
            id: "ev-undecided-year",
            kind: "event",
            title: "研究発表会",
            datePrecision: "undecided",
            startsOn: "2026-04-01",
            endsOn: "2026-04-01",
            certainty: "tentative",
            visibility: "family",
          },
        ],
      },
    ];
    // A view's range is shaped the way the server shapes it
    // (schedule/src/range/actions.ts, over the platform's own
    // event filter): the columns and daily items are the
    // audience whitelist of @school-manage/calendar-types
    // (audienceColumns / audienceItems — duty columns and
    // staff-only items never reach a non-staff audience, and
    // an item reaches only as far as its defaultVisibility
    // says), the events are the platform filter's (isVisibleTo,
    // shaped nameless for a non-staff audience), and absences,
    // duty assignments and conflicts are staff dynamics that
    // never leave the staff views. The student table (Issue
    // #46) reads exactly this bundle. For a staff view every
    // one of these is the identity, as on the server.
    const staffView = view.audience === "staff";
    const rank = viewAudienceRank(view.audience as Audience);
    const itemSlices = boot.itemDefinitions.map((i) => ({
      id: i.id,
      defaultVisibility: i.defaultVisibility as Visibility,
    }));
    const keptColumns = audienceColumns(view.columns, itemSlices, rank);
    const keptItemIds = new Set(audienceItems(itemSlices, keptColumns, rank).map((i) => i.id));
    const publicEvent = (e: Record<string, unknown>): Record<string, unknown> => {
      const shaped: Record<string, unknown> = { ...e, assignees: [] };
      delete shaped["createdBy"];
      delete shaped["updatedBy"];
      // No attachment marks off the staff side (Issue #253 論点4).
      delete shaped["attachmentCount"];
      delete shaped["linkCount"];
      delete shaped["attachmentItems"];
      return shaped;
    };
    const shapeEvents = (events: Record<string, unknown>[]): Record<string, unknown>[] =>
      events
        .filter((e) => isVisibleTo(e["visibility"] as Visibility, view.audience as Audience))
        .map((e) => (staffView ? e : publicEvent(e)));
    const days = fullDays.map((day) => ({
      ...day,
      events: shapeEvents(day.events),
      absences: staffView ? day.absences : [],
      dutyAssignments: staffView ? day.dutyAssignments : [],
      dailyValues: day.dailyValues.filter((v) => keptItemIds.has(v.itemDefinitionId)),
    }));
    const undecided = fullUndecided.map((group) => ({
      ...group,
      events: shapeEvents(group.events),
    }));
    return {
      view: structuredClone({ ...view, columns: keptColumns }),
      from: input.from,
      to: input.to,
      days,
      undecided,
      eventValues: [],
      conflicts: staffView ? deriveConflicts(input.from, input.to) : [],
      dutyWarnings: [],
      monthNotes: monthNotesFor(view.id, input.from, input.to),
    } satisfies RangeData;
  };

  // The summary (Issue #47), derived exactly as the server
  // derives it (schedule/src/summary/actions.ts): the view's
  // aggregatable daily-item columns, the days' types from the
  // fixture's day records, each value's counts read off its
  // option's counts_as condition, and the pure summarizeRange
  // over all of it — so the dev screens show the same numbers
  // the real read would.
  const devSummary = async (input: {
    from: string;
    to: string;
    viewId: string;
  }): Promise<SummaryData> => {
    const view = boot.views.find((v) => v.id === input.viewId);
    if (!view) {
      throw new Error(`view definition not found: ${input.viewId}`);
    }
    const itemById = new Map(boot.itemDefinitions.map((i) => [i.id, i]));
    const items: ItemDefinitionData[] = [];
    const seenItemIds = new Set<string>();
    for (const column of view.columns) {
      if (column.sourceKind !== "daily_item" || !column.itemDefinitionId) continue;
      if (seenItemIds.has(column.itemDefinitionId)) continue;
      const item = itemById.get(column.itemDefinitionId);
      if (!item || item.isActive === false || !item.isAggregatable) continue;
      seenItemIds.add(item.id);
      items.push(item);
    }
    const countsByOptionId = new Map<string, boolean>();
    for (const item of items) {
      for (const option of item.options) {
        const countsAs = option.countsAs;
        countsByOptionId.set(
          option.id,
          countsAs === true ||
            (countsAs !== null &&
              typeof countsAs === "object" &&
              Object.values(countsAs).some((v) => v === true)),
        );
      }
    }
    const itemIds = new Set(items.map((i) => i.id));
    const dates = datesInRange(input.from, input.to);
    const days = dates.map((date) => ({
      date,
      dayType: devDay(date).day["dayType"] as DayType,
    }));
    const values = dates.flatMap((date) =>
      (state.daily.get(date) ?? devDay(date).dailyValues)
        .filter((v) => itemIds.has(v.itemDefinitionId))
        .map((v) => ({
          date,
          itemId: v.itemDefinitionId,
          targetId: v.targetRef
            ? `${v.targetRef.axis}:${v.targetRef.id}`
            : v.targetId
              ? `app:${v.targetId}`
              : null,
          counts: v.valueOptionId !== null && (countsByOptionId.get(v.valueOptionId) ?? false),
        })),
    );
    const targets = [
      ...GRADES.map((g) => ({ targetId: `grade:${g.id}`, name: g.name })),
      ...boot.targetGroups.flatMap((group) =>
        group.targets.map((t) => ({ targetId: `app:${t.id}`, name: t.name })),
      ),
    ];
    const result = summarizeRange({
      days,
      items: items.map((item) => ({
        itemId: item.id,
        name: item.name,
        gradeLunch: isGradeLunch(item),
      })),
      values,
      targets,
    });
    return { from: input.from, to: input.to, viewId: view.id, ...result };
  };

  const api: ScheduleApi = {
    async getBootstrap() {
      return bootstrapNow();
    },
    async logout() {
      // No session exists to end in the fixture world (Issue #131);
      // the screen's move to /platform/login is the caller's own step.
    },
    async getRange(input) {
      return devRange(input);
    },
    async getDayGantt({ date }) {
      const { day, holidays } = devDay(date);
      return structuredClone({
        date,
        day: {
          dayType: String(day["dayType"]),
          dayTypeLabel: null,
          dayScheduleId: (day["dayScheduleId"] as string | null) ?? null,
        },
        holidays: holidays.map((holiday) => ({ name: String(holiday["name"]) })),
        // The server's own shaping, so a leave's words stay behind here too.
        ...dayGanttEntries(date, state.events, state.absences, boot.kindTemplates),
      });
    },
    async getSummary(input) {
      return devSummary(input);
    },
    async createEvent(input): Promise<RelaySaveResult> {
      // The platform stamps the record's own meta onto a
      // create — the school, who wrote it and through what —
      // and answers with the stored record whole; the dev
      // adapter answers the same way.
      const record: Record<string, unknown> = {
        schoolId: "dev-school",
        createdBy: "dev-user",
        updatedBy: "dev-user",
        updatedVia: "schedule",
        ...input.event,
        revision: 1,
      };
      // The platform keeps the confirmation stamps consistent
      // with the certainty (Issue #85); the dev adapter answers
      // the same way instead of trusting what the form sent.
      if (record["certainty"] === "confirmed") {
        record["confirmedBy"] = "dev-user";
        record["confirmedAt"] = new Date().toISOString();
      } else {
        record["confirmedBy"] = null;
        record["confirmedAt"] = null;
      }
      state.events.push(record);
      return { record, values: [] };
    },
    async updateEvent(input): Promise<RelaySaveResult> {
      const index = state.events.findIndex((e) => e["id"] === input.id);
      if (index < 0) throw new Error(`event not found: ${input.id}`);
      const existing = state.events[index] as Record<string, unknown>;
      const record: Record<string, unknown> = {
        ...input.event,
        id: input.id,
        revision: input.revision + 1,
        // An omitted text style keeps the stored one, as on
        // the platform (Issue #250).
        textColor:
          input.event["textColor"] === undefined
            ? (existing["textColor"] ?? null)
            : input.event["textColor"],
        movementOrigin: undefined,
        movedFrom:
          input.event["movedFrom"] === undefined ? existing["movedFrom"] : input.event["movedFrom"],
        cancelled: input.event["cancelled"] ?? existing["cancelled"] ?? false,
        bold: input.event["bold"] === undefined ? (existing["bold"] ?? false) : input.event["bold"],
        // An omitted badge keeps the stored one too (Issue #251).
        badgeId:
          input.event["badgeId"] === undefined
            ? (existing["badgeId"] ?? null)
            : input.event["badgeId"],
      };
      if (record["certainty"] === "confirmed") {
        if (existing["certainty"] === "confirmed" && existing["confirmedBy"]) {
          record["confirmedBy"] = existing["confirmedBy"];
          record["confirmedAt"] = existing["confirmedAt"];
        } else {
          record["confirmedBy"] = "dev-user";
          record["confirmedAt"] = new Date().toISOString();
        }
      } else {
        record["confirmedBy"] = null;
        record["confirmedAt"] = null;
      }
      state.events[index] = record;
      return { record, values: null };
    },
    async deleteEvent(input) {
      state.events = state.events.filter((e) => e["id"] !== input.id);
      softDeleteOwnerAttachments("event", input.id);
      return { deleted: true as const };
    },
    async createAbsence(input): Promise<RelaySaveResult> {
      const record = {
        schoolId: "dev-school",
        updatedBy: "dev-user",
        updatedVia: "schedule",
        ...input.absence,
        revision: 1,
        createdBy: "dev-user",
        confirmedBy: null,
        confirmedAt: null,
      };
      state.absences.push(record);
      return { record, values: [] };
    },
    async updateAbsence(input): Promise<RelaySaveResult> {
      const index = state.absences.findIndex((a) => a["id"] === input.id);
      if (index < 0) throw new Error(`absence not found: ${input.id}`);
      const existing = state.absences[index] as Record<string, unknown>;
      // An omitted roleId / groupId keeps the stored value, as
      // on the platform (Issue #204); an explicit null clears.
      const record = {
        ...input.absence,
        id: input.id,
        revision: input.revision + 1,
        roleId:
          input.absence["roleId"] === undefined
            ? (existing["roleId"] ?? null)
            : input.absence["roleId"],
        groupId:
          input.absence["groupId"] === undefined
            ? (existing["groupId"] ?? null)
            : input.absence["groupId"],
        // An omitted text style keeps the stored one, as on
        // the platform (Issue #250).
        textColor:
          input.absence["textColor"] === undefined
            ? (existing["textColor"] ?? null)
            : input.absence["textColor"],
        movementOrigin: undefined,
        movedFrom:
          input.absence["movedFrom"] === undefined
            ? existing["movedFrom"]
            : input.absence["movedFrom"],
        cancelled: input.absence["cancelled"] ?? existing["cancelled"] ?? false,
        bold:
          input.absence["bold"] === undefined ? (existing["bold"] ?? false) : input.absence["bold"],
        badgeId:
          input.absence["badgeId"] === undefined
            ? (existing["badgeId"] ?? null)
            : input.absence["badgeId"],
      };
      state.absences[index] = record;
      return { record, values: null };
    },
    async deleteAbsence(input) {
      state.absences = state.absences.filter((a) => a["id"] !== input.id);
      softDeleteOwnerAttachments("absence", input.id);
      return { deleted: true as const };
    },
    async setDailyValue(input) {
      const itemDef = boot.itemDefinitions.find((i) => i.id === input.itemDefinitionId);
      if (!itemDef) throw new Error(`item definition not found: ${input.itemDefinitionId}`);
      const values = storedDaily(input.date);
      const targetKey = input.target?.id ?? null;
      const columns = columnsFor(itemDef, input.value);
      const existing = values.find(
        (v) => v.itemDefinitionId === itemDef.id && targetKeyOf(v) === targetKey,
      );
      if (existing) {
        Object.assign(existing, {
          valueText: null,
          valueTime: null,
          valueTimeEnd: null,
          valueNumber: null,
          valueBoolean: null,
          valueOptionId: null,
          valuePersonId: null,
          ...columns,
          // A style field the call leaves out keeps the value
          // it stands in, as the server's rule goes (Issue
          // #250).
          ...(input.textColor !== undefined ? { textColor: input.textColor } : {}),
          ...(input.bold !== undefined ? { bold: input.bold } : {}),
          ...(input.badgeId !== undefined ? { badgeId: input.badgeId } : {}),
        });
        return existing;
      }
      const stored = value({
        date: input.date,
        itemDefinitionId: itemDef.id,
        targetId: input.target?.axis === "app" ? input.target.id : null,
        targetRef:
          input.target && input.target.axis !== "app"
            ? { axis: input.target.axis, id: input.target.id }
            : null,
        textColor: input.textColor ?? null,
        bold: input.bold ?? false,
        badgeId: input.badgeId ?? null,
        ...columns,
      });
      values.push(stored);
      return stored;
    },
    async deleteDailyValue(input) {
      const values = storedDaily(input.date);
      const targetKey = input.target?.id ?? null;
      const index = values.findIndex(
        (v) => v.itemDefinitionId === input.itemDefinitionId && targetKeyOf(v) === targetKey,
      );
      if (index < 0) throw new Error("daily value not found");
      values.splice(index, 1);
      return { deleted: true as const };
    },
    // The quick-entry popover's item step (Issue #36): a record's
    // additional items, held in memory like the rest of the state
    // and rewritten as one set, as the server's action does.
    async getEventValues(input) {
      return structuredClone(state.eventValues.get(input.subjectId) ?? []);
    },
    async setEventValues(input) {
      const rows: EventValueData[] = input.values.map((entry) => {
        const itemDef = DEV_BOOTSTRAP.itemDefinitions.find((i) => i.id === entry.itemDefinitionId);
        if (!itemDef) throw new Error(`item definition not found: ${entry.itemDefinitionId}`);
        const columns = columnsFor(itemDef, entry.value);
        return {
          id: `evv-${++eventValueSeq}`,
          itemDefinitionId: entry.itemDefinitionId,
          targetId: entry.target?.axis === "app" ? entry.target.id : null,
          targetRef:
            entry.target && entry.target.axis !== "app"
              ? { axis: entry.target.axis, id: entry.target.id }
              : null,
          valueText: columns.valueText ?? null,
          valueTime: columns.valueTime ?? null,
          valueTimeEnd: columns.valueTimeEnd ?? null,
          valueNumber: columns.valueNumber ?? null,
          valueBoolean: columns.valueBoolean ?? null,
          valueOptionId: columns.valueOptionId ?? null,
          valuePersonId: columns.valuePersonId ?? null,
        };
      });
      state.eventValues.set(input.subjectId, rows);
      return structuredClone(rows);
    },

    // Attachments (Issue #253): the fixture's loose mirror of
    // the platform's rules — the same limits and the same
    // messages, the type judged from the extension and the
    // leading bytes, as the platform judges it.
    async listAttachments(input) {
      return liveAttachments(input.subjectKind, input.subjectId).map((a) =>
        structuredClone(attachmentMeta(a)),
      );
    },
    async uploadAttachment(input) {
      const live = liveOfKind(input.subjectKind, input.subjectId, "file");
      if (live.length >= 5) throw new Error("添付は1件に5つまでです");
      if (input.file.size > 10 * 1024 * 1024) {
        throw new Error("ファイルは1つ10MBまでです");
      }
      const bytes = new Uint8Array(await input.file.arrayBuffer());
      const name = input.file.name;
      const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
      const prefix = (list: number[]): boolean => list.every((b, i) => bytes[i] === b);
      const contains = (text: string): boolean =>
        new TextDecoder("latin1").decode(bytes).includes(text);
      let contentType: string | null = null;
      if (prefix([0x25, 0x50, 0x44, 0x46, 0x2d]) && ext === "pdf") {
        contentType = "application/pdf";
      } else if (prefix([0xff, 0xd8, 0xff]) && (ext === "jpg" || ext === "jpeg")) {
        contentType = "image/jpeg";
      } else if (prefix([0x89, 0x50, 0x4e, 0x47]) && ext === "png") {
        contentType = "image/png";
      } else if (
        prefix([0x50, 0x4b, 0x03, 0x04]) &&
        ext === "docx" &&
        contains("word/document.xml")
      ) {
        contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      } else if (
        prefix([0x50, 0x4b, 0x03, 0x04]) &&
        ext === "xlsx" &&
        contains("xl/workbook.xml")
      ) {
        contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      } else if (
        prefix([0x50, 0x4b, 0x03, 0x04]) &&
        ext === "pptx" &&
        contains("ppt/presentation.xml")
      ) {
        contentType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
      } else if (prefix([0xd0, 0xcf, 0x11, 0xe0]) && ext === "doc") {
        contentType = "application/msword";
      } else if (prefix([0xd0, 0xcf, 0x11, 0xe0]) && ext === "xls") {
        contentType = "application/vnd.ms-excel";
      } else if (prefix([0xd0, 0xcf, 0x11, 0xe0]) && ext === "ppt") {
        contentType = "application/vnd.ms-powerpoint";
      }
      if (!contentType) {
        throw new Error(
          "添付できるのは PDF・画像（JPEG・PNG）・Word・Excel・PowerPoint のファイルだけです",
        );
      }
      const meta: DevAttachment = {
        id: `att-${++attachmentSeq}`,
        ownerKind: input.subjectKind,
        ownerId: input.subjectId,
        fileName: name,
        contentType,
        sizeBytes: input.file.size,
        createdBy: "dev-user",
        createdAt: new Date().toISOString(),
        deleted: false,
        contentUrl: blobUrl(new TextDecoder("latin1").decode(bytes), contentType),
      };
      const key = attachmentKey(input.subjectKind, input.subjectId);
      attachmentsState.set(key, [...(attachmentsState.get(key) ?? []), meta]);
      return structuredClone(attachmentMeta(meta));
    },
    async addAttachmentLink(input) {
      const url = linkUrlOf(input.url);
      if (url === null) {
        throw new Error("リンクは http:// か https:// で始まる URL を入れてください");
      }
      if (liveOfKind(input.subjectKind, input.subjectId, "link").length >= MAX_LINKS_PER_ENTRY) {
        throw new Error(`リンクは1件に${MAX_LINKS_PER_ENTRY}個までです`);
      }
      const meta: DevAttachment = {
        id: `att-${++attachmentSeq}`,
        ownerKind: input.subjectKind,
        ownerId: input.subjectId,
        kind: "link",
        url,
        fileName: input.name.trim(),
        contentType: "",
        sizeBytes: 0,
        createdBy: "dev-user",
        createdAt: new Date().toISOString(),
        deleted: false,
        contentUrl: "about:blank",
      };
      const key = attachmentKey(input.subjectKind, input.subjectId);
      attachmentsState.set(key, [...(attachmentsState.get(key) ?? []), meta]);
      return structuredClone(attachmentMeta(meta));
    },
    async removeAttachment(input) {
      for (const list of attachmentsState.values()) {
        const found = list.find((a) => a.id === input.id && !a.deleted);
        if (found) {
          found.deleted = true;
          return { deleted: true as const };
        }
      }
      throw new Error(`attachment not found: ${input.id}`);
    },
    async restoreAttachment(input) {
      for (const list of attachmentsState.values()) {
        const found = list.find((a) => a.id === input.id);
        if (found) {
          found.deleted = false;
          return structuredClone(attachmentMeta(found));
        }
      }
      throw new Error(`attachment not found: ${input.id}`);
    },
    async moveAttachments(input) {
      const fromKey = attachmentKey(input.fromKind, input.fromId);
      const standing = attachmentsState.get(fromKey) ?? [];
      const moving = standing.filter((a) => !a.deleted && input.ids.includes(a.id));
      if (moving.length !== input.ids.length) {
        throw new Error("attachment not found");
      }
      attachmentsState.set(
        fromKey,
        standing.filter((a) => !moving.includes(a)),
      );
      for (const attachment of moving) {
        attachment.ownerKind = input.toKind;
        attachment.ownerId = input.toId;
      }
      const toKey = attachmentKey(input.toKind, input.toId);
      attachmentsState.set(toKey, [...(attachmentsState.get(toKey) ?? []), ...moving]);
      return moving.map((a) => structuredClone(attachmentMeta(a)));
    },
    attachmentContentUrl(id) {
      for (const list of attachmentsState.values()) {
        const found = list.find((a) => a.id === id);
        if (found) return found.contentUrl;
      }
      return "about:blank";
    },

    async previewRotation(input) {
      // A stopped duty generates nothing (Issue #86), as on the
      // server: the preview refuses rather than planning cells
      // the apply would never write.
      if (!dutyDayActive()) {
        throw new Error(`duty definition is not active: ${input.dutyDefinitionId}`);
      }
      return datesInRange(input.from, input.to)
        .filter((date) => isClassDay(date))
        .map((date) => {
          const existing = ensureAssignment(date);
          const personId = rotationHolder(date);
          const action =
            !existing || existing.personId === null
              ? ("create" as const)
              : existing.origin === "auto" && existing.personId !== personId
                ? ("replace" as const)
                : ("keep" as const);
          return {
            date,
            slot: "all_day",
            personId,
            action: existing ? action : ("create" as const),
            existing: existing ? structuredClone(existing) : null,
          };
        });
    },

    async applyRotation(input) {
      if (!dutyDayActive()) {
        throw new Error(`duty definition is not active: ${input.dutyDefinitionId}`);
      }
      let created = 0;
      let updated = 0;
      let skipped = 0;
      const result: DutyAssignmentData[] = [];
      for (const date of datesInRange(input.from, input.to)) {
        if (!isClassDay(date)) continue;
        const personId = rotationHolder(date);
        const existing = assignments.get(date);
        if (!existing) {
          const assignment = ensureAssignment(date) as DutyAssignmentData;
          created += 1;
          result.push(structuredClone(assignment));
          continue;
        }
        if (existing.origin === "auto" && existing.personId !== personId) {
          existing.personId = personId;
          updated += 1;
        } else {
          skipped += 1;
        }
        result.push(structuredClone(existing));
      }
      return { created, updated, skipped, assignments: result };
    },

    async rebuildDutyAssignments() {
      // The development fixture has no day-type changes to
      // reconcile: the rebuild reports nothing moved, as the
      // server does when nothing changed (Issue #215).
      return {
        from: "2026-11-02",
        results: [],
        totals: { created: 0, updated: 0, removed: 0 },
      };
    },

    async proposeDutyChange(input) {
      const a = findAssignment(input.assignmentAId);
      const b = input.assignmentBId ? findAssignment(input.assignmentBId) : null;
      changeSeq += 1;
      const change: DutyChangeData = {
        id: `change-${changeSeq}`,
        dutyDefinitionId: a.dutyDefinitionId,
        kind: input.kind,
        assignmentAId: a.id,
        assignmentBId: b?.id ?? null,
        fromPersonId: a.personId,
        toPersonId: input.kind === "swap" ? (b?.personId ?? null) : (input.toPersonId ?? null),
        reason: input.reason ?? "",
        requestedBy: "dev-user",
        approvedBy: null,
        status: "proposed",
        createdAt: new Date().toISOString(),
        appliedAt: null,
      };
      changes.push(change);
      return structuredClone(change);
    },

    async applyDutyChange(input) {
      const change = changes.find((c) => c.id === input.id);
      if (!change) throw new Error(`duty change not found: ${input.id}`);
      const a = findAssignment(change.assignmentAId);
      if (change.kind === "swap" && change.assignmentBId) {
        const b = findAssignment(change.assignmentBId);
        const holder = a.personId;
        a.personId = b.personId;
        b.personId = holder;
        a.origin = "swap";
        b.origin = "swap";
      } else {
        a.personId = change.toPersonId;
        a.origin = "swap";
      }
      change.status = "applied";
      change.approvedBy = "dev-user";
      change.appliedAt = new Date().toISOString();
      return structuredClone(change);
    },

    async declineDutyChange(input) {
      const change = changes.find((c) => c.id === input.id);
      if (!change) throw new Error(`duty change not found: ${input.id}`);
      change.status = "declined";
      change.approvedBy = "dev-user";
      return structuredClone(change);
    },

    async deleteDutyChange(input) {
      // The changes stand in the order they were proposed; the
      // replay needs the order they were applied in.
      const index = changes.findIndex((c) => c.id === input.id);
      const deleted = changes[index];
      if (!deleted) throw new Error(`duty change not found: ${input.id}`);
      const moved: DutyAssignmentData[] = [];
      if (deleted.status === "applied") {
        const applied = changes
          .filter((c) => c.status === "applied")
          .sort((x, y) => (x.appliedAt ?? "").localeCompare(y.appliedAt ?? ""));
        const { holders, rewritten } = removeDutyChange(applied, deleted.id);
        for (const { id, ...names } of rewritten) {
          Object.assign(changes.find((c) => c.id === id) as DutyChangeData, names);
        }
        for (const holder of holders) {
          const a = findAssignment(holder.assignmentId);
          if (a.origin !== "swap" || a.personId !== holder.before) continue;
          const origin = holder.swapped ? "swap" : "manual";
          if (a.personId === holder.personId && a.origin === origin) continue;
          a.personId = holder.personId;
          a.origin = origin;
          moved.push(a);
        }
      }
      changes.splice(index, 1);
      return structuredClone({ deleted, assignments: moved });
    },

    async getDutyChanges() {
      return structuredClone([...changes].reverse());
    },

    async getDutyConflicts(input) {
      return deriveConflicts(input.from, input.to);
    },

    async waiveConflict(input) {
      waivers.add(`${input.assignmentId}|${input.absenceId}`);
      return { waived: true };
    },

    async getDutyAssignments(input) {
      if (input.dutyDefinitionId && input.dutyDefinitionId !== "duty-day") return [];
      return datesInRange(input.from, input.to).flatMap((date) => {
        const assignment = ensureAssignment(date);
        return assignment ? [structuredClone(assignment)] : [];
      });
    },

    async getDutyChangeCandidates(input) {
      const a = findAssignment(input.assignmentId);
      const absent = new Set(
        ABSENCES.filter((x) => x.fromDate <= a.date && a.date <= x.toDate).map((x) => x.staffId),
      );
      const roster = STAFF.map((s) => s.id);
      const start = a.personId ? roster.indexOf(a.personId) : -1;
      const ordered: string[] = [];
      for (let step = 1; step <= roster.length; step += 1) {
        const id = roster[(start + step) % roster.length] as string;
        if (id !== a.personId && !absent.has(id)) ordered.push(id);
      }
      return ordered;
    },

    // --- Issue #39: the settings screens and the queue ---------

    async getDefinitions() {
      return definitionSetNow();
    },

    async upsertItemDefinition(input) {
      const stored = boot.itemDefinitions.find((i) => i.id === String(input["id"]));
      // 入力時の補足, as the server keeps it (Issue #249): sent
      // nothing, the stored line stays; an empty line is none.
      const rawHint = input["inputHint"];
      const inputHint =
        rawHint === undefined
          ? (stored?.inputHint ?? null)
          : typeof rawHint === "string" && rawHint.trim() !== ""
            ? rawHint.trim()
            : null;
      const saved: ItemDefinitionData = {
        id: String(input["id"]),
        key: String(input["key"]),
        name: String(input["name"]),
        valueType: String(input["valueType"]),
        targetGroupId: (input["targetGroupId"] as string | null) ?? null,
        targetPlatformAxis: (input["targetPlatformAxis"] as string | null) ?? null,
        granularity: String(input["granularity"]),
        defaultVisibility: String(input["defaultVisibility"]),
        isActive: input["isActive"] !== false,
        inputHint,
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
        options: ((input["options"] as ItemDefinitionData["options"] | undefined) ?? []).map(
          (o) => ({ ...o }),
        ),
      };
      boot.itemDefinitions = [...boot.itemDefinitions.filter((i) => i.id !== saved.id), saved].sort(
        (a, b) => a.sort - b.sort,
      );
      return structuredClone(saved);
    },

    async deleteItemDefinition(input) {
      // The server refuses with a 409 when a view column still
      // uses the item, naming the views (Issue #88); the refusal
      // reaches the screen as-is here too.
      const usedByNames = [
        ...new Set(
          boot.views
            .filter((v) => v.columns.some((c) => c.itemDefinitionId === input.id))
            .map((v) => v.name),
        ),
      ].sort();
      if (usedByNames.length > 0) {
        throw new Error(
          `この項目はビューで使われているので削除できません（使われているビュー：${usedByNames.join("、")}）`,
        );
      }
      boot.itemDefinitions = boot.itemDefinitions.filter((i) => i.id !== input.id);
      return { deleted: true as const };
    },

    async upsertTargetGroup(input) {
      const existing = boot.targetGroups.find((g) => g.id === input["id"]);
      const saved = {
        id: String(input["id"]),
        key: String(input["key"]),
        name: String(input["name"]),
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
        targets: existing?.targets ?? [],
      };
      boot.targetGroups = [...boot.targetGroups.filter((g) => g.id !== saved.id), saved].sort(
        (a, b) => a.sort - b.sort,
      );
      return structuredClone(saved);
    },

    async deleteTargetGroup(input) {
      boot.targetGroups = boot.targetGroups.filter((g) => g.id !== input.id);
      return { deleted: true as const };
    },

    async upsertTarget(input) {
      const group = boot.targetGroups.find((g) => g.id === input["targetGroupId"]);
      if (!group) throw new Error(`target group not found: ${String(input["targetGroupId"])}`);
      const saved = {
        id: String(input["id"]),
        targetGroupId: group.id,
        code: (input["code"] as string | null) ?? null,
        name: String(input["name"]),
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
      };
      group.targets = [...group.targets.filter((t) => t.id !== saved.id), saved].sort(
        (a, b) => a.sort - b.sort,
      );
      return structuredClone(saved);
    },

    async deleteTarget(input) {
      for (const group of boot.targetGroups) {
        group.targets = group.targets.filter((t) => t.id !== input.id);
      }
      return { deleted: true as const };
    },

    async upsertLocation(input) {
      const saved: LocationData = {
        id: String(input["id"]),
        name: String(input["name"]),
        kind: (input["kind"] as string | null) ?? null,
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
        isActive: input["isActive"] !== false,
      };
      const index = locationsState.findIndex((l) => l.id === saved.id);
      if (index >= 0) locationsState[index] = saved;
      else locationsState.push(saved);
      locationsState.sort((a, b) => a.sort - b.sort);
      return structuredClone(saved);
    },

    async deleteLocation(input) {
      const index = locationsState.findIndex((l) => l.id === input.id);
      if (index >= 0) locationsState.splice(index, 1);
      return { deleted: true as const };
    },

    async upsertBadgeDefinition(input) {
      const saved: BadgeDefinitionData = {
        id: String(input["id"]),
        label: String(input["label"]),
        color: String(input["color"]),
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
      };
      const index = badgesState.findIndex((b) => b.id === saved.id);
      if (index >= 0) badgesState[index] = saved;
      else badgesState.push(saved);
      badgesState.sort((a, b) => a.sort - b.sort);
      return structuredClone(saved);
    },

    async getBadgeUsage(input) {
      // The dev mirror of the server's count: the records and
      // the stored daily values of this adapter instance.
      let events = 0;
      let absences = 0;
      let dailyValues = 0;
      for (const event of state.events) if (event["badgeId"] === input.id) events += 1;
      for (const absence of state.absences) if (absence["badgeId"] === input.id) absences += 1;
      for (const values of state.daily.values())
        for (const v of values) if (v.badgeId === input.id) dailyValues += 1;
      return { events, absences, dailyValues };
    },

    async deleteBadgeDefinition(input) {
      const index = badgesState.findIndex((b) => b.id === input.id);
      if (index >= 0) badgesState.splice(index, 1);
      // The badge comes off every entry that wore it, as on
      // the server (Issue #251).
      for (const event of state.events) if (event["badgeId"] === input.id) event["badgeId"] = null;
      for (const absence of state.absences)
        if (absence["badgeId"] === input.id) absence["badgeId"] = null;
      for (const values of state.daily.values())
        for (const v of values) if (v.badgeId === input.id) v.badgeId = null;
      return { deleted: true as const };
    },

    async saveSettings(input) {
      settingsState = {
        inputOpener: input.inputOpener,
        dutyConflictAbsenceKinds:
          input.dutyConflictAbsenceKinds !== undefined
            ? input.dutyConflictAbsenceKinds
            : settingsState.dutyConflictAbsenceKinds,
        // Kept when the save leaves it out, as on the server
        // (Issue #267).
        spanStyle: input.spanStyle ?? settingsState.spanStyle ?? "line",
        nameMarkStyle: input.nameMarkStyle ?? settingsState.nameMarkStyle ?? "rounded",
        requestVisibility:
          input.requestVisibility ?? settingsState.requestVisibility ?? "requester_and_editors",
      };
      return structuredClone(settingsState);
    },

    async applyStandardSetup() {
      // The fixture school already carries the elementary
      // standard setup (its views are built from the shared
      // definition), so — as on the real store, which inserts
      // only what is missing — nothing is inserted here.
      return {
        schoolType: "elementary" as const,
        preset: "elementary_bus",
        insertedTargetGroups: 0,
        insertedTargets: 0,
        insertedItemDefinitions: 0,
        skippedItemKeys: boot.itemDefinitions.map((i) => i.key),
        insertedViews: 0,
        skippedViewNames: boot.views.map((v) => v.name),
        insertedDutyDefinitions: 0,
        insertedKindTemplates: 0,
        mastersCreated: { grades: 0, dayPatterns: 0 },
      };
    },

    async applyPreset(input) {
      // The fixture school already carries the elementary-bus
      // preset, so — as on the real store, which skips keys the
      // school already has — the elementary presets change
      // nothing here. The junior-high preset adds its signature
      // club items and axis when they are missing; the axis
      // ships without targets, as the server's preset ships it
      // (schedule/src/definitions/presets.ts) — the school adds
      // its own clubs as targets.
      if (input.preset === "junior_high") {
        if (!boot.targetGroups.some((g) => g.key === "club")) {
          boot.targetGroups.push({
            id: "tg-club",
            key: "club",
            name: "部活動",
            sort: 2,
            targets: [],
          });
        }
        // The preset's two club items, as the server's preset
        // ships them: the whole-school 部活動 and the per-club
        // 部活動（部別）whose axis the transposed table rows on.
        if (!boot.itemDefinitions.some((i) => i.key === "club_day")) {
          boot.itemDefinitions.push(
            item("item-club-day", "club_day", "部活動", "symbol", 9, {
              options: clubOptions("club-day"),
            }),
          );
        }
        if (!boot.itemDefinitions.some((i) => i.key === "club_activity")) {
          boot.itemDefinitions.push(
            item("item-club-activity", "club_activity", "部活動（部別）", "symbol", 10, {
              targetGroupId: "tg-club",
              defaultVisibility: "staff_only",
              options: clubOptions("club-activity"),
            }),
          );
        }
      }
      return definitionSetNow();
    },

    async upsertViewDefinition(input) {
      const viewId = String(input["id"]);
      const saved: ViewDefinitionData = {
        id: viewId,
        name: String(input["name"]),
        layout: String(input["layout"]),
        layoutParams: (input["layoutParams"] as Record<string, unknown> | null) ?? null,
        audience: String(input["audience"]),
        periodScope: String(input["periodScope"]),
        printSettings: (input["printSettings"] as Record<string, unknown> | null) ?? null,
        // An edit never touches the archived flag, as on the
        // server: only setViewArchived moves a view off the list
        // or back onto it (Issue #87).
        isArchived: boot.views.find((v) => v.id === viewId)?.isArchived ?? false,
        columns: ((input["columns"] as ViewDefinitionData["columns"] | undefined) ?? []).map(
          (c) => ({ ...c, viewDefinitionId: viewId }),
        ),
      };
      boot.views = [...boot.views.filter((v) => v.id !== saved.id), saved];
      return structuredClone(saved);
    },

    async deleteViewDefinition(input) {
      // The server refuses with a 409 when the view has issued
      // publications (the versions must keep naming their view);
      // the refusal names archiving as the way to retire the
      // view instead (Issue #87).
      if (publications.some((p) => p.viewDefinitionId === input.id)) {
        throw new Error("発行した版があるビューは削除できません。一覧から外すことはできます");
      }
      boot.views = boot.views.filter((v) => v.id !== input.id);
      return { deleted: true as const };
    },

    async setViewArchived(input) {
      const view = boot.views.find((v) => v.id === input.id);
      if (!view) throw new Error(`view definition not found: ${input.id}`);
      view.isArchived = input.archived;
      return structuredClone(view);
    },

    // One column's width (Issue #223): the write lands on the
    // adapter's view, and the next getRange reads it back —
    // the server's contract.
    async updateViewColumnWidth(input) {
      const view = boot.views.find((v) => v.id === input.viewId);
      const column = view?.columns.find((c) => c.id === input.columnId);
      if (!view || !column) {
        throw new Error(`view column not found: ${input.viewId}/${input.columnId}`);
      }
      column.widthHint = input.widthHint;
      return structuredClone(column);
    },

    // The dated column's width (Issue #315): merged into the
    // adapter's view's layout params (or taken out, for null),
    // the rest of them untouched — the server's contract.
    async updateViewDateColumnWidth(input) {
      const view = boot.views.find((v) => v.id === input.viewId);
      if (!view) throw new Error(`view definition not found: ${input.viewId}`);
      const params = { ...(view.layoutParams ?? {}) };
      if (input.dateColumnWidth === null) delete params["dateColumnWidth"];
      else params["dateColumnWidth"] = input.dateColumnWidth;
      view.layoutParams = params;
      return structuredClone(view);
    },

    // A view's month notes (Issue #46): the write lands in the
    // adapter's note store, and the next getRange for that view
    // and month reads it back — the server's contract, with the
    // same normalisation (a blank goal is no goal).
    // One day's entry order (Issue #178): the write merges
    // into the day's saved sequence in the adapter's store,
    // and the next getRange reads it back — the server's
    // contract. A save naming `replace` (Issue #224, the
    // undo's) stores exactly the sent sequence instead, as
    // the server's does; a replacement naming a `scope`
    // rewrites only the scoped entries' slots. The server's
    // refusals are kept here too: a replacement names its
    // scope, and its entries stay within it.
    async setDayEntryOrder(input) {
      if (input.replace && !input.scope) {
        throw new Error("a replacement must name its scope");
      }
      if (input.scope) {
        const key = (entry: { kind: string; id: string }): string => `${entry.kind}:${entry.id}`;
        const scopeKeys = new Set(input.scope.map(key));
        if (scopeKeys.size !== input.scope.length) {
          throw new Error("scope must not repeat an entry");
        }
        if (!input.entries.every((entry) => scopeKeys.has(key(entry)))) {
          throw new Error("entries must stay within the named scope");
        }
      }
      entryOrders.set(
        input.date,
        input.replace
          ? input.scope
            ? replaceScopedEntryOrder(
                entryOrders.get(input.date) ?? [],
                structuredClone(input.entries),
                structuredClone(input.scope),
              )
            : structuredClone(input.entries)
          : mergeEntryOrder(entryOrders.get(input.date) ?? [], structuredClone(input.entries)),
      );
      return { saved: true as const };
    },

    async setViewMonthNote(input) {
      const view = boot.views.find((v) => v.id === input.viewId);
      if (!view) throw new Error(`view definition not found: ${input.viewId}`);
      const goal = (text: string | null): string | null => {
        const trimmed = text?.trim() ?? "";
        return trimmed === "" ? null : trimmed;
      };
      const note: ViewMonthNoteData = {
        month: input.month,
        lifeGoal: goal(input.lifeGoal),
        healthGoal: goal(input.healthGoal),
      };
      monthNotes.set(`${input.viewId}|${input.month}`, note);
      return structuredClone(note);
    },

    async upsertDutyDefinition(input) {
      const saved = {
        id: String(input["id"]),
        name: String(input["name"]),
        granularity: String(input["granularity"]),
        applicablePeriod: String(input["applicablePeriod"]),
        applicableStartsOn: (input["applicableStartsOn"] as string | null) ?? null,
        applicableEndsOn: (input["applicableEndsOn"] as string | null) ?? null,
        targetGroupId: (input["targetGroupId"] as string | null) ?? null,
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
        isActive: input["isActive"] !== false,
        rotation:
          (input["rotation"] as { personIds: string[]; changeWeekdays: string[] | null } | null) ??
          null,
        periods: (input["periods"] as DutyPeriodData[] | undefined) ?? [],
      };
      boot.dutyDefinitions = [...boot.dutyDefinitions.filter((d) => d.id !== saved.id), saved].sort(
        (a, b) => a.sort - b.sort,
      );
      return structuredClone(saved);
    },

    async deleteDutyDefinition(input) {
      boot.dutyDefinitions = boot.dutyDefinitions.filter((d) => d.id !== input.id);
      return { deleted: true as const };
    },

    async upsertKindTemplate(input) {
      const saved = {
        id: String(input["id"]),
        key: String(input["key"]),
        name: String(input["name"]),
        subjectKind: String(input["subjectKind"]) as "event" | "absence",
        kindCode: String(input["kindCode"]),
        personLabel: String(input["personLabel"]),
        displaySource: String(input["displaySource"]) as "title" | "person" | "person_title",
        steps: ((input["steps"] as { kind: string; itemDefinitionId?: string | null }[]) ?? []).map(
          (s) => ({ kind: s.kind, itemDefinitionId: s.itemDefinitionId ?? null }),
        ),
        itemDefinitionIds: (input["itemDefinitionIds"] as string[] | undefined) ?? [],
        sort: typeof input["sort"] === "number" ? (input["sort"] as number) : 0,
      };
      boot.kindTemplates = [...boot.kindTemplates.filter((t) => t.id !== saved.id), saved].sort(
        (a, b) => a.sort - b.sort,
      );
      return structuredClone(saved);
    },

    async deleteKindTemplate(input) {
      boot.kindTemplates = boot.kindTemplates.filter((t) => t.id !== input.id);
      return { deleted: true as const };
    },

    async applyDefaultKindTemplates() {
      return structuredClone(boot.kindTemplates);
    },

    async getMasters() {
      return structuredClone(mastersState);
    },

    async createMaster(input) {
      const record = { ...input.record, revision: 1 };
      (mastersState[input.kind] as Record<string, unknown>[]).push(record);
      return structuredClone(record);
    },

    async updateMaster(input) {
      const list = mastersState[input.kind] as Record<string, unknown>[];
      const index = list.findIndex((r) => r["id"] === input.id);
      if (index < 0) throw new Error(`master not found: ${input.id}`);
      const record = { ...input.record, revision: (list[index]?.["revision"] as number) + 1 };
      list[index] = record;
      return structuredClone(record);
    },

    async deleteMaster(input) {
      const list = mastersState[input.kind] as Record<string, unknown>[];
      const index = list.findIndex((r) => r["id"] === input.id);
      if (index < 0) return { deleted: true as const };
      // A leave slot an absence still names cannot be deleted
      // (Issue #202) — the platform refuses it the same way.
      if (input.kind === "leave_slot") {
        const inUse = state.absences.some((a) => {
          const time = a["time"] as Record<string, unknown> | null;
          return (
            time?.["kind"] === "leave_slots" &&
            Array.isArray(time["slotIds"]) &&
            (time["slotIds"] as unknown[]).includes(input.id)
          );
        });
        if (inUse) {
          throw new Error("この区分は不在で使われているため削除できません");
        }
      }
      list.splice(index, 1);
      return { deleted: true as const };
    },

    // The absence subdivisions (Issue #84): the settings screen
    // maintains the boot copy, and getBootstrap reads it back, so
    // a saved classification is what the absence modal offers —
    // the same contract as the masters above. The platform's
    // verdicts are mirrored in its wordings: a duplicate key, a
    // key change on an existing classification, and a
    // classification an absence still uses are refused, with
    // the relay's sentences.
    async getSubdivisions() {
      return { items: structuredClone(subdivisionsInOrder()) };
    },

    async createSubdivision(input) {
      if (
        boot.absenceSubdivisions.some(
          (s) =>
            s.id === input.record.id ||
            (s.code === input.record.code && s.key === input.record.key),
        )
      ) {
        throw new Error("同じ種類で同じキーの分類がすでにあります");
      }
      // A create that names no sort goes after its kind's
      // current entries, as on the platform.
      const sort =
        input.record.sort ??
        boot.absenceSubdivisions
          .filter((s) => s.code === input.record.code)
          .reduce((max, s) => Math.max(max, s.sort), 0) + 10;
      // A create that names no visibility starts hidden, as
      // on the platform (Issue #203).
      const record = {
        ...input.record,
        sort,
        visibleToStaff: input.record.visibleToStaff ?? false,
        revision: 1,
      };
      boot.absenceSubdivisions.push(record);
      return structuredClone(record);
    },

    async updateSubdivision(input) {
      const index = boot.absenceSubdivisions.findIndex((s) => s.id === input.id);
      if (index < 0) throw new Error(`subdivision not found: ${input.id}`);
      const existing = boot.absenceSubdivisions[index] as AbsenceSubdivisionData;
      if (input.record.revision !== existing.revision) {
        throw new Error("ほかの人が先に変更しました");
      }
      if (input.record.code !== existing.code || input.record.key !== existing.key) {
        throw new Error("すでにある分類のキーは変更できません");
      }
      if (
        boot.absenceSubdivisions.some(
          (s) => s.id !== input.id && s.code === input.record.code && s.key === input.record.key,
        )
      ) {
        throw new Error("同じ種類で同じキーの分類がすでにあります");
      }
      // The stored record is the base: a field the update does
      // not name — the sort, when a rename sends none — keeps
      // its stored value, as on the platform (Issue #91).
      const record = { ...existing, ...input.record, revision: existing.revision + 1 };
      boot.absenceSubdivisions[index] = record;
      return structuredClone(record);
    },

    async deleteSubdivision(input) {
      const record = boot.absenceSubdivisions.find((s) => s.id === input.id);
      if (!record) throw new Error(`subdivision not found: ${input.id}`);
      if (input.revision !== record.revision) {
        throw new Error("ほかの人が先に変更しました");
      }
      const inUse = state.absences.some(
        (a) => a["kind"] === record.code && a["subdivisionKey"] === record.key,
      );
      if (inUse) {
        throw new Error("この分類は不在で使われているため削除できません");
      }
      boot.absenceSubdivisions = boot.absenceSubdivisions.filter((s) => s.id !== input.id);
      return { deleted: true as const };
    },

    async applyDefaultSubdivisions() {
      // The platform's defaults, with their apply-defaults sort
      // values (Issue #91), in the order the platform's list
      // defines them.
      const defaults: [string, string, number][] = [
        ["annual", "年休", 10],
        ["sick", "病休", 40],
        ["special", "特休", 20],
        ["summer_special", "夏特", 30],
        ["nursing", "看護", 50],
        ["duty_exempt", "職専免", 70],
        ["compensatory", "振休", 60],
        ["other", "その他", 80],
      ];
      const created: AbsenceSubdivisionData[] = [];
      for (const [key, label, sort] of defaults) {
        if (boot.absenceSubdivisions.some((s) => s.code === "leave" && s.key === key)) continue;
        const record: AbsenceSubdivisionData = {
          id: `subdiv-leave-${key}`,
          code: "leave",
          key,
          label,
          sort,
          visibleToStaff: false,
          revision: 1,
        };
        boot.absenceSubdivisions.push(record);
        created.push(record);
      }
      return { items: structuredClone(created) };
    },

    // The role re-assignment confirmation (Issue #204): the
    // mirror of the server's judgment over this adapter's own
    // state — from tomorrow onward, an absence entered under a
    // role whose named person held it once but no longer holds
    // it that day (a substitute, who never held it, is not
    // offered), with someone holding it to take over who is
    // not already in the same group.
    async getRoleReassignments() {
      const now = new Date();
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const horizon = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
      const assignments = mastersState.role_assignment;
      const covers = (a: Record<string, unknown>, date: string) =>
        String(a["fromDate"]) <= date && (a["toDate"] === null || date <= String(a["toDate"]));
      const candidates = [];
      for (const absence of state.absences) {
        const roleId = typeof absence["roleId"] === "string" ? absence["roleId"] : null;
        if (roleId === null) continue;
        const fromDate = String(absence["fromDate"] ?? "");
        if (fromDate < horizon) continue;
        const ownLinks = assignments.filter(
          (a) => a["roleId"] === roleId && String(a["staffId"]) === String(absence["staffId"]),
        );
        if (ownLinks.length === 0) continue;
        if (ownLinks.some((a) => covers(a, fromDate))) continue;
        const holders = assignments
          .filter((a) => a["roleId"] === roleId && covers(a, fromDate))
          .map((a) => String(a["staffId"]));
        const groupId = typeof absence["groupId"] === "string" ? absence["groupId"] : null;
        const toDate = String(absence["toDate"] ?? fromDate);
        const alreadyInGroup = new Set(
          state.absences
            .filter(
              (other) =>
                other !== absence &&
                groupId !== null &&
                other["groupId"] === groupId &&
                String(other["fromDate"] ?? "") <= toDate &&
                fromDate <= String(other["toDate"] ?? other["fromDate"] ?? ""),
            )
            .map((other) => String(other["staffId"])),
        );
        const candidateStaffIds = [...new Set(holders)].filter(
          (id) => id !== String(absence["staffId"]) && !alreadyInGroup.has(id),
        );
        if (candidateStaffIds.length === 0) continue;
        candidates.push({
          absenceId: String(absence["id"]),
          revision: typeof absence["revision"] === "number" ? absence["revision"] : 1,
          roleId,
          groupId: typeof absence["groupId"] === "string" ? absence["groupId"] : null,
          fromStaffId: String(absence["staffId"]),
          fromDate,
          toDate: String(absence["toDate"] ?? fromDate),
          kind: String(absence["kind"] ?? ""),
          purpose: typeof absence["purpose"] === "string" ? absence["purpose"] : null,
          candidateStaffIds,
        });
      }
      return { horizon, candidates };
    },

    async applyRoleReassignments(input) {
      const applied: string[] = [];
      const failed: { absenceId: string; message: string }[] = [];
      for (const change of input.changes) {
        const absence = state.absences.find((a) => a["id"] === change.absenceId);
        if (!absence) {
          failed.push({ absenceId: change.absenceId, message: "見つかりません" });
          continue;
        }
        if (absence["revision"] !== change.revision) {
          failed.push({ absenceId: change.absenceId, message: "ほかの人が先に変更しました" });
          continue;
        }
        absence["staffId"] = change.toStaffId;
        absence["revision"] = change.revision + 1;
        applied.push(change.absenceId);
      }
      return { applied, failed };
    },

    async getPendingAbsences() {
      return {
        items: structuredClone(state.absences.filter((a) => a["certainty"] === "tentative")),
      };
    },

    async confirmAbsence(input) {
      const absence = state.absences.find((a) => a["id"] === input.id);
      if (!absence) throw new Error(`absence not found: ${input.id}`);
      absence["certainty"] = "confirmed";
      absence["confirmedBy"] = "dev-user";
      absence["revision"] = (absence["revision"] as number) + 1;
      return structuredClone(absence);
    },

    async getPendingEvents(input) {
      return {
        items: structuredClone(
          state.events.filter(
            (e) =>
              e["certainty"] === "tentative" &&
              typeof e["startsOn"] === "string" &&
              typeof e["endsOn"] === "string" &&
              (e["startsOn"] as string) <= input.to &&
              input.from <= (e["endsOn"] as string),
          ),
        ),
      };
    },

    async confirmEvent(input) {
      const event = state.events.find((e) => e["id"] === input.id);
      if (!event) throw new Error(`event not found: ${input.id}`);
      event["certainty"] = "confirmed";
      // The platform stamps the confirmer and the moment
      // (Issue #85); the dev adapter answers the same way.
      event["confirmedBy"] = "dev-user";
      event["confirmedAt"] = new Date().toISOString();
      event["revision"] = (event["revision"] as number) + 1;
      return structuredClone(event);
    },

    // --- Issue #40: publishing -------------------------------

    async createPublication(input) {
      const view = boot.views.find((v) => v.id === input.viewId);
      if (!view) throw new Error(`view definition not found: ${input.viewId}`);
      // The issued span, validated per layout as on the server
      // (Issue #49); the document renders the span's range.
      const span = devPublicationSpanOf(view, input);
      const settings = resolveDevPrintSettings(
        view.printSettings,
        input.printSettings,
        view.layout,
      );
      const range = await devRange({
        from: span.from,
        to: span.to,
        viewId: view.id,
      });
      const publishedAt = new Date();
      const documentHtml = buildDevDocument({
        bootstrap: bootstrapNow(),
        view,
        range,
        targetMonth: input.targetMonth,
        versionLabel: input.versionLabel,
        publishedAt,
        settings,
      });
      publicationSeq += 1;
      const publication: PublicationData = {
        id: `pub-${publicationSeq}`,
        viewDefinitionId: view.id,
        targetMonth: input.targetMonth,
        versionLabel: input.versionLabel,
        publishedAt: publishedAt.toISOString(),
        publishedBy: "dev-user",
        snapshotNote: input.note ?? null,
        printSettings: settings,
        documentFormat: "html",
        cancelledAt: null,
        rangeFrom: span.from,
        rangeTo: span.to,
      };
      publications.unshift(publication);
      publicationDocuments.set(publication.id, documentHtml);
      // The snapshot of the same range (Issue #48), stored with
      // the document as on the server.
      publicationSnapshots.set(
        publication.id,
        buildDevSnapshot({ bootstrap: bootstrapNow(), view, range }),
      );
      return structuredClone(publication);
    },

    async getPublications(input) {
      return structuredClone(
        publications.filter(
          (p) =>
            (!input?.viewId || p.viewDefinitionId === input.viewId) &&
            (!input?.targetMonth || p.targetMonth === input.targetMonth),
        ),
      );
    },

    async getPublication(input) {
      const publication = publications.find((p) => p.id === input.id);
      if (!publication) throw new Error(`publication not found: ${input.id}`);
      return {
        ...structuredClone(publication),
        documentHtml: publicationDocuments.get(publication.id) ?? "",
      };
    },

    // Issue #48: the record keeping around an issued version.
    // The rules are the server's: a cancelled version's label
    // and note stand as they were left, and a version is
    // cancelled at most once.

    async updatePublication(input) {
      const publication = publications.find((p) => p.id === input.id);
      if (!publication) throw new Error(`publication not found: ${input.id}`);
      if (input.versionLabel === undefined && input.note === undefined) {
        throw new Error("versionLabel or note is required");
      }
      if (publication.cancelledAt) {
        throw new Error("取り消した版のラベルとメモは編集できません");
      }
      if (input.versionLabel !== undefined) publication.versionLabel = input.versionLabel;
      if (input.note !== undefined) publication.snapshotNote = input.note;
      return structuredClone(publication);
    },

    async cancelPublication(input) {
      const publication = publications.find((p) => p.id === input.id);
      if (!publication) throw new Error(`publication not found: ${input.id}`);
      if (publication.cancelledAt) {
        throw new Error("この版はすでに取り消されています");
      }
      publication.cancelledAt = new Date().toISOString();
      return structuredClone(publication);
    },

    async getPublicationDiff(input): Promise<PublicationDiffData> {
      const publication = publications.find((p) => p.id === input.id);
      if (!publication) throw new Error(`publication not found: ${input.id}`);
      // The version issued immediately before this one, of the
      // same view and the same period (Issue #49: the derived
      // period — a month version's month, a week version's
      // week), in the list's own order (newest first, then id)
      // — cancelled versions count, as on the server.
      const period = publicationPeriodOf(publication);
      const siblings = publications
        .filter((p) => {
          if (p.viewDefinitionId !== publication.viewDefinitionId) return false;
          const other = publicationPeriodOf(p);
          return other.from === period.from && other.to === period.to;
        })
        .sort((a, b) =>
          a.publishedAt !== b.publishedAt
            ? a.publishedAt < b.publishedAt
              ? 1
              : -1
            : a.id < b.id
              ? 1
              : -1,
        );
      const index = siblings.findIndex((p) => p.id === publication.id);
      const previous = index >= 0 ? siblings[index + 1] : undefined;
      if (!previous) {
        return { comparable: true, fromId: null, toId: publication.id, changes: [] };
      }
      const before = publicationSnapshots.get(previous.id) ?? null;
      const after = publicationSnapshots.get(publication.id) ?? null;
      if (!before || !after) {
        return { comparable: false, fromId: previous.id, toId: publication.id };
      }
      return {
        comparable: true,
        fromId: previous.id,
        toId: publication.id,
        changes: diffDevSnapshots(before, after),
      };
    },

    // Issue #41: public-view tokens, over the shared fixture
    // store below (the settings screen and the public screen
    // read the same rows, as they would on the server).
    async createPublicViewToken(input) {
      const view = boot.views.find((v) => v.id === input.viewId);
      if (!view) throw new Error(`view definition not found: ${input.viewId}`);
      if (view.audience === "staff") {
        throw new ApiError(400, "職員用ビューには公開URLを発行できません");
      }
      const tokens = loadDevPublicTokens();
      devPublicTokenSeq += 1;
      const row: DevPublicToken = {
        id: `ptok-${devPublicTokenSeq}`,
        viewDefinitionId: view.id,
        createdBy: "dev-user",
        createdAt: new Date().toISOString(),
        revokedAt: null,
        token: `dev-${Math.random().toString(36).slice(2, 10)}${Math.random()
          .toString(36)
          .slice(2, 10)}`,
      };
      tokens.push(row);
      saveDevPublicTokens();
      return { ...publicTokenRow(row), token: row.token };
    },

    async getPublicViewTokens(input) {
      return loadDevPublicTokens()
        .filter((t) => !input?.viewId || t.viewDefinitionId === input.viewId)
        .map(publicTokenRow);
    },

    async revokePublicViewToken(input) {
      const tokens = loadDevPublicTokens();
      const row = tokens.find((t) => t.id === input.id);
      if (!row) throw new Error(`public view token not found: ${input.id}`);
      if (!row.revokedAt) {
        row.revokedAt = new Date().toISOString();
        saveDevPublicTokens();
      }
      return publicTokenRow(row);
    },
  };
  // Issue #266: the staff's requests, over a store of this
  // adapter instance (see createDevRequestMethods).
  Object.assign(
    api,
    createDevRequestMethods({
      api,
      reader: { userId: "dev-user", teacherId: "teacher-1", role: devRole },
      visibility: () => settingsState.requestVisibility ?? "requester_and_editors",
      seed: options.seedRequests === true,
    }),
  );
  Object.assign(
    api,
    createDevTaskMethods(
      { userId: "dev-user", teacherId: "teacher-1", role: devRole },
      async (viewId) =>
        (await api.getBootstrap()).views.find((v) => v.id === viewId)?.audience === "staff",
    ),
  );
  return api;
}

// ---- tasks (Issue #380, dev fixtures) ----------------------------

/** The fixture side of the tasks: a store per adapter instance,
 *  empty at first, holding the fixture person's tasks and their own
 *  completion under the server's rules. */
function createDevTaskMethods(
  reader: { userId: string; teacherId: string; role: string },
  isStaffView: (viewId: string) => Promise<boolean>,
): Partial<ScheduleApi> {
  let seq = 0;
  let tasks: TaskData[] = [];
  const dueKey = (t: TaskData) => `${t.dueDate} ${t.dueTime ?? "99:99"}`;
  const sorted = () => [...tasks].sort((a, b) => (dueKey(a) < dueKey(b) ? -1 : 1));
  const find = (id: string) => {
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError(404, "タスクが見つかりません");
    return task;
  };
  const roster = [
    { userId: reader.userId, name: "田中先生" },
    { userId: "dev-colleague", name: "佐藤先生" },
  ];
  const isAssigned = (ids: string[]) => ids.length === 0 || ids.includes(reader.userId);
  return {
    getTasks: async () => ({ items: structuredClone(sorted()) }),
    getDeadlineTasks: async ({ viewId, from, to, sharedOnly }) => ({
      items: (await isStaffView(viewId))
        ? sorted()
            .filter((t) => t.dueDate >= from && t.dueDate <= to)
            .filter((t) => !sharedOnly || (t.scope === "shared" && t.assigneeIds.length === 0))
            .map(({ id, scope, title, dueDate, dueTime, completedAt }) => ({
              id,
              scope,
              title,
              dueDate,
              dueTime,
              done: !sharedOnly && completedAt !== null,
            }))
        : [],
    }),
    createTask: async (input) => {
      const task: TaskData = {
        ...input,
        id: `dev-task-${++seq}`,
        title: input.title.trim(),
        creatorTeacherId: reader.teacherId,
        mine: true,
        assigneeIds: input.assigneeIds ?? [],
        assigned: isAssigned(input.assigneeIds ?? []),
        completedAt: null,
        canManage: true,
        revision: 1,
      };
      tasks.push(task);
      return structuredClone(task);
    },
    updateTask: async ({ id, revision, ...fields }) => {
      const task = find(id);
      if (task.revision !== revision) {
        throw new ApiError(409, "ほかの画面で先に変更されました。今の内容を確かめてください");
      }
      Object.assign(task, fields, { revision: revision + 1 });
      task.assigned = isAssigned(task.assigneeIds);
      if (!task.assigned) task.completedAt = null;
      return structuredClone(task);
    },
    deleteTask: async ({ id }) => {
      find(id);
      tasks = tasks.filter((t) => t.id !== id);
      return { deleted: true };
    },
    setTaskDone: async ({ id, done }) => {
      const task = find(id);
      if (!task.assigned) {
        throw new ApiError(403, "完了を付けられるのは、このタスクの対象の人だけです");
      }
      task.completedAt = done ? (task.completedAt ?? new Date().toISOString()) : null;
      return structuredClone(task);
    },
    getTaskProgress: async ({ id }) => {
      const { assigneeIds, completedAt } = find(id);
      return {
        members: roster
          .filter((m) => assigneeIds.length === 0 || assigneeIds.includes(m.userId))
          .map((m) => ({ ...m, completedAt: m.userId === reader.userId ? completedAt : null })),
      };
    },
    getTaskRoster: async () => ({ members: structuredClone(roster) }),
  };
}

// ---- public-view tokens (Issue #41, dev fixtures) ----------------
//
// The fixture store for the token actions above and the public
// screen below. Unlike the server — which keeps only each
// token's hash — the adapter must keep the value itself to
// resolve the URLs it is asked to open; that is fixture data
// only, and it lives in sessionStorage so a token issued on the
// settings screen still opens after the page reloads to the
// public URL (the two screens are separate page loads). One
// token comes pre-issued for the 保護者用月表 view, value
// "dev-public-token", so the public screen can be opened
// directly: /{slug}/schedule/public-view/dev-public-token?dev=1.
interface DevPublicToken extends PublicViewTokenData {
  token: string;
}

const DEV_PUBLIC_TOKENS_KEY = "schedule-dev-public-tokens";
let devPublicTokens: DevPublicToken[] | null = null;
let devPublicTokenSeq = 1;

function loadDevPublicTokens(): DevPublicToken[] {
  if (devPublicTokens) return devPublicTokens;
  let rows: DevPublicToken[] | null = null;
  try {
    const raw = sessionStorage.getItem(DEV_PUBLIC_TOKENS_KEY);
    if (raw) rows = JSON.parse(raw) as DevPublicToken[];
  } catch {
    rows = null;
  }
  devPublicTokens = rows ?? [
    {
      id: "ptok-fixture",
      viewDefinitionId: "view-month-guardian",
      createdBy: "dev-user",
      createdAt: "2026-11-01T09:00:00.000Z",
      revokedAt: null,
      token: "dev-public-token",
    },
  ];
  return devPublicTokens;
}

function saveDevPublicTokens(): void {
  try {
    sessionStorage.setItem(DEV_PUBLIC_TOKENS_KEY, JSON.stringify(devPublicTokens));
  } catch {
    // Storage can be unavailable (private mode, tests); the
    // in-memory rows still serve this page.
  }
}

function publicTokenRow(row: DevPublicToken): PublicViewTokenData {
  return {
    id: row.id,
    viewDefinitionId: row.viewDefinitionId,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  };
}

/** The development adapter's public client (Issue #41): the
 *  token is resolved against the fixture store, and the answers
 *  are the dev bootstrap / range shaped the way the server's
 *  public actions shape them — the view's audience filter over
 *  the events, and no absences, duties, conflicts or person ids
 *  anywhere. */
export function createDevPublicApi(tokenValue: string): PublicApi {
  const inner = createDevApi();
  const resolve = (): DevPublicToken => {
    const row = loadDevPublicTokens().find((t) => t.token === tokenValue);
    if (!row) throw new ApiError(404, "公開URLが見つかりません");
    if (row.revokedAt) throw new UnauthorizedError("この公開URLは無効化されています");
    return row;
  };
  const publicEvent = (event: Record<string, unknown>): Record<string, unknown> => {
    const shaped: Record<string, unknown> = { ...event, assignees: [] };
    delete shaped["createdBy"];
    delete shaped["updatedBy"];
    return shaped;
  };
  return {
    async getPublicBootstrap(): Promise<PublicBootstrapData> {
      const row = resolve();
      const boot = await inner.getBootstrap();
      const view =
        boot.views.find((v) => v.id === row.viewDefinitionId) ??
        (boot.views[0] as ViewDefinitionData);
      const itemIds = new Set(
        view.columns
          .filter((c) => c.sourceKind === "daily_item" && c.itemDefinitionId)
          .map((c) => c.itemDefinitionId as string),
      );
      // The public page never carries an item's 入力時の補足
      // (Issue #249), as the server strips it.
      const itemDefinitions = boot.itemDefinitions
        .filter((i) => itemIds.has(i.id))
        .map((i) => ({ ...i, inputHint: null }));
      const groupIds = new Set<string>();
      for (const column of view.columns) {
        if (column.targetGroupId) groupIds.add(column.targetGroupId);
      }
      for (const item of itemDefinitions) {
        if (item.targetGroupId) groupIds.add(item.targetGroupId);
      }
      return {
        school: { id: boot.school.id, name: boot.school.name ?? "学校" },
        view: structuredClone(view),
        itemDefinitions: structuredClone(itemDefinitions),
        targetGroups: structuredClone(boot.targetGroups.filter((g) => groupIds.has(g.id))),
        // The badge definitions ride along, as the server's
        // public bootstrap sends them (Issue #251): without
        // them the public table cannot resolve an entry's
        // badge id, and this fixture would hide the mark the
        // real path draws.
        badges: structuredClone(boot.badges ?? []),
        grades: structuredClone(boot.masters.grades),
        holidays: Object.entries(HOLIDAYS).map(([date, name]) => ({
          id: `hol-${date}`,
          date,
          name,
          kind: "national_holiday",
        })),
      };
    },

    async getPublicRange(input): Promise<PublicRangeData> {
      const row = resolve();
      const boot = await inner.getBootstrap();
      const view =
        boot.views.find((v) => v.id === row.viewDefinitionId) ??
        (boot.views[0] as ViewDefinitionData);
      const range = await inner.getRange({ ...input, viewId: view.id });
      const itemIds = new Set(
        view.columns
          .filter((c) => c.sourceKind === "daily_item" && c.itemDefinitionId)
          .map((c) => c.itemDefinitionId as string),
      );
      const visible = (e: Record<string, unknown>) => e["visibility"] !== "staff_only";
      // The latest-version notice (Issue #48): the newest
      // non-cancelled version whose period contains the range's
      // first day (Issue #49's period rule), from this adapter's
      // own version list (newest first), as the server reads
      // its publications store.
      const viewPublications = await inner.getPublications({ viewId: view.id });
      const latest =
        viewPublications.find((p) => {
          if (p.cancelledAt) return false;
          const period = publicationPeriodOf(p);
          return period.from <= input.from && input.from <= period.to;
        }) ?? null;
      return {
        ...range,
        days: range.days.map((day) => ({
          ...day,
          events: day.events.filter(visible).map((e) => publicEvent(e)),
          absences: [],
          dutyAssignments: [],
          dailyValues: day.dailyValues
            .filter((v) => itemIds.has(v.itemDefinitionId))
            .map((v) => ({ ...v, valuePersonId: null })),
        })),
        undecided: range.undecided.map((group) => ({
          ...group,
          events: group.events.filter(visible).map((e) => publicEvent(e)),
        })),
        eventValues: [],
        conflicts: [],
        latestPublication: latest
          ? { versionLabel: latest.versionLabel, publishedAt: latest.publishedAt }
          : null,
      };
    },
  };
}

/**
 * The span one dev publication covers, validated against the
 * view's layout (Issue #49): the mirror of the server's
 * publicationSpanOf (schedule/src/publications/actions.ts),
 * same rules, same refusals. With no from/to named, the span
 * is the target month.
 */
function devPublicationSpanOf(
  view: ViewDefinitionData,
  input: { targetMonth: string; from?: string; to?: string },
): { from: string; to: string } {
  const publishable = ["month_rows", "week_rows", "two_column", "year_columns", "calendar_grid"];
  if (!publishable.includes(view.layout)) {
    throw new Error("このレイアウトは発行の対象外です（週タイムライン・転置表は画面表示のみです）");
  }
  const from = input.from ?? `${input.targetMonth}-01`;
  const to = input.to ?? monthEndOf(`${input.targetMonth}-01`);
  if (input.from !== undefined && input.from.slice(0, 7) !== input.targetMonth) {
    throw new Error("対象月は発行期間の開始月と一致させてください");
  }
  if (view.layout === "week_rows") {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days !== 7 && days !== 14) {
      throw new Error("週表の発行期間は7日または14日にしてください");
    }
    // Monday weeks, as the server requires (publicationSpanOf).
    if (weekStartOf(from) !== from) {
      throw new Error("週表の発行期間は月曜日から始めてください");
    }
    return { from, to };
  }
  if (view.layout === "year_columns") {
    const schoolYear = schoolYearOf(from);
    if (from !== `${schoolYear}-04-01` || to !== `${schoolYear + 1}-03-31`) {
      throw new Error("年間表の発行期間は年度（4月1日〜翌年3月31日）にしてください");
    }
    return { from, to };
  }
  if (from !== `${input.targetMonth}-01` || to !== monthEndOf(from)) {
    throw new Error("月表の発行期間は対象月の1か月分にしてください");
  }
  return { from, to };
}

/** The dev adapter's print-settings resolution: the layout's
 *  defaults (Issue #49: the year table A3 landscape, the month
 *  calendar A4 portrait), the view's own print_settings over
 *  them, then the publisher's choices — the server's order. */
function resolveDevPrintSettings(
  viewSettings: Record<string, unknown> | null,
  override?: Partial<PrintSettingsData>,
  layout?: string,
): PrintSettingsData {
  const resolved: PrintSettingsData = {
    paper: "A4",
    orientation: "landscape",
    marginMm: 10,
    fontScale: "medium",
  };
  if (layout === "year_columns") {
    resolved.paper = "A3";
    resolved.orientation = "landscape";
  }
  if (layout === "calendar_grid") {
    resolved.paper = "A4";
    resolved.orientation = "portrait";
  }
  if (viewSettings) {
    if (viewSettings["paper"] === "A4" || viewSettings["paper"] === "A3") {
      resolved.paper = viewSettings["paper"];
    }
    if (viewSettings["orientation"] === "landscape" || viewSettings["orientation"] === "portrait") {
      resolved.orientation = viewSettings["orientation"];
    }
    if (typeof viewSettings["marginMm"] === "number") resolved.marginMm = viewSettings["marginMm"];
    if (
      viewSettings["fontScale"] === "small" ||
      viewSettings["fontScale"] === "medium" ||
      viewSettings["fontScale"] === "large"
    ) {
      resolved.fontScale = viewSettings["fontScale"];
    }
  }
  return { ...resolved, ...(override ?? {}) };
}

// The adapter switch lives in devSwitch.ts (Issue #131), apart
// from this module's fixture data, so the entry point can ask it
// without bundling the fixtures; it is re-exported here for the
// imports that already name this module.
export { devAdapterEnabled } from "./devSwitch";

// ---- staff requests (Issue #266, dev fixtures) -------------------

/**
 * The fixture side of the staff's requests: a store per adapter
 * instance, seeded with a few requests from colleagues (one of
 * them a leave, which an Editor sees only as a count) and three of
 * the fixture person's own in each state, judged by the same
 * shared rules the server applies (canViewEntryRequest /
 * canDecideEntryRequest). An approval makes the entry through the
 * adapter's own create, so the table shows it at once; its undo
 * removes the entry again.
 */
function createDevRequestMethods(ctx: {
  api: ScheduleApi;
  reader: EntryRequestReader;
  visibility: () => RequestVisibility;
  /** Whether the store opens with the fixture requests: the
   *  development page asks for them, the tests start empty. */
  seed: boolean;
}): Partial<ScheduleApi> {
  const { api, reader } = ctx;
  let seq = 0;
  const now = () => new Date().toISOString();
  type Stored = Omit<
    EntryRequestData,
    "mine" | "canDecide" | "duplicate" | "privateHidden" | "approvingStale"
  >;
  const event = (title: string, date: string, extra: Record<string, unknown> = {}) => ({
    id: `req-record-${title}`,
    title,
    kind: "event",
    kindLabel: null,
    datePrecision: "day",
    startsOn: date,
    endsOn: date,
    time: null,
    locationId: null,
    locationText: null,
    purpose: null,
    description: null,
    textColor: null,
    bold: false,
    badgeId: null,
    certainty: "confirmed",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [],
    ...extra,
  });
  const absence = (
    kind: string,
    staffId: string,
    date: string,
    extra: Record<string, unknown>,
  ) => ({
    id: `req-record-${kind}-${staffId}-${date}`,
    staffId,
    fromDate: date,
    toDate: date,
    time: { kind: "all_day" },
    kind,
    certainty: "confirmed",
    purpose: null,
    note: null,
    location: null,
    subdivisionKey: null,
    textColor: null,
    bold: false,
    badgeId: null,
    ...extra,
  });
  const seed = (
    id: string,
    record: Record<string, unknown>,
    requestedBy: string,
    requesterTeacherId: string,
    memo: string | null,
    extra: Partial<Stored> = {},
  ): Stored => {
    const isEvent = record["kind"] === "event";
    const from = (isEvent ? record["startsOn"] : record["fromDate"]) as string;
    const to = (isEvent ? record["endsOn"] : record["toDate"]) as string;
    return {
      id,
      subjectKind: isEvent ? "event" : "absence",
      kind: String(record["kind"]),
      templateKey: isEvent ? "event" : String(record["kind"]),
      fromDate: from,
      toDate: to,
      staffId: isEvent ? null : String(record["staffId"]),
      record,
      values: [],
      memo,
      status: "pending",
      requestedBy,
      requesterTeacherId,
      requestedAt: "2026-12-18T08:30:00.000Z",
      decidedBy: null,
      decidedAt: null,
      rejectReason: null,
      createdSubjectId: null,
      revision: 1,
      ...extra,
    };
  };
  const store: Stored[] = !ctx.seed
    ? []
    : [
        seed(
          "req-seed-1",
          event("2年 学年集会", "2026-12-22", { locationText: "体育館" }),
          "user-sato",
          "teacher-2",
          "学年で相談済みです。5限に行いたいです。",
        ),
        seed(
          "req-seed-2",
          absence("business_trip", "teacher-3", "2026-12-23", {
            purpose: "教育研究会",
            location: "市教育センター",
          }),
          "user-sato",
          "teacher-2",
          "鈴木先生と一緒に行きます",
        ),
        seed(
          "req-seed-3",
          absence("leave", "teacher-2", "2026-12-24", {
            note: "通院のため",
            subdivisionKey: "annual",
          }),
          "user-sato",
          "teacher-2",
          null,
        ),
        seed(
          "req-seed-4",
          event("読み聞かせ", "2026-12-21"),
          "dev-user",
          "teacher-1",
          "図書ボランティアの方が来ます",
        ),
        seed("req-seed-5", event("学級懇談会", "2026-12-16"), "dev-user", "teacher-1", null, {
          status: "approved",
          decidedBy: "user-admin",
          decidedAt: "2026-12-17T09:00:00.000Z",
          revision: 2,
        }),
        seed("req-seed-6", event("お楽しみ会", "2026-12-25"), "dev-user", "teacher-1", null, {
          status: "rejected",
          decidedBy: "user-admin",
          decidedAt: "2026-12-17T09:05:00.000Z",
          rejectReason: "終業式の日なので、前の日にしてください",
          revision: 2,
        }),
      ];
  const subject = (r: Stored) => ({
    subjectKind: r.subjectKind,
    kind: r.kind,
    staffId: r.staffId,
    requestedBy: r.requestedBy,
  });
  const view = (r: Stored): EntryRequestData => {
    // The leave privacy rule as the server applies it: the
    // request's status for its sender, its contents for the
    // person and the Admin.
    const seesPrivate = canViewLeaveRequestPrivate(r, reader);
    return structuredClone({
      ...r,
      record: seesPrivate ? r.record : withoutLeavePrivateFields(r.record),
      values: seesPrivate ? r.values : [],
      mine: r.requestedBy === reader.userId,
      canDecide: canDecideEntryRequest(r, reader),
      privateHidden: !seesPrivate,
      approvingStale: false,
    });
  };
  const visible = (r: Stored) => canViewEntryRequest(subject(r), reader, ctx.visibility());
  const find = (id: string, revision?: number): Stored => {
    const r = store.find((x) => x.id === id);
    if (!r || !visible(r)) throw new ApiError(404, "要望が見つかりません");
    if (!canDecideEntryRequest(r, reader)) {
      throw new ApiError(403, "休暇の要望は管理者だけが処理できます");
    }
    if (revision !== undefined && r.revision !== revision) {
      throw new ApiError(409, "ほかの人が先にこの要望を処理しました");
    }
    return r;
  };
  const placement = (subjectKind: "event" | "absence", record: Record<string, unknown>) =>
    subjectKind === "event"
      ? {
          kind: String(record["kind"]),
          fromDate: String(record["startsOn"]),
          toDate: String(record["endsOn"] ?? record["startsOn"]),
          staffId: null,
        }
      : {
          kind: String(record["kind"]),
          fromDate: String(record["fromDate"]),
          toDate: String(record["toDate"]),
          staffId: String(record["staffId"]),
        };
  const clean = (record: Record<string, unknown>) => {
    const rest: Record<string, unknown> = { ...record };
    delete rest["revision"];
    return { ...rest, textColor: null, bold: false, badgeId: null, certainty: "confirmed" };
  };

  return {
    async submitRequest(input) {
      seq += 1;
      const record = clean(input.record);
      const stored: Stored = {
        id: `req-${seq}`,
        subjectKind: input.subjectKind,
        templateKey: input.templateKey,
        ...placement(input.subjectKind, record),
        record,
        values: structuredClone(input.values),
        memo: input.memo?.trim() || null,
        status: "pending",
        requestedBy: reader.userId,
        requesterTeacherId: reader.teacherId ?? null,
        requestedAt: now(),
        decidedBy: null,
        decidedAt: null,
        rejectReason: null,
        createdSubjectId: null,
        revision: 1,
      };
      store.unshift(stored);
      return view(stored);
    },
    async getRequests(input) {
      const rows = store.filter(
        (r) =>
          (!input.status || r.status === input.status) &&
          (!input.from || r.toDate >= input.from) &&
          (!input.to || r.fromDate <= input.to),
      );
      const shown = rows.filter(visible);
      return {
        items: shown.map(view),
        // The school's count, whatever the period, as the server.
        hiddenLeaveCount:
          reader.role === "Editor"
            ? store.filter((r) => r.status === "pending" && isLeaveRequest(r) && !visible(r)).length
            : 0,
        visibility: ctx.visibility(),
      };
    },
    async getMyRequests() {
      return { items: store.filter((r) => r.requestedBy === reader.userId).map(view) };
    },
    async withdrawRequest(input) {
      const at = store.findIndex(
        (r) => r.id === input.id && r.requestedBy === reader.userId && r.status === "pending",
      );
      if (at < 0) throw new ApiError(409, "この要望はすでに処理されたか、取り下げられています");
      store.splice(at, 1);
      return { withdrawn: true as const };
    },
    async approveRequest(input) {
      const r = find(input.id, input.revision);
      if (r.status !== "pending") throw new ApiError(409, "ほかの人が先にこの要望を処理しました");
      seq += 1;
      const record = { ...clean(input.record ?? r.record), id: `req-made-${seq}` };
      const created =
        r.subjectKind === "event"
          ? await api.createEvent({ event: record })
          : await api.createAbsence({ absence: record });
      Object.assign(r, {
        ...placement(r.subjectKind, record),
        record,
        values: input.values ?? r.values,
        status: "approved",
        decidedBy: reader.userId,
        decidedAt: now(),
        rejectReason: null,
        createdSubjectId: record.id,
        revision: r.revision + 1,
      });
      return { request: view(r), created, valuesSaved: true };
    },
    async checkRequestDuplicate(input) {
      const { kind, fromDate, toDate, staffId } = placement(input.subjectKind, input.record);
      const bootstrap = await api.getBootstrap();
      const viewId = bootstrap.views[0]?.id;
      if (!viewId || fromDate === "undefined") return { duplicate: null };
      const range = await api.getRange({ from: fromDate, to: toDate, viewId });
      const norm = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, "") : "");
      if (input.subjectKind === "event") {
        const title = norm(input.record["title"]);
        const found = range.days.some((d) => d.events.some((e) => norm(e["title"]) === title));
        return { duplicate: found ? ("same_title" as const) : null };
      }
      const found = range.days.some((d) =>
        d.absences.some((a) => a["staffId"] === staffId && a["kind"] === kind),
      );
      return { duplicate: found ? ("same_person" as const) : null };
    },
    async rejectRequest(input) {
      const r = find(input.id, input.revision);
      if (r.status !== "pending") throw new ApiError(409, "ほかの人が先にこの要望を処理しました");
      Object.assign(r, {
        status: "rejected",
        decidedBy: reader.userId,
        decidedAt: now(),
        rejectReason: input.reason?.trim() || null,
        revision: r.revision + 1,
      });
      return view(r);
    },
    async revertRequestDecision(input) {
      const r = find(input.id, input.revision);
      if (r.status === "approved" && r.createdSubjectId) {
        if (r.subjectKind === "event") {
          await api.deleteEvent({ id: r.createdSubjectId, revision: 1 });
        } else {
          await api.deleteAbsence({ id: r.createdSubjectId, revision: 1 });
        }
      }
      Object.assign(r, {
        status: "pending",
        decidedBy: null,
        decidedAt: null,
        rejectReason: null,
        createdSubjectId: null,
        revision: r.revision + 1,
      });
      return view(r);
    },
  };
}
