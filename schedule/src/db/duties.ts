import { randomUUID } from "node:crypto";
import { and, asc, between, eq, inArray, lt } from "drizzle-orm";
import {
  addDays,
  datesInRange,
  dutyAppliesOn,
  isDutyDayInPeriod,
  nextRotationIndex,
  periodForDate,
  planSegmentedRotation,
  slotsForGranularity,
  weekStartOf,
  type DutyApplicablePeriod,
  type DutyDayFacts,
  type DutyGranularity,
  type SegmentedRotationSegment,
  type Weekday,
} from "@school-manage/calendar-types";
import type { Db } from "./client.js";
import {
  dutyAssignments,
  dutyDefinitions,
  dutyPeriods,
  rotationRules,
  type DutyAssignmentRow,
  type DutyDefinitionRow,
  type DutyPeriodRow,
  type RotationRuleRow,
} from "./schema.js";
import type { DutyDefinitionInput } from "../duties/types.js";

/**
 * The duty store (Issue #30): duty definitions, their rotation
 * rules, and the assignments. Every query carries the school_id
 * condition (DESIGN-AUTH-TENANCY 3.3); the composite foreign keys
 * are the second line of defence. Automatic generation is a draft
 * (DESIGN schedule 4.7): applying a rotation writes only cells
 * that are empty or hold an earlier automatic assignment, and
 * never overwrites a manual or swap row.
 */

function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export interface DutyDefinitionWithRule extends DutyDefinitionRow {
  rotation: RotationRuleRow | null;
  /** The definition's seasons (Issue #215), in display order. */
  periods: DutyPeriodRow[];
}

export async function getDutyDefinitions(
  db: Db,
  schoolId: string,
): Promise<DutyDefinitionWithRule[]> {
  const [definitionRows, ruleRows, periodRows] = await Promise.all([
    db
      .select()
      .from(dutyDefinitions)
      .where(eq(dutyDefinitions.schoolId, schoolId))
      .orderBy(asc(dutyDefinitions.sort), asc(dutyDefinitions.id)),
    db.select().from(rotationRules).where(eq(rotationRules.schoolId, schoolId)),
    db
      .select()
      .from(dutyPeriods)
      .where(eq(dutyPeriods.schoolId, schoolId))
      .orderBy(asc(dutyPeriods.sort), asc(dutyPeriods.id)),
  ]);
  return definitionRows.map((definition) => ({
    ...definition,
    rotation: ruleRows.find((r) => r.dutyDefinitionId === definition.id) ?? null,
    periods: periodRows.filter((p) => p.dutyDefinitionId === definition.id),
  }));
}

export async function getDutyDefinition(
  db: Db,
  schoolId: string,
  id: string,
): Promise<DutyDefinitionWithRule | null> {
  const all = await getDutyDefinitions(db, schoolId);
  return all.find((d) => d.id === id) ?? null;
}

export async function upsertDutyDefinition(
  db: Db,
  schoolId: string,
  input: DutyDefinitionInput,
): Promise<DutyDefinitionWithRule> {
  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .insert(dutyDefinitions)
        .values({
          schoolId,
          id: input.id,
          name: input.name,
          granularity: input.granularity,
          applicablePeriod: input.applicablePeriod,
          applicableStartsOn: input.applicableStartsOn ?? null,
          applicableEndsOn: input.applicableEndsOn ?? null,
          targetGroupId: input.targetGroupId ?? null,
          sort: input.sort ?? 0,
          isActive: input.isActive ?? true,
        })
        .onConflictDoUpdate({
          target: [dutyDefinitions.schoolId, dutyDefinitions.id],
          set: {
            name: input.name,
            granularity: input.granularity,
            applicablePeriod: input.applicablePeriod,
            applicableStartsOn: input.applicableStartsOn ?? null,
            applicableEndsOn: input.applicableEndsOn ?? null,
            targetGroupId: input.targetGroupId ?? null,
            sort: input.sort ?? 0,
            isActive: input.isActive ?? true,
          },
        })
        .returning();
      const definition = rows[0] as DutyDefinitionRow;
      if (input.rotation !== undefined) {
        await tx
          .delete(rotationRules)
          .where(
            and(eq(rotationRules.schoolId, schoolId), eq(rotationRules.dutyDefinitionId, input.id)),
          );
        if (input.rotation) {
          await tx.insert(rotationRules).values({
            schoolId,
            id: randomUUID(),
            dutyDefinitionId: input.id,
            personIds: input.rotation.personIds,
            changeWeekdays: input.rotation.changeWeekdays ?? null,
          });
        }
      }
      if (input.periods !== undefined) {
        await tx
          .delete(dutyPeriods)
          .where(
            and(eq(dutyPeriods.schoolId, schoolId), eq(dutyPeriods.dutyDefinitionId, input.id)),
          );
        for (const [i, period] of input.periods.entries()) {
          await tx.insert(dutyPeriods).values({
            schoolId,
            id: period.id,
            dutyDefinitionId: input.id,
            name: period.name,
            startsOn: period.startsOn,
            endsOn: period.endsOn,
            personIds: period.personIds,
            granularity: period.granularity ?? null,
            sort: period.sort ?? i,
          });
        }
      }
      const rules = await tx
        .select()
        .from(rotationRules)
        .where(
          and(eq(rotationRules.schoolId, schoolId), eq(rotationRules.dutyDefinitionId, input.id)),
        );
      const periodRows = await tx
        .select()
        .from(dutyPeriods)
        .where(and(eq(dutyPeriods.schoolId, schoolId), eq(dutyPeriods.dutyDefinitionId, input.id)))
        .orderBy(asc(dutyPeriods.sort), asc(dutyPeriods.id));
      // A rotation generates assignments for people, but a duty
      // on a target group takes targets, never people (the manual
      // path refuses the same combination per cell). Reject the
      // pair here, on the definition as it would stand after this
      // save — including a rule kept from before when only the
      // target group is being set. Throwing rolls the save back.
      // A season's roster names people the same way, so seasons
      // are refused on a target-group duty too (Issue #215).
      if (definition.targetGroupId && rules.length > 0) {
        throw new Error("a duty on a target group cannot have a rotation rule");
      }
      if (definition.targetGroupId && periodRows.length > 0) {
        throw new Error("a duty on a target group cannot have duty periods");
      }
      return {
        ...definition,
        rotation: (rules[0] as RotationRuleRow | undefined) ?? null,
        periods: periodRows as DutyPeriodRow[],
      };
    });
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      throw new Error(
        "a duty definition references a target group that does not exist in this school",
      );
    }
    throw error;
  }
}

export async function deleteDutyDefinition(db: Db, schoolId: string, id: string): Promise<boolean> {
  try {
    const rows = await db
      .delete(dutyDefinitions)
      .where(and(eq(dutyDefinitions.schoolId, schoolId), eq(dutyDefinitions.id, id)))
      .returning();
    return rows.length > 0;
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      throw new Error(`duty definition is used by a view and cannot be deleted: ${id}`);
    }
    throw error;
  }
}

export interface GetAssignmentsQuery {
  from: string;
  to: string;
  dutyDefinitionId?: string | undefined;
}

export async function getAssignments(
  db: Db,
  schoolId: string,
  query: GetAssignmentsQuery,
): Promise<DutyAssignmentRow[]> {
  const conditions = [
    eq(dutyAssignments.schoolId, schoolId),
    between(dutyAssignments.date, query.from, query.to),
  ];
  if (query.dutyDefinitionId) {
    conditions.push(eq(dutyAssignments.dutyDefinitionId, query.dutyDefinitionId));
  }
  return db
    .select()
    .from(dutyAssignments)
    .where(and(...conditions))
    .orderBy(
      asc(dutyAssignments.date),
      asc(dutyAssignments.dutyDefinitionId),
      asc(dutyAssignments.slot),
    );
}

export interface SetAssignmentEntry {
  dutyDefinitionId: string;
  date: string;
  slot: string;
  personId: string | null;
  targetId: string | null;
  note: string | null;
}

/**
 * Sets one cell by hand. A manual set over an automatic row keeps
 * the row (and its created_by) and marks it as a manual override;
 * over a manual or swap row it simply replaces the holder. Naming
 * no holder at all empties the cell but leaves a manual row with
 * no holder (the holder check allows both to be null): the cell
 * was cleared on purpose, and because a plan keeps manual rows,
 * the next automatic generation leaves it empty instead of
 * refilling it as if nobody had touched it.
 */
export async function setAssignment(
  db: Db,
  schoolId: string,
  entry: SetAssignmentEntry,
  actor: string,
): Promise<DutyAssignmentRow> {
  return db.transaction(async (tx) => {
    const cell = and(
      eq(dutyAssignments.schoolId, schoolId),
      eq(dutyAssignments.dutyDefinitionId, entry.dutyDefinitionId),
      eq(dutyAssignments.date, entry.date),
      eq(dutyAssignments.slot, entry.slot),
    );
    const existing = (await tx.select().from(dutyAssignments).where(cell))[0] as
      DutyAssignmentRow | undefined;
    if (existing) {
      const rows = await tx
        .update(dutyAssignments)
        .set({
          personId: entry.personId,
          targetId: entry.targetId,
          note: entry.note,
          origin: "manual",
          isManualOverride: existing.origin === "auto" ? true : existing.isManualOverride,
          updatedBy: actor,
          updatedAt: new Date(),
        })
        .where(cell)
        .returning();
      return rows[0] as DutyAssignmentRow;
    }
    const rows = await tx
      .insert(dutyAssignments)
      .values({
        schoolId,
        id: randomUUID(),
        dutyDefinitionId: entry.dutyDefinitionId,
        date: entry.date,
        slot: entry.slot,
        personId: entry.personId,
        targetId: entry.targetId,
        note: entry.note,
        origin: "manual",
        isManualOverride: false,
        createdBy: actor,
        updatedBy: actor,
      })
      .returning();
    return rows[0] as DutyAssignmentRow;
  });
}

/**
 * One cell of a rotation plan. "create" fills an empty cell,
 * "replace" rewrites an earlier automatic assignment, and "keep"
 * leaves the cell exactly as it is — a manual or swap row, or an
 * automatic row already naming the planned holder.
 */
export interface RotationPlanCell {
  date: string;
  slot: string;
  personId: string;
  action: "create" | "replace" | "keep";
  existing: DutyAssignmentRow | null;
}

export interface BuildRotationPlanInput {
  definition: DutyDefinitionWithRule;
  range: { from: string; to: string };
  /** The period numbers to fill for a period-granularity duty
   *  (its fixed slot list is empty: the periods belong to the
   *  day pattern). The other granularities derive their slots
   *  per date and ignore this. */
  slots: readonly string[];
  /** What the platform calendar says about a date. */
  factsOf: (date: string) => DutyDayFacts;
}

/** The display order of the slots a day can carry, across
 *  granularities: a whole day first, then morning / afternoon,
 *  the week, then lesson periods by number. */
const SLOT_RANK = new Map([
  ["all_day", 0],
  ["am", 1],
  ["pm", 2],
  ["week", 3],
]);

function slotRank(slot: string): number {
  const rank = SLOT_RANK.get(slot);
  if (rank !== undefined) return rank;
  const n = Number(slot);
  return Number.isNaN(n) ? 90 : 10 + n;
}

/** A definition's period rows as the shared logic reads them
 *  (the stored granularity text is the shared enum by check
 *  constraint). */
export function dutyPeriodsLike(definition: DutyDefinitionWithRule): {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  personIds: string[];
  granularity: DutyGranularity | null;
}[] {
  return definition.periods.map((p) => ({
    ...p,
    granularity: p.granularity as DutyGranularity | null,
  }));
}

/**
 * The granularity in force on one date (Issue #215, 論点8): a
 * duty period's own when it names one — a season may split the
 * day while the rest of the year turns by whole days — and the
 * definition's otherwise. Only the per-day granularities (day /
 * am_pm) vary by season; a week or period duty keeps its
 * granularity all year.
 */
export function dutyGranularityOn(
  definition: DutyDefinitionWithRule,
  date: string,
): DutyGranularity {
  const granularity = definition.granularity as DutyGranularity;
  if (granularity !== "day" && granularity !== "am_pm") return granularity;
  const period = periodForDate(dutyPeriodsLike(definition), date);
  return period?.granularity ?? granularity;
}

/**
 * The slots a definition fills on one date, or an empty list
 * when the duty is not in force that day. A date inside one of
 * the definition's periods answers by the period's rule (every
 * day but a closed day, Issue #215 論点4); any other date
 * answers by the applicable period. The slots follow the
 * granularity in force on the date (論点8). A period-granularity
 * duty names its slots through the day pattern, which this
 * layer does not read, so it answers no slots here — the same
 * reason its rotation takes the slots as input (Issue #30).
 * For a week duty the caller passes week-start dates; every
 * in-force one answers the single "week" slot.
 */
export function dutyCellsForDate(
  definition: DutyDefinitionWithRule,
  date: string,
  facts: DutyDayFacts,
): string[] {
  const period = periodForDate(dutyPeriodsLike(definition), date);
  if (period) {
    if (!isDutyDayInPeriod(facts, date)) return [];
  } else if (
    !dutyAppliesOn(
      {
        applicablePeriod: definition.applicablePeriod as DutyApplicablePeriod,
        startsOn: definition.applicableStartsOn,
        endsOn: definition.applicableEndsOn,
      },
      date,
      facts,
    )
  ) {
    return [];
  }
  const granularity = dutyGranularityOn(definition, date);
  if (granularity === "period") return [];
  return slotsForGranularity(granularity);
}

/**
 * Computes a rotation over a range without writing anything (the
 * preview; applyRotationPlan consumes the same plan). The unit
 * dates are the dates the definition is in force on; for a week
 * duty they are the week starts, the week beginning on the rule's
 * first change weekday when one is named (金曜交代), else Monday.
 * The cycle resumes after the most recent holder before the range,
 * so generating month by month continues the rotation.
 *
 * A definition's periods (Issue #215) lay their own lists over
 * their dates: inside a period the period's roster turns,
 * starting from its own standing rows, and the normal cycle
 * pauses — it resumes after the last normal holder before the
 * range, never after a period's holder. The slots of a date
 * follow the granularity in force on it (論点8), so one plan
 * can hold whole-day cells and morning / afternoon cells side
 * by side.
 */
export async function buildRotationPlan(
  db: Db,
  schoolId: string,
  input: BuildRotationPlanInput,
): Promise<RotationPlanCell[]> {
  const { definition, range, factsOf } = input;
  const rule = definition.rotation;
  const periodSlots = [...input.slots].sort((a, b) => Number(a) - Number(b));

  // The first unit date: for a week duty the range can start
  // mid-week, and the first unit is that week's start, which is
  // BEFORE range.from. Every read below is aligned to this date —
  // reading existing rows from range.from would miss the week
  // row that opens the range (the plan would try to create it
  // again and hit the cell unique constraint), and the "earlier"
  // boundary must sit here too, or that opening row counts as
  // the previous holder and the rotation shifts by one.
  const weekStart = (rule?.changeWeekdays?.[0] as Weekday | undefined) ?? "mon";
  const firstUnitDate =
    definition.granularity === "week" ? weekStartOf(range.from, weekStart) : range.from;

  const periodsLike = dutyPeriodsLike(definition);
  const cells: { date: string; slot: string; segment: string }[] = [];
  const pushDate = (date: string) => {
    const facts = factsOf(date);
    const period = periodForDate(periodsLike, date);
    let slots: string[];
    if (definition.granularity === "period") {
      // A period-granularity duty fills the named period
      // numbers on its in-force dates; seasons do not vary its
      // granularity (dutyGranularityOn), only its list.
      if (period ? !isDutyDayInPeriod(facts, date) : !dutyCellsApplies(definition, date, facts))
        return;
      slots = periodSlots;
    } else {
      slots = dutyCellsForDate(definition, date, facts);
    }
    for (const slot of slots) {
      cells.push({ date, slot, segment: period ? period.id : "normal" });
    }
  };
  if (definition.granularity === "week") {
    for (let date = firstUnitDate; date <= range.to; date = addDays(date, 7)) pushDate(date);
  } else {
    for (const date of datesInRange(range.from, range.to)) pushDate(date);
  }
  if (cells.length === 0) return [];

  const earlier = await db
    .select()
    .from(dutyAssignments)
    .where(
      and(
        eq(dutyAssignments.schoolId, schoolId),
        eq(dutyAssignments.dutyDefinitionId, definition.id),
        lt(dutyAssignments.date, firstUnitDate),
      ),
    )
    .orderBy(asc(dutyAssignments.date));
  // Where each segment's cycle resumes: after the most recent
  // holder of THAT segment before the range. A season's rows
  // never move the normal cycle, and the normal rows never move
  // a season's (Issue #215, 論点4).
  const anchorOf = (inSegment: (date: string) => boolean): string | null =>
    [...earlier]
      .filter((a) => a.personId !== null && inSegment(a.date))
      .sort((a, b) => a.date.localeCompare(b.date) || slotRank(a.slot) - slotRank(b.slot))
      .at(-1)?.personId ?? null;
  const segments: Record<string, SegmentedRotationSegment> = {
    normal: {
      memberIds: rule?.personIds ?? [],
      startIndex: nextRotationIndex(
        rule?.personIds ?? [],
        anchorOf((date) => !periodForDate(periodsLike, date)),
      ),
      ...(rule?.changeWeekdays ? { changeWeekdays: rule.changeWeekdays as Weekday[] } : {}),
    },
  };
  for (const period of definition.periods) {
    segments[period.id] = {
      memberIds: period.personIds,
      startIndex: nextRotationIndex(
        period.personIds,
        anchorOf((date) => periodForDate(periodsLike, date)?.id === period.id),
      ),
    };
  }
  const planned = planSegmentedRotation(segments, cells);

  const existingRows = await getAssignments(db, schoolId, {
    from: firstUnitDate,
    to: range.to,
    dutyDefinitionId: definition.id,
  });
  const existingByCell = new Map(existingRows.map((r) => [`${r.date}|${r.slot}`, r]));
  return planned.map((cell) => {
    const existing = existingByCell.get(`${cell.date}|${cell.slot}`) ?? null;
    if (!existing) return { ...cell, action: "create" as const, existing };
    if (existing.origin === "auto" && existing.personId !== cell.personId) {
      return { ...cell, action: "replace" as const, existing };
    }
    return { ...cell, action: "keep" as const, existing };
  });
}

/** Whether the definition is in force on a date outside its
 *  periods — the applicable period's own answer. */
function dutyCellsApplies(
  definition: DutyDefinitionWithRule,
  date: string,
  facts: DutyDayFacts,
): boolean {
  return dutyAppliesOn(
    {
      applicablePeriod: definition.applicablePeriod as DutyApplicablePeriod,
      startsOn: definition.applicableStartsOn,
      endsOn: definition.applicableEndsOn,
    },
    date,
    facts,
  );
}

export interface ApplyRotationResult {
  created: number;
  updated: number;
  /**
   * Cells left untouched: manual / swap rows, rows already right,
   * and "replace" cells whose row stopped being automatic after
   * the plan was made (a manual set landed in between).
   */
  skipped: number;
  assignments: DutyAssignmentRow[];
}

/**
 * Writes a plan (see buildRotationPlan) inside the caller's
 * transaction. Only "create" and "replace" cells are written; a
 * manual or swap row is never overwritten (DESIGN schedule 4.7).
 */
/** The transaction handle of this store's Db. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function writeRotationPlan(
  tx: Tx,
  schoolId: string,
  definitionId: string,
  plan: readonly RotationPlanCell[],
  actor: string,
): Promise<ApplyRotationResult> {
  {
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const assignments: DutyAssignmentRow[] = [];
    for (const cell of plan) {
      if (cell.action === "keep") {
        skipped += 1;
        if (cell.existing) assignments.push(cell.existing);
        continue;
      }
      if (cell.action === "create") {
        // The plan was computed outside this transaction: a row
        // may have landed on the cell in between (two panels
        // opened at once both rebuild, PR #219 review). The
        // insert steps aside on the cell's unique constraint —
        // if it writes nothing, the cell is counted as skipped
        // and the standing row is left exactly as it is, as the
        // update below already does.
        const rows = await tx
          .insert(dutyAssignments)
          .values({
            schoolId,
            id: randomUUID(),
            dutyDefinitionId: definitionId,
            date: cell.date,
            slot: cell.slot,
            personId: cell.personId,
            targetId: null,
            note: null,
            origin: "auto",
            isManualOverride: false,
            createdBy: actor,
            updatedBy: actor,
          })
          .onConflictDoNothing({
            target: [
              dutyAssignments.schoolId,
              dutyAssignments.dutyDefinitionId,
              dutyAssignments.date,
              dutyAssignments.slot,
            ],
          })
          .returning();
        if (rows.length === 0) {
          skipped += 1;
          continue;
        }
        created += 1;
        assignments.push(rows[0] as DutyAssignmentRow);
        continue;
      }
      // The plan was computed outside this transaction: a manual
      // set may have landed on the cell in between. The update
      // only reaches rows that are still automatic — if it
      // matches nothing, the cell is counted as skipped and the
      // manual row is left exactly as it is.
      const rows = await tx
        .update(dutyAssignments)
        .set({ personId: cell.personId, updatedBy: actor, updatedAt: new Date() })
        .where(
          and(
            eq(dutyAssignments.schoolId, schoolId),
            eq(dutyAssignments.dutyDefinitionId, definitionId),
            eq(dutyAssignments.date, cell.date),
            eq(dutyAssignments.slot, cell.slot),
            eq(dutyAssignments.origin, "auto"),
          ),
        )
        .returning();
      if (rows.length === 0) {
        skipped += 1;
        continue;
      }
      updated += 1;
      assignments.push(rows[0] as DutyAssignmentRow);
    }
    return { created, updated, skipped, assignments };
  }
}

/**
 * Writes a plan (see buildRotationPlan) in one transaction. Only
 * "create" and "replace" cells are written; a manual or swap row
 * is never overwritten (DESIGN schedule 4.7).
 */
export async function applyRotationPlan(
  db: Db,
  schoolId: string,
  definitionId: string,
  plan: readonly RotationPlanCell[],
  actor: string,
): Promise<ApplyRotationResult> {
  return db.transaction(async (tx) => writeRotationPlan(tx, schoolId, definitionId, plan, actor));
}

export interface RebuildDutyResult {
  created: number;
  updated: number;
  /** Automatic rows deleted because their day is no longer a
   *  duty day (Issue #215, 論点2). */
  removed: number;
  skipped: number;
}

/**
 * Re-lays one definition's automatic assignments from `from` to
 * its last standing assignment (Issue #215, 論点2・論点6): the
 * plan is recomputed over that range with the calendar as it
 * now stands, automatic rows the plan no longer produces are
 * deleted, and the rest is written by the usual plan rules —
 * manual and swap rows are kept exactly as they are, and their
 * days still consume their turn of the cycle (論点3). Rows
 * before `from` are never read for writing and never touched.
 * Nothing is created beyond the last standing assignment: days
 * nobody has generated yet stay ungenerated.
 */
export async function rebuildDutyAssignments(
  db: Db,
  schoolId: string,
  definition: DutyDefinitionWithRule,
  factsOf: (date: string) => DutyDayFacts,
  from: string,
  actor: string,
): Promise<RebuildDutyResult> {
  const standing = await getAssignments(db, schoolId, {
    from,
    to: "9999-12-31",
    dutyDefinitionId: definition.id,
  });
  const lastDate = standing.at(-1)?.date;
  const firstDate = standing.at(0)?.date;
  if (!lastDate || !firstDate) return { created: 0, updated: 0, removed: 0, skipped: 0 };
  // The re-lay covers the span the assignments already stand
  // on — its first standing day to its last. Days before the
  // first standing row were never generated, so there is
  // nothing to re-lay there (the rebuild follows a generation,
  // it does not start one).
  const plan = await buildRotationPlan(db, schoolId, {
    definition,
    range: { from: firstDate, to: lastDate },
    slots: [],
    factsOf,
  });
  const plannedCells = new Set(plan.map((c) => `${c.date}|${c.slot}`));
  const stale = standing.filter(
    (row) => row.origin === "auto" && !plannedCells.has(`${row.date}|${row.slot}`),
  );
  return db.transaction(async (tx) => {
    let removed = 0;
    if (stale.length > 0) {
      const deleted = await tx
        .delete(dutyAssignments)
        .where(
          and(
            eq(dutyAssignments.schoolId, schoolId),
            eq(dutyAssignments.dutyDefinitionId, definition.id),
            eq(dutyAssignments.origin, "auto"),
            inArray(
              dutyAssignments.id,
              stale.map((row) => row.id),
            ),
          ),
        )
        .returning();
      removed = deleted.length;
    }
    const applied = await writeRotationPlan(tx, schoolId, definition.id, plan, actor);
    return {
      created: applied.created,
      updated: applied.updated,
      removed,
      skipped: applied.skipped,
    };
  });
}
