import { sql } from "drizzle-orm";
import type { Db } from "./client.js";

/**
 * The oldest school year this product holds a dated record
 * in, for the year list's lower end (Issue #252 論点3: from
 * the oldest school year with records). The records counted
 * are this database's own dated rows — the daily values, the
 * duty assignments, the per-day entry orders, the month
 * notes and the publications. The platform's events and
 * absences live in the platform's database, which this
 * product does not measure; a school whose oldest records
 * are events alone reads as starting from the years above.
 * Null when the school has no dated record at all, in which
 * case the year list stands on the current year alone.
 */
export async function getFirstSchoolYear(db: Db, schoolId: string): Promise<number | null> {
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
  const earliest = (rows as unknown as { earliest: string | null }[])[0]?.earliest ?? null;
  if (!earliest) return null;
  const year = Number(earliest.slice(0, 4));
  const month = Number(earliest.slice(5, 7));
  // The school year begins in April (Issue #252 論点3: the
  // April-start reckoning stays; school_years is not read).
  return month >= 4 ? year : year - 1;
}
