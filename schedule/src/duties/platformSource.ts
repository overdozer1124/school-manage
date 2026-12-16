import type {
  AbsenceKind,
  CalendarTime,
  Certainty,
  DayType,
  DutyTermRange,
  LeaveSlot,
} from "@school-manage/calendar-types";
import type { PlatformApiClient } from "../platformClient.js";

/**
 * What the duty logic needs from the platform (Issue #30): the
 * school's staff roster, its recorded calendar days, and its terms.
 * Issue #31 adds the school's staff absences, which duty-conflict
 * derivation reads (DESIGN-INTEGRATION 2.3).
 * Duty definitions say "long vacation only" or "in term" without
 * naming dates — the platform calendar decides what that means
 * (DESIGN schedule 4.7: 「長期休業の判定には共通基盤の学期と日の種別
 * を使う」), and the rotation roster names the platform's staff
 * masters (DESIGN-INTEGRATION 2.4), whose ids this database cannot
 * check on its own.
 *
 * The shape is an interface so tests inject a fake, the same
 * treatment as the platform client's fetch (platformClient.ts) and
 * the auth layer's fetch (auth.ts). The HTTP implementation below
 * reads through the platform API client with the caller's cookie
 * forwarded, so the platform performs its own permission checks,
 * exactly as DESIGN-INTEGRATION 10 (implementation 1) prescribes.
 * Wiring the cookie from the (not yet built) HTTP layer into the
 * action factories is that layer's work; until then the duty
 * actions run with whatever source the composition root hands them,
 * and refuse the operations that need one when there is none.
 */
export interface DutyStaffEntry {
  id: string;
  active: boolean;
}

export interface DutyCalendarDay {
  date: string;
  dayType: DayType;
  /** The day pattern in force that day, when the record names
   *  one (Issue #202: the span a leave_slots absence's added
   *  hours widen over is read from it). */
  dayScheduleId: string | null;
}

/** One day pattern, as the leave-slots expansion reads it: its
 *  periods' clock times, from which the day's span comes. */
export interface DutyDayPattern {
  id: string;
  periods: { period: number; startsAt: string; endsAt: string }[];
}

/**
 * One staff absence, as duty-conflict derivation reads it (Issue
 * #31, DESIGN-INTEGRATION 2.3): who is away, in which kind, how
 * certain, and over which dates / part of day. The absence's texts
 * and subdivision are not part of this shape — derivation never
 * needs them, and a leave's texts stay behind the platform's
 * privacy rules.
 */
export interface DutyAbsenceEntry {
  id: string;
  staffId: string;
  kind: AbsenceKind;
  certainty: Certainty;
  fromDate: string;
  toDate: string;
  time: CalendarTime;
}

export interface DutyPlatformSource {
  /** The school's staff master, in the platform's display order. */
  listStaff(schoolId: string): Promise<readonly DutyStaffEntry[]>;
  /** The days the school has recorded in the range (Issue #23's
   *  convention: unrecorded dates do not appear and are derived). */
  listCalendarDays(
    schoolId: string,
    range: { from: string; to: string },
  ): Promise<readonly DutyCalendarDay[]>;
  /** The school's terms, across its school years. */
  listTerms(schoolId: string): Promise<readonly DutyTermRange[]>;
  /** The school's holiday list over the range (Issue #215):
   *  the dates the table screen reads as closed days when no
   *  day record names them, which the duty side now reads the
   *  same way. Only the dates travel here — the duty logic
   *  needs no names or kinds. */
  listHolidays(
    schoolId: string,
    range: { from: string; to: string },
  ): Promise<readonly { date: string }[]>;
  /** The school's staff absences overlapping the range, tentative
   *  ones included (DESIGN-AUTH-TENANCY 4.6: conflict detection
   *  counts them, and says they are tentative). */
  listAbsences(
    schoolId: string,
    range: { from: string; to: string },
  ): Promise<readonly DutyAbsenceEntry[]>;
  /** The school's day patterns (Issue #202: the leave-slots
   *  expansion reads a day's span from its pattern). */
  listDayPatterns(schoolId: string): Promise<readonly DutyDayPattern[]>;
  /** The school's leave slots (Issue #202), retired ones
   *  included: an absence written before a slot was retired
   *  still derives its conflicts from the slot's times. */
  listLeaveSlots(schoolId: string): Promise<readonly LeaveSlot[]>;
}

interface StaffListBody {
  items?: { id?: unknown; active?: unknown }[];
}

interface DayListBody {
  items?: { date?: unknown; dayType?: unknown; dayScheduleId?: unknown }[];
}

interface HolidayListBody {
  items?: { date?: unknown }[];
}

interface DayPatternListBody {
  items?: {
    id?: unknown;
    periods?: { period?: unknown; startsAt?: unknown; endsAt?: unknown }[];
  }[];
}

interface LeaveSlotListBody {
  items?: Record<string, unknown>[];
}

interface AbsenceListBody {
  items?: {
    id?: unknown;
    staffId?: unknown;
    kind?: unknown;
    certainty?: unknown;
    fromDate?: unknown;
    toDate?: unknown;
    time?: unknown;
  }[];
}

const ABSENCE_KINDS: readonly string[] = ["business_trip", "training", "leave", "other"];

/** A CalendarTime as JSON, checked only as far as derivation
 *  relies on: an object naming one of the known kinds (the
 *  leave_slots shape of Issue #202 included, its slotIds an
 *  array). The platform validates the value when the absence is
 *  written; a malformed one here is dropped rather than guessed
 *  at. */
function asCalendarTime(value: unknown): CalendarTime | null {
  if (typeof value !== "object" || value === null) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (
    kind !== "all_day" &&
    kind !== "half_day" &&
    kind !== "clock" &&
    kind !== "periods" &&
    kind !== "leave_slots"
  ) {
    return null;
  }
  if (kind === "leave_slots" && !Array.isArray((value as { slotIds?: unknown }).slotIds)) {
    return null;
  }
  return value as CalendarTime;
}

function itemsOf<T>(body: unknown): T[] {
  const items = (body as { items?: unknown })?.items;
  return Array.isArray(items) ? (items as T[]) : [];
}

/**
 * The platform-API implementation of DutyPlatformSource. The
 * platform's masters and calendar APIs answer for the session's
 * school (a body or query naming another school is refused there),
 * so schoolId is a consistency check on the answers, not a
 * parameter of the requests.
 */
export function createHttpDutyPlatformSource(
  client: PlatformApiClient,
  cookie: string,
): DutyPlatformSource {
  async function getItems<T>(path: string): Promise<T[]> {
    const { status, body } = await client.getJson(path, cookie);
    if (status !== 200) {
      throw new Error(`platform request failed: ${path} -> ${status}`);
    }
    return itemsOf<T>(body);
  }
  return {
    async listStaff() {
      const items = await getItems<NonNullable<StaffListBody["items"]>[number]>(
        "/platform/api/v1/masters/staff",
      );
      return items
        .filter((i) => typeof i.id === "string")
        .map((i) => ({ id: i.id as string, active: i.active !== false }));
    },
    async listCalendarDays(_schoolId, range) {
      const items = await getItems<NonNullable<DayListBody["items"]>[number]>(
        `/platform/api/v1/calendar/days?from=${range.from}&to=${range.to}`,
      );
      return items
        .filter((i) => typeof i.date === "string" && typeof i.dayType === "string")
        .map((i) => ({
          date: i.date as string,
          dayType: i.dayType as DayType,
          dayScheduleId: typeof i.dayScheduleId === "string" ? i.dayScheduleId : null,
        }));
    },
    async listHolidays(_schoolId, range) {
      const items = await getItems<NonNullable<HolidayListBody["items"]>[number]>(
        `/platform/api/v1/calendar/holidays?from=${range.from}&to=${range.to}`,
      );
      return items
        .filter((i) => typeof i.date === "string")
        .map((i) => ({ date: i.date as string }));
    },
    async listDayPatterns() {
      const items = await getItems<NonNullable<DayPatternListBody["items"]>[number]>(
        "/platform/api/v1/masters/day-patterns",
      );
      const patterns: DutyDayPattern[] = [];
      for (const item of items) {
        if (typeof item.id !== "string" || !Array.isArray(item.periods)) continue;
        const periods: DutyDayPattern["periods"] = [];
        for (const p of item.periods) {
          if (
            typeof p?.period === "number" &&
            typeof p.startsAt === "string" &&
            typeof p.endsAt === "string"
          ) {
            periods.push({ period: p.period, startsAt: p.startsAt, endsAt: p.endsAt });
          }
        }
        patterns.push({ id: item.id, periods });
      }
      return patterns;
    },
    async listLeaveSlots() {
      const items = await getItems<NonNullable<LeaveSlotListBody["items"]>[number]>(
        "/platform/api/v1/masters/leave-slots",
      );
      const slots: LeaveSlot[] = [];
      for (const item of items) {
        if (
          typeof item["id"] === "string" &&
          typeof item["startsAt"] === "string" &&
          typeof item["endsAt"] === "string" &&
          Array.isArray(item["dayTypes"]) &&
          Array.isArray(item["subdivisionKeys"])
        ) {
          slots.push(item as unknown as LeaveSlot);
        }
      }
      return slots;
    },
    async listAbsences(_schoolId, range) {
      const items = await getItems<NonNullable<AbsenceListBody["items"]>[number]>(
        `/platform/api/v1/calendar/absences?from=${range.from}&to=${range.to}`,
      );
      const entries: DutyAbsenceEntry[] = [];
      for (const item of items) {
        const time = asCalendarTime(item.time);
        if (
          typeof item.id !== "string" ||
          typeof item.staffId !== "string" ||
          typeof item.kind !== "string" ||
          !ABSENCE_KINDS.includes(item.kind) ||
          (item.certainty !== "tentative" && item.certainty !== "confirmed") ||
          typeof item.fromDate !== "string" ||
          typeof item.toDate !== "string" ||
          time === null
        ) {
          continue;
        }
        entries.push({
          id: item.id,
          staffId: item.staffId,
          kind: item.kind as AbsenceKind,
          certainty: item.certainty,
          fromDate: item.fromDate,
          toDate: item.toDate,
          time,
        });
      }
      return entries;
    },
    async listTerms() {
      // The platform stores terms (its school-year masters) but
      // exposes no terms endpoint yet, so there is nothing honest
      // to read here: fail loudly rather than inventing ranges.
      // Term-scoped duties work as soon as the platform adds the
      // endpoint; until then their preview/apply is refused with
      // this message (all_year, custom_range and
      // long_vacation_only duties never call this).
      throw new Error("the platform has no terms endpoint yet");
    },
  };
}
