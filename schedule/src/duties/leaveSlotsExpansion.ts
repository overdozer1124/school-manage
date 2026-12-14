import {
  datesInRange,
  leaveSlotsClockRanges,
  leaveSlotsDaySpan,
  type DutyAbsenceFact,
} from "@school-manage/calendar-types";
import type { DutyAbsenceEntry, DutyPlatformSource } from "./platformSource.js";

/**
 * Turns leave_slots absences into the clock-range facts duty
 * derivation already understands (Issue #202). A leave_slots
 * time names slots in the platform's master; the derivation in
 * calendar-types cannot read that master, so this layer — the
 * one that talks to the platform — expands each absence into
 * one clock fact per date per range: the slots' own ranges
 * (the breaks between them left out, as the slot judgment
 * prescribes) plus the added hours before and after, which
 * stand from their recorded start when one was recorded and
 * widen over the day's span otherwise (the day pattern in
 * force that date, the school's first pattern for a day that
 * names none — the reading the screens give a patternless day).
 *
 * Absences of every other time shape pass through untouched,
 * and the platform reads happen only when a leave_slots absence
 * is actually in the list, so ranges without one cost nothing.
 * The expanded facts keep the absence's id; deriveDutyConflicts
 * reports each absence at most once per assignment and date.
 */
export async function expandLeaveSlotsAbsences(
  platform: DutyPlatformSource,
  schoolId: string,
  absences: readonly DutyAbsenceEntry[],
  range: { from: string; to: string },
): Promise<DutyAbsenceFact[]> {
  if (!absences.some((a) => a.time.kind === "leave_slots")) {
    return absences.map((a) => ({ ...a }));
  }
  const [slots, days, patterns] = await Promise.all([
    platform.listLeaveSlots(schoolId),
    platform.listCalendarDays(schoolId, range),
    platform.listDayPatterns(schoolId),
  ]);
  const patternById = new Map(patterns.map((p) => [p.id, p]));
  const dayByDate = new Map(days.map((d) => [d.date, d]));
  const fallbackPattern = patterns[0];
  const facts: DutyAbsenceFact[] = [];
  for (const absence of absences) {
    if (absence.time.kind !== "leave_slots") {
      facts.push({ ...absence });
      continue;
    }
    for (const date of datesInRange(absence.fromDate, absence.toDate)) {
      if (date < range.from || date > range.to) continue;
      const recorded = dayByDate.get(date);
      const pattern =
        (recorded?.dayScheduleId ? patternById.get(recorded.dayScheduleId) : undefined) ??
        fallbackPattern;
      const span = pattern ? leaveSlotsDaySpan(pattern.periods) : null;
      for (const clockRange of leaveSlotsClockRanges(absence.time, slots, span)) {
        facts.push({
          ...absence,
          fromDate: date,
          toDate: date,
          time: { kind: "clock", startsAt: clockRange.startsAt, endsAt: clockRange.endsAt },
        });
      }
    }
  }
  return facts;
}
