import type { SchoolType } from "./school.js";
import type { Audience } from "./audience.js";
import type { PeriodScope, ViewLayout } from "./view.js";

/**
 * The standard configuration's views (Issue #159; the contents are
 * Issue #157's 範囲 2 table). The definition lives here — not in
 * the schedule server — because both the server (which inserts the
 * views for a school that has none) and the schedule screens'
 * development adapter (which shows the same views as its fixture)
 * build from it, and the two must never drift apart.
 *
 * A column names its item by the item's KEY: the server resolves
 * the key to the school's own item definition (a school may hold
 * the preset's item under its own id), and the development
 * adapter resolves it to its fixture item of the same key.
 */

export type StandardViewColumnSourceKind = "daily_item" | "duty" | "event_category";

export interface StandardViewColumnDef {
  sourceKind: StandardViewColumnSourceKind;
  /** The item definition's key (daily_item columns only). */
  itemKey?: string;
  /** True for the duty column: it names STANDARD_DUTY_ID. */
  duty?: boolean;
  /** The target group's key a column expands over, when it does. */
  targetGroupKey?: string;
  sort: number;
}

export interface StandardViewDef {
  id: string;
  name: string;
  layout: ViewLayout;
  audience: Audience;
  periodScope: PeriodScope;
  layoutParams?: Record<string, unknown>;
  columns: StandardViewColumnDef[];
}

/** The one duty definition every school type starts with. */
export const STANDARD_DUTY_ID = "duty-day";
export const STANDARD_DUTY_NAME = "日番";

/** The view a school opens first once the standard setup lands. */
export const STANDARD_OPENING_VIEW_NAME = "職員用月表";

const events = (sort: number): StandardViewColumnDef => ({ sourceKind: "event_category", sort });
const item = (itemKey: string, sort: number): StandardViewColumnDef => ({
  sourceKind: "daily_item",
  itemKey,
  sort,
});
const duty = (sort: number): StandardViewColumnDef => ({ sourceKind: "duty", duty: true, sort });

/** The staff month/week columns of each type, in the table's
 *  order. The leave column stands right of 職員動静 (Issue #217). */
function staffColumns(schoolType: SchoolType): StandardViewColumnDef[] {
  switch (schoolType) {
    case "elementary":
      return [
        events(1),
        item("lunch", 2),
        item("dismissal", 3),
        item("bus", 4),
        item("cleaning", 5),
        duty(6),
        item("deadline", 7),
        item("staff_movement", 8),
        item("leave", 9),
      ];
    case "junior_high":
      return [
        events(1),
        item("lunch", 2),
        item("club_day", 3),
        item("final_dismissal", 4),
        duty(5),
        item("deadline", 6),
        item("staff_movement", 7),
        item("leave", 8),
      ];
    case "compulsory":
      return [
        events(1),
        item("lunch", 2),
        item("dismissal", 3),
        item("bus", 4),
        item("cleaning", 5),
        item("club_day", 6),
        duty(7),
        item("deadline", 8),
        item("staff_movement", 9),
        item("leave", 10),
      ];
  }
}

/**
 * The columns of the two family month tables (Issue #163, 判断2):
 * the guardian and student tables carry the SAME columns — bus
 * times included, which students need for riding and guardians
 * for pickup — and differ only in layout.
 */
function familyColumns(schoolType: SchoolType): StandardViewColumnDef[] {
  switch (schoolType) {
    case "elementary":
    case "compulsory":
      return [events(1), item("lunch", 2), item("dismissal", 3), item("bus", 4)];
    case "junior_high":
      return [events(1), item("lunch", 2), item("club_day", 3), item("final_dismissal", 4)];
  }
}

/**
 * The standard views of one school type, in opening order:
 * 職員用月表 first (the view a school opens on), then the staff
 * week table, calendar and year table, the two family month
 * tables （保護者用月表 and 生徒用月表 — same audience and columns
 * since Issue #163, different layouts), and — junior high only —
 * the club table.
 */
export function standardViewsFor(schoolType: SchoolType): StandardViewDef[] {
  const staff = staffColumns(schoolType);
  const views: StandardViewDef[] = [
    {
      id: "view-month-staff",
      name: STANDARD_OPENING_VIEW_NAME,
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
      columns: staff,
    },
    {
      id: "view-week-staff",
      name: "職員用週表（2週間）",
      layout: "week_rows",
      audience: "staff",
      periodScope: "two_weeks",
      layoutParams: { days: 14 },
      columns: staff,
    },
    {
      id: "view-calendar-staff",
      name: "職員用カレンダー",
      layout: "calendar_grid",
      audience: "staff",
      periodScope: "month",
      columns: [events(1), item("lunch", 2)],
    },
    {
      id: "view-year-staff",
      name: "職員用年間表",
      layout: "year_columns",
      audience: "staff",
      periodScope: "year",
      columns: [events(1), item("lunch", 2)],
    },
    {
      id: "view-month-guardian",
      name: "保護者用月表",
      layout: "month_rows",
      audience: "family",
      periodScope: "month",
      columns: familyColumns(schoolType),
    },
    {
      id: "view-month-student",
      name: "生徒用月表",
      layout: "two_column",
      audience: "family",
      periodScope: "month",
      columns: familyColumns(schoolType),
    },
  ];
  if (schoolType === "junior_high") {
    views.push({
      id: "view-club-staff",
      name: "部活動表",
      layout: "transposed",
      audience: "staff",
      periodScope: "month",
      columns: [
        { sourceKind: "daily_item", itemKey: "club_activity", targetGroupKey: "club", sort: 1 },
      ],
    });
  }
  return views;
}
