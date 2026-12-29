import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import type { TargetRef } from "@school-manage/calendar-types";

/**
 * Schedule's own schema. The school master itself lives in the
 * platform (the source of truth); this database holds only a display
 * cache of the school name and slug (DESIGN-AUTH-TENANCY 3.1).
 * Business tables arrive with their own issues; every one of them
 * carries school_id, with per-school uniqueness and composite foreign
 * keys, as in the platform schema.
 */
export const schoolCache = pgTable("school_cache", {
  schoolId: text("school_id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
});

export type SchoolCacheRow = typeof schoolCache.$inferSelect;

/**
 * Per-school settings (DESIGN-AUTH-TENANCY 3.2, schedule side): one
 * row per school. Records which preset was applied and the default
 * input behaviour (quick-entry popover or detail modal, DESIGN
 * schedule 6.5).
 */
export const schoolSettings = pgTable(
  "school_settings",
  {
    schoolId: text("school_id").primaryKey(),
    presetKey: text("preset_key"),
    presetAppliedAt: timestamp("preset_applied_at", { withTimezone: true }),
    inputOpener: text("input_opener").default("popover").notNull(),
    /**
     * The absence kinds that count for duty-conflict detection
     * (DESIGN schedule 4.7.2: 検出対象の予定種別は学校が設定できる;
     * Issue #31). Null — the row's default state — counts every
     * kind; a list counts only those kinds.
     */
    dutyConflictAbsenceKinds: jsonb("duty_conflict_absence_kinds").$type<string[]>(),
    /**
     * When the school's badge definitions were seeded with the
     * first words （確認・重要！, Issue #251). Null until the
     * seeding runs; the marker is what tells "not seeded yet"
     * from "the school deleted every badge on purpose", so the
     * seeds are never put back under an admin who cleared them.
     */
    badgesSeededAt: timestamp("badges_seeded_at", { withTimezone: true }),
    /**
     * How an entry covering several days stands in the rows
     * tables and the transposed table, and on their printed
     * documents (Issue #267): "line" （案C, the default),
     * "arrow" （案A） or "frame" （案B）. The school picks one.
     */
    spanStyle: text("span_style").default("line").notNull(),
    /**
     * How the 【名前】 at the head of an entry's title is drawn
     * on the tables, the calendar and the issued documents
     * (Issue #317): "corner" （【】）, "paren" （（））,
     * "bracket" （［］）, "box", "rounded" (the default) or
     * "ellipse". Display only — the stored titles keep 【】.
     */
    nameMarkStyle: text("name_mark_style").default("rounded").notNull(),
    /**
     * Who may see the staff's requests (Issue #266 論点4, ODN's
     * decision 2026-12-19: 「公開範囲は設定で変えられるように」):
     * "requester_and_editors" — the person who sent it, the
     * Editors and the Admins (the default) — or "all_staff",
     * every member of the school. A leave request's contents
     * stay with the Admin and the person whatever this says.
     */
    requestVisibility: text("request_visibility").default("requester_and_editors").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check("school_settings_input_opener_check", sql`${t.inputOpener} in ('popover', 'modal')`),
    check("school_settings_span_style_check", sql`${t.spanStyle} in ('line', 'arrow', 'frame')`),
    check(
      "school_settings_name_mark_style_check",
      sql`${t.nameMarkStyle} in ('corner', 'paren', 'bracket', 'box', 'rounded', 'ellipse')`,
    ),
    check(
      "school_settings_request_visibility_check",
      sql`${t.requestVisibility} in ('requester_and_editors', 'all_staff')`,
    ),
  ],
);

export type SchoolSettingsRow = typeof schoolSettings.$inferSelect;

/**
 * An app-specific target axis (DESIGN schedule 4.3): clubs, bus
 * routes, committees. Grades and classes are NOT kept here; they are
 * shared masters in the platform, referenced through the platform
 * axis on item definitions (DESIGN-INTEGRATION 2.4).
 */
export const targetGroups = pgTable(
  "target_groups",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    sort: integer("sort").default(0).notNull(),
  },
  (t) => [primaryKey({ columns: [t.schoolId, t.id] }), unique().on(t.schoolId, t.key)],
);

export type TargetGroupRow = typeof targetGroups.$inferSelect;

/** One entry on an app-specific axis (DESIGN schedule 4.3). */
export const targets = pgTable(
  "targets",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    targetGroupId: text("target_group_id").notNull(),
    code: text("code"),
    name: text("name").notNull(),
    sort: integer("sort").default(0).notNull(),
    parentTargetId: text("parent_target_id"),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    foreignKey({
      name: "targets_group_fk",
      columns: [t.schoolId, t.targetGroupId],
      foreignColumns: [targetGroups.schoolId, targetGroups.id],
    }),
    foreignKey({
      name: "targets_parent_fk",
      columns: [t.schoolId, t.parentTargetId],
      foreignColumns: [t.schoolId, t.id],
    }),
  ],
);

export type TargetRow = typeof targets.$inferSelect;

/**
 * An item definition: one "column" of the schedule (DESIGN schedule
 * 4.4). The axis it varies over is either a platform axis
 * (target_platform_axis: grade / class / special_needs_class, whose
 * entries are the shared masters) or an app-specific target group
 * (target_group_id); the check keeps at most one of the two set, and
 * null on both means the item is uniform across the school.
 */
export const itemDefinitions = pgTable(
  "item_definitions",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    valueType: text("value_type").notNull(),
    targetGroupId: text("target_group_id"),
    targetPlatformAxis: text("target_platform_axis"),
    granularity: text("granularity").notNull(),
    defaultVisibility: text("default_visibility").notNull(),
    isAggregatable: boolean("is_aggregatable").default(false).notNull(),
    sort: integer("sort").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    // 入力時の補足 (Issue #249, point 6): a short help line the
    // school writes for the item, shown to whoever enters its
    // value. Staff-facing: the public pages never carry it.
    inputHint: text("input_hint"),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique().on(t.schoolId, t.key),
    foreignKey({
      name: "item_definitions_group_fk",
      columns: [t.schoolId, t.targetGroupId],
      foreignColumns: [targetGroups.schoolId, targetGroups.id],
    }),
    check(
      "item_definitions_value_type_check",
      sql`${t.valueType} in ('text', 'event_list', 'time', 'time_range', 'symbol', 'code', 'person', 'persons', 'number', 'boolean', 'target_time_map')`,
    ),
    check(
      "item_definitions_platform_axis_check",
      sql`${t.targetPlatformAxis} is null or ${t.targetPlatformAxis} in ('grade', 'class', 'special_needs_class')`,
    ),
    check(
      "item_definitions_axis_check",
      sql`${t.targetGroupId} is null or ${t.targetPlatformAxis} is null`,
    ),
    check(
      "item_definitions_granularity_check",
      sql`${t.granularity} in ('day', 'am_pm', 'period', 'week', 'month')`,
    ),
    check(
      "item_definitions_visibility_check",
      sql`${t.defaultVisibility} in ('staff_only', 'family', 'public')`,
    ),
  ],
);

export type ItemDefinitionRow = typeof itemDefinitions.$inferSelect;

/** One legend entry of a symbol/code item (DESIGN schedule 4.4). */
export const itemOptions = pgTable(
  "item_options",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    itemDefinitionId: text("item_definition_id").notNull(),
    code: text("code").notNull(),
    label: text("label").notNull(),
    meaning: text("meaning"),
    colorHint: text("color_hint"),
    countsAs: jsonb("counts_as").$type<Record<string, unknown>>(),
    sort: integer("sort").default(0).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique().on(t.schoolId, t.itemDefinitionId, t.code),
    foreignKey({
      name: "item_options_definition_fk",
      columns: [t.schoolId, t.itemDefinitionId],
      foreignColumns: [itemDefinitions.schoolId, itemDefinitions.id],
    }).onDelete("cascade"),
  ],
);

export type ItemOptionRow = typeof itemOptions.$inferSelect;

/** A registered place (DESIGN schedule 4.5.1). */
export const locations = pgTable(
  "locations",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    name: text("name").notNull(),
    kind: text("kind"),
    sort: integer("sort").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
  },
  (t) => [primaryKey({ columns: [t.schoolId, t.id] })],
);

export type LocationRow = typeof locations.$inferSelect;

/**
 * A badge definition (Issue #251): one of the school's
 * registered badge words （確認・重要！ and their kin), with the
 * colour it draws in — a palette symbol of calendar-types'
 * entryTextColorSchema, the same fixed palette as the entries'
 * text colour (Issue #250). Entries on both products name a
 * badge by its id: the daily values here, and the platform's
 * events and absences as a bare id, the definitions living on
 * this side because the school's settings do (論点6). Renaming
 * a word or changing its colour reaches every entry wearing it;
 * deleting a definition takes the badge off them (the delete
 * clears the daily values here and the platform's records
 * through the platform API).
 */
export const badgeDefinitions = pgTable(
  "badge_definitions",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    label: text("label").notNull(),
    color: text("color").notNull(),
    sort: integer("sort").default(0).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    check(
      "badge_definitions_color_check",
      sql`${t.color} in ('red', 'blue', 'green', 'orange', 'purple', 'pink')`,
    ),
  ],
);

export type BadgeDefinitionRow = typeof badgeDefinitions.$inferSelect;

/**
 * A daily value: the content of one cell of the schedule table,
 * "date x item x target" (DESIGN schedule 4.6, 3). Events are not
 * stored here; this is for the day's state that is not an event
 * (lunch yes/no, dismissal times, bus times).
 *
 * The target is optional. A target on an app-specific axis is a row
 * of `targets`, referenced by target_id (composite FK). A target on
 * a shared-master axis (grade, class, ...) cannot be a foreign key
 * into the platform, so it is kept as a TargetRef in target_ref
 * (DESIGN-INTEGRATION 8-1-3). At most one of the two is set; both
 * null means the value is not split by target. target_key is the
 * canonical text form of the target ("" for none, "app:<id>" for an
 * app target, "<axis>:<id>" for a shared-master one) and exists so
 * the cell uniqueness below can be a plain unique constraint even
 * though the target columns are nullable.
 *
 * The value is stored in typed columns, in the EventValue form
 * (DESIGN schedule 4.5): exactly one group is used, chosen by the
 * item definition's value_type and checked when the value is set.
 * value_option_id deliberately has no foreign key: definition
 * writes replace an item's options wholesale (Issue #27), and a key
 * would make that fail once values exist; the option's existence is
 * enforced at write time instead.
 */
export const dailyValues = pgTable(
  "daily_values",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    date: date("date").notNull(),
    itemDefinitionId: text("item_definition_id").notNull(),
    targetId: text("target_id"),
    targetRef: jsonb("target_ref").$type<TargetRef>(),
    targetKey: text("target_key").default("").notNull(),
    slot: text("slot").default("all_day").notNull(),
    valueText: text("value_text"),
    valueTime: text("value_time"),
    valueTimeEnd: text("value_time_end"),
    valueNumber: doublePrecision("value_number"),
    valueBoolean: boolean("value_boolean"),
    valueOptionId: text("value_option_id"),
    valuePersonId: text("value_person_id"),
    valueJson: jsonb("value_json"),
    /** The value's text colour: a palette symbol of
     *  calendar-types' entryTextColorSchema, or null for the
     *  plain colour (Issue #250) — the same per-entry style the
     *  platform's events and absences carry. */
    textColor: text("text_color"),
    /** Whether the value's text stands bold (Issue #250). */
    bold: boolean("bold").default(false).notNull(),
    /** The badge on the value (Issue #251): the id of one of
     *  the school's badge definitions, or null. A composite
     *  foreign key to the definitions below keeps a value from
     *  naming another school's badge, or one that is gone. */
    badgeId: text("badge_id"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("daily_values_cell_unique").on(
      t.schoolId,
      t.date,
      t.itemDefinitionId,
      t.targetKey,
      t.slot,
    ),
    foreignKey({
      name: "daily_values_item_fk",
      columns: [t.schoolId, t.itemDefinitionId],
      foreignColumns: [itemDefinitions.schoolId, itemDefinitions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "daily_values_target_fk",
      columns: [t.schoolId, t.targetId],
      foreignColumns: [targets.schoolId, targets.id],
    }),
    foreignKey({
      name: "daily_values_badge_fk",
      columns: [t.schoolId, t.badgeId],
      foreignColumns: [badgeDefinitions.schoolId, badgeDefinitions.id],
    }),
    check("daily_values_target_check", sql`${t.targetId} is null or ${t.targetRef} is null`),
    check(
      "daily_values_slot_check",
      sql`${t.slot} in ('all_day', 'am', 'pm') or ${t.slot} ~ '^[0-9]+$'`,
    ),
    check(
      "daily_values_text_color_check",
      sql`${t.textColor} is null or ${t.textColor} in ('red', 'blue', 'green', 'orange', 'purple', 'pink')`,
    ),
  ],
);

export type DailyValueRow = typeof dailyValues.$inferSelect;

/**
 * A duty definition: one kind of duty a school runs (DESIGN schedule
 * 4.7) — 日番, 日直, 週番, 清掃当番 — under the school's own name.
 * granularity says how the duty repeats (a whole day, morning /
 * afternoon halves, a week, or lesson periods); applicable_period
 * says when it is in force. For long_vacation_only and term the
 * platform calendar decides (its day types and its terms), so no
 * dates are configured here; the range columns belong to
 * custom_range. target_group_id names the axis when the duty is the
 * students' rather than the staff's; null is a staff duty.
 * is_active is the stop switch (Issue #86), as on item definitions
 * and locations: a stopped duty keeps its assignments and history
 * but takes no new ones. Deleting a definition cascades all of
 * that away, so stopping is the way to retire a duty.
 */
export const dutyDefinitions = pgTable(
  "duty_definitions",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    name: text("name").notNull(),
    granularity: text("granularity").notNull(),
    applicablePeriod: text("applicable_period").notNull(),
    applicableStartsOn: date("applicable_starts_on"),
    applicableEndsOn: date("applicable_ends_on"),
    targetGroupId: text("target_group_id"),
    sort: integer("sort").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    foreignKey({
      name: "duty_definitions_group_fk",
      columns: [t.schoolId, t.targetGroupId],
      foreignColumns: [targetGroups.schoolId, targetGroups.id],
    }),
    check(
      "duty_definitions_granularity_check",
      sql`${t.granularity} in ('day', 'am_pm', 'week', 'period')`,
    ),
    check(
      "duty_definitions_applicable_period_check",
      sql`${t.applicablePeriod} in ('all_year', 'term', 'long_vacation_only', 'custom_range', 'school_days')`,
    ),
    check(
      "duty_definitions_range_order",
      sql`${t.applicableStartsOn} is null or ${t.applicableEndsOn} is null or ${t.applicableStartsOn} <= ${t.applicableEndsOn}`,
    ),
  ],
);

export type DutyDefinitionRow = typeof dutyDefinitions.$inferSelect;

/**
 * The rotation rule of one duty definition (DESIGN schedule 4.7):
 * the roster, in order, and the weekdays the holder changes on.
 * The roster names the platform's staff masters (DESIGN-INTEGRATION
 * 2.4) — staff ids cannot be a foreign key from this database, so
 * membership in the school's staff is checked against the platform
 * when a rule is written (Issue #30). One rule per definition.
 * change_weekdays is null when the holder advances at every cell;
 * for a week duty its first entry is also the day the week starts
 * (週番の金曜交代 means the week runs Friday to Thursday).
 */
export const rotationRules = pgTable(
  "rotation_rules",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    dutyDefinitionId: text("duty_definition_id").notNull(),
    personIds: jsonb("person_ids").$type<string[]>().notNull(),
    changeWeekdays: jsonb("change_weekdays").$type<string[]>(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("rotation_rules_definition_unique").on(t.schoolId, t.dutyDefinitionId),
    foreignKey({
      name: "rotation_rules_definition_fk",
      columns: [t.schoolId, t.dutyDefinitionId],
      foreignColumns: [dutyDefinitions.schoolId, dutyDefinitions.id],
    }).onDelete("cascade"),
  ],
);

export type RotationRuleRow = typeof rotationRules.$inferSelect;

/**
 * One named season of a duty definition (Issue #215): a date
 * range — a long vacation, typically — with its own roster (the
 * season's lottery order) and, optionally, its own granularity
 * (null follows the definition's). Inside the season the
 * period's roster governs and the normal rotation pauses; the
 * roster names platform staff-master ids, like the rotation
 * rule's, so membership is checked against the platform when a
 * definition is written. Periods of one definition never
 * overlap (the write path refuses it). Deleting the definition
 * cascades its periods away, as with the rotation rule.
 */
export const dutyPeriods = pgTable(
  "duty_periods",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    dutyDefinitionId: text("duty_definition_id").notNull(),
    name: text("name").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    personIds: jsonb("person_ids").$type<string[]>().notNull(),
    granularity: text("granularity"),
    sort: integer("sort").default(0).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    foreignKey({
      name: "duty_periods_definition_fk",
      columns: [t.schoolId, t.dutyDefinitionId],
      foreignColumns: [dutyDefinitions.schoolId, dutyDefinitions.id],
    }).onDelete("cascade"),
    check(
      "duty_periods_granularity_check",
      sql`${t.granularity} is null or ${t.granularity} in ('day', 'am_pm')`,
    ),
    check("duty_periods_range_order", sql`${t.startsOn} <= ${t.endsOn}`),
  ],
);

export type DutyPeriodRow = typeof dutyPeriods.$inferSelect;

/**
 * One duty assignment (DESIGN schedule 4.7): who holds a duty on a
 * date (the week's first day for a week duty), in a slot. The holder
 * is a staff member (person_id, a platform staff-master id — no
 * foreign key is possible, so it is checked against the platform
 * when written) or, for a students' duty, a row of `targets`
 * (target_id, composite FK); never both. origin records how the
 * assignment came to be (auto generation, a manual set, a swap) and
 * is_manual_override marks a manual set that replaced a generated
 * one; automatic generation never overwrites a manual or swap row.
 * Audit columns follow DESIGN-AUTH-TENANCY 4.7.
 */
export const dutyAssignments = pgTable(
  "duty_assignments",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    dutyDefinitionId: text("duty_definition_id").notNull(),
    date: date("date").notNull(),
    slot: text("slot").default("all_day").notNull(),
    personId: text("person_id"),
    targetId: text("target_id"),
    note: text("note"),
    origin: text("origin").default("manual").notNull(),
    isManualOverride: boolean("is_manual_override").default(false).notNull(),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("duty_assignments_cell_unique").on(t.schoolId, t.dutyDefinitionId, t.date, t.slot),
    foreignKey({
      name: "duty_assignments_definition_fk",
      columns: [t.schoolId, t.dutyDefinitionId],
      foreignColumns: [dutyDefinitions.schoolId, dutyDefinitions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "duty_assignments_target_fk",
      columns: [t.schoolId, t.targetId],
      foreignColumns: [targets.schoolId, targets.id],
    }),
    check("duty_assignments_holder_check", sql`${t.personId} is null or ${t.targetId} is null`),
    check("duty_assignments_origin_check", sql`${t.origin} in ('auto', 'manual', 'swap')`),
    check(
      "duty_assignments_slot_check",
      sql`${t.slot} in ('all_day', 'am', 'pm', 'week') or ${t.slot} ~ '^[0-9]+$'`,
    ),
  ],
);

export type DutyAssignmentRow = typeof dutyAssignments.$inferSelect;

/**
 * A duty change: a swap, a substitution or a reassignment, kept as
 * a first-class, recorded operation rather than a silent edit of
 * the assignment (DESIGN schedule 4.7 / 4.7.1, Issue #31). The row
 * is created as a proposal (status proposed — a Viewer may propose
 * a change to their own assignment, DESIGN-AUTH-TENANCY 4.4) and an
 * Editor or Admin applies or declines it; applying rewrites the
 * assignment(s) in the same transaction and marks their origin
 * "swap". from / to are the holders before and after: for a swap,
 * assignment B's holder and assignment A's; for a substitution or
 * reassignment, the named replacement. Audit columns follow
 * DESIGN-AUTH-TENANCY 4.7 (requested_by / approved_by; approved_by
 * records whoever decided, on a decline as well as on an apply).
 * The definition carries a composite foreign key (deleting a
 * definition cascades its history away, as the prototype did),
 * but the two assignments deliberately carry none: a change is a
 * history record, and it must outlive the assignments it names —
 * applying a change whose assignment has gone fails cleanly and
 * leaves the proposal standing, instead of the history vanishing
 * with the assignment (the same no-FK treatment as event_values'
 * subject_id, Issue #29).
 */
export const dutyChanges = pgTable(
  "duty_changes",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    dutyDefinitionId: text("duty_definition_id").notNull(),
    kind: text("kind").notNull(),
    assignmentAId: text("assignment_a_id").notNull(),
    assignmentBId: text("assignment_b_id"),
    fromPersonId: text("from_person_id"),
    toPersonId: text("to_person_id"),
    reason: text("reason").default("").notNull(),
    requestedBy: text("requested_by").notNull(),
    approvedBy: text("approved_by"),
    status: text("status").default("proposed").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    foreignKey({
      name: "duty_changes_definition_fk",
      columns: [t.schoolId, t.dutyDefinitionId],
      foreignColumns: [dutyDefinitions.schoolId, dutyDefinitions.id],
    }).onDelete("cascade"),

    check("duty_changes_kind_check", sql`${t.kind} in ('swap', 'substitute', 'reassign')`),
    check("duty_changes_status_check", sql`${t.status} in ('proposed', 'applied', 'declined')`),
  ],
);

export type DutyChangeRow = typeof dutyChanges.$inferSelect;

/**
 * The one part of a duty conflict that IS stored (DESIGN schedule
 * 4.7.2, Issue #31): the record that a person looked at an
 * assignment × absence conflict and decided to leave it as it is,
 * with a reason. The conflict itself is derived on every read, so
 * when the absence disappears the conflict disappears with it —
 * this row stays, as the record of the decision (waived_by,
 * DESIGN-AUTH-TENANCY 4.7). The absence lives in the platform, so
 * absence_id is a plain platform id with no foreign key; the
 * assignment is this database's, and carries one. Recording the
 * same pair again updates the reason instead of duplicating.
 */
export const dutyConflictWaivers = pgTable(
  "duty_conflict_waivers",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    assignmentId: text("assignment_id").notNull(),
    absenceId: text("absence_id").notNull(),
    waivedBy: text("waived_by").notNull(),
    reason: text("reason").default("").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("duty_conflict_waivers_pair_unique").on(t.schoolId, t.assignmentId, t.absenceId),
    foreignKey({
      name: "duty_conflict_waivers_assignment_fk",
      columns: [t.schoolId, t.assignmentId],
      foreignColumns: [dutyAssignments.schoolId, dutyAssignments.id],
    }).onDelete("cascade"),
  ],
);

export type DutyConflictWaiverRow = typeof dutyConflictWaivers.$inferSelect;

/**
 * A view definition: how a slice of the schedule is shown, without
 * holding any data itself (DESIGN schedule 4.8). layout is one of
 * the 4.8.1 catalog keys, including the Phase 2 layouts — a
 * definition may name a layout a screen cannot render yet, and the
 * screen deals with that. layout_params and print_settings are
 * layout / print specific JSON kept as-is here (print_settings is
 * consumed by the printing issue). audience is the view's public
 * reach; the effective rank of a read through it is
 * max(0, audience rank) (DESIGN-AUTH-TENANCY 4.5, implemented as a
 * pure function in @school-manage/calendar-types).
 */
export const viewDefinitions = pgTable(
  "view_definitions",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    name: text("name").notNull(),
    layout: text("layout").notNull(),
    layoutParams: jsonb("layout_params_json").$type<Record<string, unknown>>(),
    audience: text("audience").notNull(),
    periodScope: text("period_scope").notNull(),
    printSettings: jsonb("print_settings").$type<Record<string, unknown>>(),
    /**
     * is_archived is the remove-from-list switch (Issue #87): an
     * archived view leaves the settings list's everyday face and
     * the view switcher, but the row — and everything that names
     * it, publications above all — stays and stays readable.
     * Deleting is the destructive operation; this is not.
     */
    isArchived: boolean("is_archived").default(false).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("view_definitions_school_name_unique").on(t.schoolId, t.name),
    check(
      "view_definitions_layout_check",
      sql`${t.layout} in ('month_rows', 'week_rows', 'year_columns', 'calendar_grid', 'week_timeline', 'transposed', 'two_column')`,
    ),
    check("view_definitions_audience_check", sql`${t.audience} in ('staff', 'family', 'public')`),
    check(
      "view_definitions_period_scope_check",
      sql`${t.periodScope} in ('week', 'two_weeks', 'month', 'year')`,
    ),
  ],
);

export type ViewDefinitionRow = typeof viewDefinitions.$inferSelect;

/**
 * One column of a view (DESIGN schedule 4.8). What it draws is
 * source_kind: an event category, a daily item, a duty, or an
 * attribute of the day itself. A daily_item column references its
 * item definition (composite FK; deleting an item a view still
 * uses is refused, so a view cannot silently lose a column). A duty
 * column keys into its duty definition the same way since Issue
 * #30 gave duty definitions a table in this database; deleting a
 * duty definition a view still uses is refused too. (The decision
 * PR #62 left open; the platform-side value_option_id stays keyless
 * because its table is in another database, Issue #28.)
 * target_group_id expands the column per target of that axis;
 * null shows the column once. group_same_values switches the
 * 4.8.2 same-value grouping for this column (default on).
 * vertical_writing stands the column's heading and values
 * upright in vertical strips on the rows tables and the
 * publications (Issue #241; default off, the long-standing
 * horizontal text).
 * line_break_parts switches a daily_item column's parts (one
 * per target group, DESIGN 4.8.2) from the one-line "／" join
 * to one part per line (Issue #240, default off — the joined
 * form is the look existing views have always had).
 */
export const viewColumns = pgTable(
  "view_columns",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    viewDefinitionId: text("view_definition_id").notNull(),
    sourceKind: text("source_kind").notNull(),
    itemDefinitionId: text("item_definition_id"),
    dutyDefinitionId: text("duty_definition_id"),
    targetGroupId: text("target_group_id"),
    groupSameValues: boolean("group_same_values").default(true).notNull(),
    verticalWriting: boolean("vertical_writing").default(false).notNull(),
    lineBreakParts: boolean("line_break_parts").default(false).notNull(),
    widthHint: integer("width_hint"),
    sort: integer("sort").default(0).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    foreignKey({
      name: "view_columns_view_fk",
      columns: [t.schoolId, t.viewDefinitionId],
      foreignColumns: [viewDefinitions.schoolId, viewDefinitions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "view_columns_item_fk",
      columns: [t.schoolId, t.itemDefinitionId],
      foreignColumns: [itemDefinitions.schoolId, itemDefinitions.id],
    }),
    foreignKey({
      name: "view_columns_duty_fk",
      columns: [t.schoolId, t.dutyDefinitionId],
      foreignColumns: [dutyDefinitions.schoolId, dutyDefinitions.id],
    }),
    foreignKey({
      name: "view_columns_target_group_fk",
      columns: [t.schoolId, t.targetGroupId],
      foreignColumns: [targetGroups.schoolId, targetGroups.id],
    }),
    check(
      "view_columns_source_kind_check",
      sql`${t.sourceKind} in ('event_category', 'daily_item', 'duty', 'day_attribute')`,
    ),
    check(
      "view_columns_source_ref_check",
      sql`(${t.sourceKind} = 'daily_item' and ${t.itemDefinitionId} is not null and ${t.dutyDefinitionId} is null)
        or (${t.sourceKind} = 'duty' and ${t.dutyDefinitionId} is not null and ${t.itemDefinitionId} is null)
        or (${t.sourceKind} in ('event_category', 'day_attribute') and ${t.itemDefinitionId} is null and ${t.dutyDefinitionId} is null)`,
    ),
  ],
);

export type ViewColumnRow = typeof viewColumns.$inferSelect;

/**
 * One month's accompanying notes for one view (Issue #46; DESIGN
 * schedule 7: the student table's 生活目標・健康目標 are monthly
 * metadata carried as the view's accompanying information). The
 * notes belong to the view, not to the days: a student view's
 * November carries November's goals, and another view of the same
 * month carries none unless they are written for it. One row per
 * view and month; either goal may stand empty (null) while the
 * other is written. Deleting the view takes its notes with it —
 * the notes name nothing outside the view, unlike a publication,
 * which is the issued record and so restricts the delete.
 */
export const viewMonthNotes = pgTable(
  "view_month_notes",
  {
    schoolId: text("school_id").notNull(),
    viewDefinitionId: text("view_definition_id").notNull(),
    /** The month the notes accompany, as YYYY-MM. */
    month: text("month").notNull(),
    lifeGoal: text("life_goal"),
    healthGoal: text("health_goal"),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.viewDefinitionId, t.month] }),
    foreignKey({
      name: "view_month_notes_view_fk",
      columns: [t.schoolId, t.viewDefinitionId],
      foreignColumns: [viewDefinitions.schoolId, viewDefinitions.id],
    }).onDelete("cascade"),
    check("view_month_notes_month_check", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
);

export type ViewMonthNoteRow = typeof viewMonthNotes.$inferSelect;

/** The effective print settings of one publication (DESIGN
 *  schedule 9.1): paper, orientation, margin and the font-size
 *  step. The view definition carries the school's defaults in its
 *  own print_settings JSON; a publication records the settings it
 *  was actually generated with, so the settings are part of the
 *  snapshot, not a pointer back at a definition that may change. */
export interface PublicationPrintSettings {
  paper: "A4" | "A3";
  orientation: "landscape" | "portrait";
  marginMm: number;
  fontScale: "small" | "medium" | "large";
}

/**
 * The structured snapshot of one publication (Issue #48): the
 * month as it was issued, day by day — each date's day type and
 * each view column's cell text, exactly as the stored document
 * prints them. The version list's diffs are computed from these
 * snapshots (the document itself is HTML for handing out, not a
 * thing to compare), so a later version can say which days and
 * items changed since the previous one. Publications issued
 * before Issue #48 carry no snapshot (null): they can be listed
 * and re-read, but not diffed.
 */
export interface PublicationSnapshot {
  version: 1;
  days: Array<{
    date: string;
    dayType: string;
    cells: Array<{ columnId: string; label: string; text: string }>;
  }>;
}

/**
 * One issued version of a view's month table (DESIGN schedule
 * 4.8 `publications`, 9.1): who issued which view's which month,
 * under what version label, and the document that was handed out.
 *
 * The document is generated on the server at publish time — from
 * the same getRange bundle the screen draws, so paper and screen
 * cannot drift apart — and stored verbatim in document_html. An
 * issued document never changes: editing the underlying data
 * afterwards leaves this row untouched, and handing the document
 * out again is a re-read of this row, never a regeneration (the
 * immutability DESIGN-AUTH-TENANCY 4.5 assigns to the PDF: 公開
 * URL は最新の内容、PDF は配った時点の版）. The stored format is
 * a self-contained print HTML document (document_format "html"):
 * it carries its own @page rules (paper, orientation, margins,
 * page-number footer) and prints to PDF from any browser, which
 * keeps the snapshot free of a binary generator and a bundled
 * Japanese font. The view foreign key is a plain restrict: a
 * view that has publications cannot be deleted, so the issue
 * history cannot vanish with its definition.
 *
 * Issue #48 grows the record around the document, never the
 * document itself: the version label and the note may be edited
 * afterwards (a label is corrected, a distribution is noted),
 * and an issue may be cancelled — cancelled_at is stamped and
 * the row stays in the history as a cancelled version, so what
 * was handed out, and later withdrawn, stays traceable. The
 * document and the structured snapshot (snapshot_json, the
 * day-by-day cell texts the version diffs read) are written
 * once at publish time and never rewritten, like the document
 * they accompany.
 *
 * Issue #49 issues the other table layouts as well (the week
 * table, the year table, the month calendar), so a version
 * names the period it covers: range_from / range_to are the
 * issued span's first and last days. Rows issued before this
 * carry null for both, and their period is their target month
 * — target_month stays on every row as the month the span
 * starts in, the key the version list's month filter reads.
 */
export const publications = pgTable(
  "publications",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    viewDefinitionId: text("view_definition_id").notNull(),
    targetMonth: text("target_month").notNull(),
    versionLabel: text("version_label").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).defaultNow().notNull(),
    publishedBy: text("published_by").notNull(),
    snapshotNote: text("snapshot_note"),
    printSettings: jsonb("print_settings").$type<PublicationPrintSettings>().notNull(),
    documentFormat: text("document_format").default("html").notNull(),
    documentHtml: text("document_html").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    snapshotJson: jsonb("snapshot_json").$type<PublicationSnapshot>(),
    rangeFrom: date("range_from"),
    rangeTo: date("range_to"),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    foreignKey({
      name: "publications_view_fk",
      columns: [t.schoolId, t.viewDefinitionId],
      foreignColumns: [viewDefinitions.schoolId, viewDefinitions.id],
    }),
    check("publications_target_month_check", sql`${t.targetMonth} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check("publications_document_format_check", sql`${t.documentFormat} in ('html')`),
  ],
);

export type PublicationRow = typeof publications.$inferSelect;

/**
 * An additional item value attached to a platform record (DESIGN
 * schedule 4.5 `event_values`, DESIGN-INTEGRATION 10 implementation
 * 2): the school-defined extras of an event or an absence (a
 * deadline's destination, the details of a business trip) live in
 * this database, keyed by the platform record's id, because the
 * platform holds only the shared skeleton. subject_kind says which
 * platform record subject_id names; there is deliberately no
 * foreign key on it — the record lives in another database, and its
 * existence is established by the platform call that precedes the
 * values write (Issue #29).
 *
 * The target and typed-value columns follow daily_values exactly
 * (same TargetRef / target_key treatment, same value columns), so a
 * value reads the same whichever table holds it. The target is
 * optional here (DESIGN 4.5: target_id nullable): a value that is
 * not split by target carries the empty target key alongside any
 * per-target values of the same item.
 */
export const eventValues = pgTable(
  "event_values",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    subjectKind: text("subject_kind").notNull(),
    subjectId: text("subject_id").notNull(),
    itemDefinitionId: text("item_definition_id").notNull(),
    targetId: text("target_id"),
    targetRef: jsonb("target_ref").$type<TargetRef>(),
    targetKey: text("target_key").default("").notNull(),
    valueText: text("value_text"),
    valueTime: text("value_time"),
    valueTimeEnd: text("value_time_end"),
    valueNumber: doublePrecision("value_number"),
    valueBoolean: boolean("value_boolean"),
    valueOptionId: text("value_option_id"),
    valuePersonId: text("value_person_id"),
    valueJson: jsonb("value_json"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("event_values_subject_item_unique").on(
      t.schoolId,
      t.subjectKind,
      t.subjectId,
      t.itemDefinitionId,
      t.targetKey,
    ),
    foreignKey({
      name: "event_values_item_fk",
      columns: [t.schoolId, t.itemDefinitionId],
      foreignColumns: [itemDefinitions.schoolId, itemDefinitions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "event_values_target_fk",
      columns: [t.schoolId, t.targetId],
      foreignColumns: [targets.schoolId, targets.id],
    }),
    check("event_values_subject_kind_check", sql`${t.subjectKind} in ('event', 'absence')`),
    check("event_values_target_check", sql`${t.targetId} is null or ${t.targetRef} is null`),
  ],
);

export type EventValueRow = typeof eventValues.$inferSelect;

/** One step of a kind template's quick-entry flow (DESIGN schedule
 *  6.5): a built-in step (the person, the location, the time band,
 *  the leave subdivision) or one of the kind's own items. An "item"
 *  step names its item definition once the school has bound one;
 *  the shipped deadline default leaves it null (its item is the
 *  school's own submission-destination definition). */
export interface KindTemplateStep {
  kind: "person" | "purpose" | "location" | "time" | "subdivision" | "item";
  /** The item an "item" step is bound to; null while unbound (and
   *  for the built-in steps, which name no item). The store
   *  normalizes a missing binding to null, so stored steps always
   *  carry the field. */
  itemDefinitionId: string | null;
}

/**
 * A kind template (DESIGN schedule 6.3.1 / 6.5): per event kind,
 * which items are shown, what the person is called （担当者／出張者／
 * 取得者）, what the cell display leads with (the title, the person,
 * or both), and the quick-entry step order. subject_kind records
 * where the platform stores entries of this kind: business trips
 * and leave are platform absences, not events — the template says
 * so, as Issue #29 requires. kind_code is the platform's kind code
 * within the subject (the shared event / absence kind lists);
 * steps and item_definition_ids are kept as JSON, in display order.
 */
export const kindTemplates = pgTable(
  "kind_templates",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    subjectKind: text("subject_kind").notNull(),
    kindCode: text("kind_code").notNull(),
    personLabel: text("person_label").notNull(),
    displaySource: text("display_source").notNull(),
    steps: jsonb("steps").$type<KindTemplateStep[]>().notNull(),
    itemDefinitionIds: jsonb("item_definition_ids").$type<string[]>().default([]).notNull(),
    sort: integer("sort").default(0).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("kind_templates_school_key_unique").on(t.schoolId, t.key),
    check("kind_templates_subject_kind_check", sql`${t.subjectKind} in ('event', 'absence')`),
    check(
      "kind_templates_kind_code_check",
      sql`(${t.subjectKind} = 'event' and ${t.kindCode} in ('event', 'meeting', 'exam', 'deadline', 'other'))
        or (${t.subjectKind} = 'absence' and ${t.kindCode} in ('business_trip', 'training', 'leave', 'other'))`,
    ),
    check(
      "kind_templates_display_source_check",
      sql`${t.displaySource} in ('title', 'person', 'person_title')`,
    ),
  ],
);

export type KindTemplateRow = typeof kindTemplates.$inferSelect;

/**
 * One public viewing token for one view (DESIGN-AUTH-TENANCY 4.5,
 * DESIGN schedule 9): the URL a school hands to families
 * (guardians and students) or the public so the view can be read
 * without an account. Tokens are per view, not per school, so the
 * tokens of the two family month tables can be revoked
 * independently.
 *
 * Only the token's hash is stored (SHA-256, hex): the row can prove
 * a presented token without being able to reproduce it, so a leaked
 * table does not leak working URLs. The raw token is returned once,
 * by the issuing action, and never stored or listed again. A token
 * is live until revoked_at is set; revocation is the answer to
 * DESIGN schedule 9's rule that knowing a URL is not itself a
 * permission — a URL that has spread too far can be killed and a
 * new one issued. The row itself is the record of issue and
 * revocation (created_by / created_at / revoked_at), the way a
 * publication row carries its publisher and date.
 *
 * Only views whose audience is family / public may hold
 * tokens; that rule is checked by the issuing action (it needs the
 * view's audience, and a database check could not say why). The
 * view foreign key cascades: a token names a view, and when the
 * view is deleted its URLs die with it — unlike a publication,
 * whose issued document must keep naming its view (restrict there).
 */
export const publicViewTokens = pgTable(
  "public_view_tokens",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    viewDefinitionId: text("view_definition_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    unique("public_view_tokens_hash_unique").on(t.tokenHash),
    foreignKey({
      name: "public_view_tokens_view_fk",
      columns: [t.schoolId, t.viewDefinitionId],
      foreignColumns: [viewDefinitions.schoolId, viewDefinitions.id],
    }).onDelete("cascade"),
  ],
);

export type PublicViewTokenRow = typeof publicViewTokens.$inferSelect;

/**
 * This product's audit log (Issue #159): the record of operations
 * the design says must leave a trace (DESIGN-AUTH-TENANCY 4.7 —
 * preset application among them). The platform keeps its own
 * audit_log for platform-side operations, but no product-facing
 * write path to it exists, so the schedule-side applications —
 * the standard setup's three entry points (automatic, the
 * settings button, the operator command) — record here instead,
 * in the same column shape as the platform's table. Append-only:
 * rows are written inside the same transaction as the change they
 * describe, and nothing updates or deletes them.
 */
export const auditLog = pgTable("audit_log", {
  id: text("id").primaryKey(),
  schoolId: text("school_id"),
  personId: text("person_id"),
  action: text("action").notNull(),
  target: text("target").notNull(),
  summary: text("summary").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type AuditLogRow = typeof auditLog.$inferSelect;

/**
 * One day's saved entry order (Issue #178): the sequence the
 * school's staff chose for the entries a day's cells show —
 * events and absences together, since a cell mixes them. The
 * platform's events and absences carry no order, so the
 * sequence lives here, on the schedule side, keyed by the
 * subject's kind and id (the two live in different platform
 * tables). One row per (day, subject); `position` is the
 * subject's place in that day's sequence. Rows naming a
 * subject that no longer exists are ignored when read (the
 * shared applyEntryOrder rule), so a deletion on the platform
 * side needs no cleanup here.
 */
export const dayEntryOrders = pgTable(
  "day_entry_orders",
  {
    schoolId: text("school_id").notNull(),
    /** The day the order belongs to, as YYYY-MM-DD. */
    date: date("date", { mode: "string" }).notNull(),
    /** "event" or "absence" (the platform table the id lives in). */
    subjectKind: text("subject_kind").notNull(),
    subjectId: text("subject_id").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.date, t.subjectKind, t.subjectId] }),
    check("day_entry_orders_subject_kind", sql`${t.subjectKind} IN ('event', 'absence')`),
  ],
);

export type DayEntryOrderRow = typeof dayEntryOrders.$inferSelect;

/**
 * A staff member's request for an entry (Issue #266, ODN's
 * decisions of 2026-12-19): a member who may not write the
 * table — a Viewer — asks for an event, a business trip or a
 * leave, with the same fields an entry is made of and a short
 * memo to whoever decides. The request is not an entry: the
 * tables never draw it as one, only as a small mark on its
 * cell. An Editor or an Admin approves it (after correcting it,
 * if need be), and the approval makes the entry on the
 * platform under the approver's own session — or rejects it,
 * with a reason. A leave request is the Admin's alone to
 * decide, and its contents stay with the Admin and the person
 * (the leave privacy rule).
 *
 * `payload` is the entry as the platform will be sent it (the
 * event or absence input, without style or badge), `values` its
 * additional items (event_values inputs). `fromDate` / `toDate`
 * place the request on the table, `staffId` names the absence's
 * person. Once approved, `createdSubjectId` is the entry the
 * approval made: the approver's undo removes it and puts the
 * request back to pending.
 */
export const entryRequests = pgTable(
  "entry_requests",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    /** "event" or "absence": which platform record it asks for. */
    subjectKind: text("subject_kind").notNull(),
    /** The event kind or absence kind code of the record. */
    kind: text("kind").notNull(),
    /** The kind template the request was made under, if any:
     *  the column it marks and the form it reopens in. */
    templateKey: text("template_key"),
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    staffId: text("staff_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    values: jsonb("values").$type<unknown[]>().default([]).notNull(),
    memo: text("memo"),
    status: text("status").default("pending").notNull(),
    requestedBy: text("requested_by").notNull(),
    /** The sender's staff id (their membership's teacher_id),
     *  when they have one: the screens name the sender by it. */
    requesterTeacherId: text("requester_teacher_id"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    rejectReason: text("reject_reason"),
    /** The id of the entry the approval made (set once it
     *  stands, while the status is "approved"). */
    createdSubjectId: text("created_subject_id"),
    /** The made entry's revision as the approval left it: an
     *  undo after someone else changed the entry is refused
     *  rather than deleting their change with it. */
    createdSubjectRevision: integer("created_subject_revision"),
    /** The entry's item values as the approval left them (a digest),
     *  so an undo can see a later change to the items alone — a
     *  save that leaves the entry's own revision where it was. */
    createdValuesDigest: text("created_values_digest"),
    /** The entry id an approval chose when it was accepted. Kept
     *  through a failed attempt, so a retry makes — or finds — the
     *  very same entry and never a second one; cleared by an undo,
     *  so an approval made again starts a fresh entry. */
    reservedSubjectId: text("reserved_subject_id"),
    revision: integer("revision").default(1).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    check("entry_requests_subject_kind_check", sql`${t.subjectKind} in ('event', 'absence')`),
    check(
      "entry_requests_status_check",
      sql`${t.status} in ('pending', 'approving', 'approved', 'rejected')`,
    ),
    check("entry_requests_dates_check", sql`${t.toDate} >= ${t.fromDate}`),
  ],
);

export type EntryRequestRow = typeof entryRequests.$inferSelect;

/**
 * A task with a deadline (Issue #380, ODN's decisions of
 * 2026-12-28). A "personal" task belongs to the member who
 * registered it and is never shown to anyone else — an Admin
 * included; a "shared" task is every member's, or that of the
 * members it is narrowed to (taskAssignees, Issue #394). The scope
 * is fixed when the task is made. Tasks are not events: they stay in
 * this database, off the range bundle the family tables, the
 * public page and the issued documents are drawn from.
 */
export const tasks = pgTable(
  "tasks",
  {
    schoolId: text("school_id").notNull(),
    id: text("id").notNull(),
    /** "personal" or "shared". */
    scope: text("scope").notNull(),
    title: text("title").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    /** HH:MM, or null for a deadline that names the day alone. */
    dueTime: text("due_time"),
    memo: text("memo"),
    /** The platform's person id of the member who registered it. */
    createdBy: text("created_by").notNull(),
    /** That member's staff id, when they have one: the screens
     *  name them by it. */
    creatorTeacherId: text("creator_teacher_id"),
    revision: integer("revision").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.id] }),
    index("tasks_school_due_idx").on(t.schoolId, t.dueDate),
    check("tasks_scope_check", sql`${t.scope} in ('personal', 'shared')`),
    check(
      "tasks_due_time_check",
      sql`${t.dueTime} is null or ${t.dueTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

export type TaskRow = typeof tasks.$inferSelect;

/**
 * One member's completion of one task (Issue #380): a row means
 * done, and when. A shared task gathers one row per member who has
 * finished it; deleting the task takes its rows with it.
 */
export const taskCompletions = pgTable(
  "task_completions",
  {
    schoolId: text("school_id").notNull(),
    taskId: text("task_id").notNull(),
    userId: text("user_id").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.taskId, t.userId] }),
    foreignKey({
      columns: [t.schoolId, t.taskId],
      foreignColumns: [tasks.schoolId, tasks.id],
      name: "task_completions_task_fk",
    }).onDelete("cascade"),
  ],
);

export type TaskCompletionRow = typeof taskCompletions.$inferSelect;

/**
 * The members a shared task is narrowed to (Issue #394), one row
 * each. A task without a row is every member's — which is what
 * every task made before this table is. Deleting the task takes
 * its rows with it.
 */
export const taskAssignees = pgTable(
  "task_assignees",
  {
    schoolId: text("school_id").notNull(),
    taskId: text("task_id").notNull(),
    /** The platform's person id, as in task_completions. */
    userId: text("user_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.schoolId, t.taskId, t.userId] }),
    foreignKey({
      columns: [t.schoolId, t.taskId],
      foreignColumns: [tasks.schoolId, tasks.id],
      name: "task_assignees_task_fk",
    }).onDelete("cascade"),
  ],
);
