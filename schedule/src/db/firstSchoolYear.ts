import { sql } from "drizzle-orm";
import type { Db } from "./client.js";

/**
 * The oldest school year with a dated record anywhere, for
 * the year list's lower end (Issue #252 論点3: from the
 * oldest school year with records). The records counted are
 * this database's own dated rows — the daily values, the
 * duty assignments, the per-day entry orders, the month
 * notes and the publications — and the platform's events
 * and absences, whose oldest date the platform answers
 * through /calendar/earliest: ODN's decision on the Issue
 * #252 review (2026-12-17, 「(a) 行事・不在も含めて最も
 * 古い年度から出す（決定どおりに直す）」) counts them too.
 * Null when the school has no dated record anywhere, in
 * which case the year list stands on the current year alone.
 */

/** This database's oldest dated record's date, or null. */
export async function getEarliestDate(db: Db, schoolId: string): Promise<string | null> {
  const rows = await db.execute(sql`
    select min(d) as earliest from (
      select min(date)::text as d from daily_values where school_id = ${schoolId}
      union all
      select min(date)::text as d from duty_assignments where school_id = ${schoolId}
      union all
      select min(date)::text as d from day_entry_orders where school_id = ${schoolId}
      union all
      select min(month) || '-01' as d from view_month_notes where school_id = ${schoolId}
      union all
      select min(target_month) || '-01' as d from publications where school_id = ${schoolId}
    ) as s`);
  return (rows as unknown as { earliest: string | null }[])[0]?.earliest ?? null;
}

/** A date's school year: the school year begins in April
 *  (Issue #252 論点3: the April-start reckoning stays;
 *  school_years is not read). */
export function schoolYearFromDate(date: string): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month >= 4 ? year : year - 1;
}

/** The earlier of two dates, either of which may be missing. */
export function earlierDate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a < b ? a : b;
}

/**
 * The oldest school year with a dated record: this database's
 * own oldest date and the platform's (its events' and
 * absences' oldest, or null when it has none) combine into
 * one, and the year is that date's school year.
 */
export async function getFirstSchoolYear(
  db: Db,
  schoolId: string,
  platformEarliest: string | null,
): Promise<number | null> {
  const earliest = earlierDate(await getEarliestDate(db, schoolId), platformEarliest);
  return earliest ? schoolYearFromDate(earliest) : null;
}
