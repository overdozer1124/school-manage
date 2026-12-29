import { timeToMinutes, type CalendarTime, type PeriodTime } from "./time.js";

/**
 * The shared rules of the leave slots （区分， Issue #202): the
 * platform master a school keeps for the divisions of its leave
 * (年休① 8:10〜12:55 on class days, and its kin), and the
 * CalendarTime kind that names them (leave_slots, in time.ts).
 *
 * The slot master itself is leaveSlotSchema (masters.ts). What
 * lives here is everything the master and the time value meet
 * over, so the platform's write validation, the schedule
 * screens' choice filtering and the duty-conflict derivation
 * cannot drift apart:
 *
 * - which slots a day and a classification offer
 *   (leaveSlotOptions),
 * - whether a chosen set of slots is a legal combination
 *   (validateLeaveSlotsTime),
 * - the clock ranges a leave_slots time occupies on a day, for
 *   conflict derivation (leaveSlotsClockRanges),
 * - the text a table line shows for it (leaveSlotsDisplayText).
 */

export type LeaveSlotsTime = Extract<CalendarTime, { kind: "leave_slots" }>;

/** The fields of one leave slot the shared rules read. The
 *  platform record (LeaveSlot) carries exactly these plus its
 *  name and meta; a reader holding only the display fields can
 *  still apply the rules. */
export interface LeaveSlotLike {
  id: string;
  /** The short mark the table display appends to the
   *  classification's name （「①」 in 「年休②③」). */
  mark: string;
  startsAt: string;
  endsAt: string;
  /** The day types the slot may be taken on (DayType codes). */
  dayTypes: readonly string[];
  /** The keys of the subdivisions the slot may be taken under
   *  (under "leave": "annual" and its kin). */
  subdivisionKeys: readonly string[];
  sortOrder: number;
  active: boolean;
}

/** The slots in their display order: sortOrder, then id, so two
 *  slots sharing an order still stand in one stable sequence. */
export function sortLeaveSlots<T extends LeaveSlotLike>(slots: readonly T[]): T[] {
  return [...slots].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/** The stored order of a leave_slots time's slot ids: the
 *  slots' display order (Issue #202: 区分の並び順で並べて保存
 *  する). Ids the master does not know keep their given order,
 *  after the known ones. */
export function sortedLeaveSlotIds(
  slotIds: readonly string[],
  slots: readonly LeaveSlotLike[],
): string[] {
  const order = new Map(sortLeaveSlots(slots).map((slot, i) => [slot.id, i] as const));
  return [...slotIds].sort(
    (a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * The slots one leave entry may choose from: in force (active),
 * usable under the absence's subdivision, and — when the day's
 * type is known — usable on that type of day. A day whose type
 * is not decided yet offers every slot of the subdivision
 * (Araki's decision, Issue #202 論点3); a leave with no
 * subdivision chosen yet offers none, because a slot's usability
 * is judged against a classification. In display order.
 */
export function leaveSlotOptions<T extends LeaveSlotLike>(
  slots: readonly T[],
  opts: { dayType: string | null; subdivisionKey: string | null },
): T[] {
  if (opts.subdivisionKey === null) return [];
  return sortLeaveSlots(
    slots.filter(
      (slot) =>
        slot.active &&
        slot.subdivisionKeys.includes(opts.subdivisionKey as string) &&
        (opts.dayType === null || slot.dayTypes.includes(opts.dayType)),
    ),
  );
}

/** One problem with a leave_slots time, named by code so each
 *  caller words it in its own language: the platform answers a
 *  write refusal, the screens a notice beside the input. */
export interface LeaveSlotsProblem {
  code:
    | "before_day_start"
    | "after_day_end"
    | "no_subdivision"
    | "unknown_slot"
    | "inactive_slot"
    | "subdivision_mismatch"
    | "day_type_mismatch"
    | "overlap"
    | "before_not_before_slots"
    | "after_not_after_slots";
  slotId?: string;
  otherSlotId?: string;
}

/**
 * Whether a leave_slots time is a legal combination for one day
 * (Issue #202 直す内容2): the subdivision is chosen, every slot
 * exists in the school's master, is in force, is usable under
 * the subdivision and — when the day's type is given — on that
 * type of day, and no two chosen slots overlap in time (the
 * break between two slots is not an overlap: ② ends 16:00 and
 * ③ starts 16:15, and the pair is the everyday combination).
 * The added hours must stand on their own side of the slots:
 * hours before, when their start is recorded, must end by the
 * first slot's start — an hour recorded from 17:00 stands
 * after ② (13:25–16:00) altogether, and one from 13:00 stands
 * between ① and ③, and neither is hours before the slots,
 * however the table's 「1h＋年休②」 would read — and hours
 * after must begin at the last slot's end. A span on the
 * wrong side can stand clear of every slot, so this is a
 * position check, not an overlap check; it covers overlap on
 * the span's own side too, since a span ending past the
 * first slot's start runs into that slot or beyond it.
 * Hours with no recorded start stand by the wider fallback
 * reading (leaveSlotsClockRanges), which by construction
 * ends at the first slot's start and begins at the last
 * slot's end, so they are not judged here. Touching the
 * boundary — ending exactly at the first slot's start,
 * beginning exactly at the last slot's end — stands.
 * Repetition of one slot is the schema's own rule (time.ts) and
 * is not repeated here. An empty problem list means the time
 * stands; the caller judges one absence over several dates by
 * running this once per date (or per distinct day type).
 */
export function validateLeaveSlotsTime(
  time: LeaveSlotsTime,
  slots: readonly LeaveSlotLike[],
  opts: { dayType: string | null; subdivisionKey: string | null },
): LeaveSlotsProblem[] {
  const problems: LeaveSlotsProblem[] = [];
  if (opts.subdivisionKey === null) {
    problems.push({ code: "no_subdivision" });
    return problems;
  }
  const byId = new Map(slots.map((slot) => [slot.id, slot] as const));
  const chosen: LeaveSlotLike[] = [];
  for (const slotId of time.slotIds) {
    const slot = byId.get(slotId);
    if (!slot) {
      problems.push({ code: "unknown_slot", slotId });
      continue;
    }
    if (!slot.active) problems.push({ code: "inactive_slot", slotId });
    if (!slot.subdivisionKeys.includes(opts.subdivisionKey)) {
      problems.push({ code: "subdivision_mismatch", slotId });
    }
    if (opts.dayType !== null && !slot.dayTypes.includes(opts.dayType)) {
      problems.push({ code: "day_type_mismatch", slotId });
    }
    chosen.push(slot);
  }
  const ordered = [...chosen].sort(
    (a, b) => timeToMinutes(a.startsAt) - timeToMinutes(b.startsAt) || a.id.localeCompare(b.id),
  );
  for (let i = 0; i + 1 < ordered.length; i += 1) {
    const a = ordered[i] as LeaveSlotLike;
    const b = ordered[i + 1] as LeaveSlotLike;
    if (timeToMinutes(b.startsAt) < timeToMinutes(a.endsAt)) {
      problems.push({ code: "overlap", slotId: a.id, otherSlotId: b.id });
    }
  }
  // The added hours with a recorded start must stand on
  // their own side of the chosen slots, read in clock order:
  // the hours before end by the first slot's start, the hours
  // after begin at the last slot's end.
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (first && last) {
    if (time.hoursBefore !== null && time.startsBefore !== null) {
      const endsAt = timeToMinutes(time.startsBefore) + time.hoursBefore * 60;
      if (endsAt > timeToMinutes(first.startsAt)) {
        problems.push({ code: "before_not_before_slots", slotId: first.id });
      }
    }
    if (time.hoursAfter !== null && time.startsAfter !== null) {
      if (timeToMinutes(time.startsAfter) < timeToMinutes(last.endsAt)) {
        problems.push({ code: "after_not_after_slots", slotId: last.id });
      }
    }
  }
  return problems;
}

/** The span of one day, for the hours a leave adds before its
 *  first slot and after its last: the earliest period start and
 *  the latest period end of the day's pattern (Issue #202 論点
 *  の残り2: the day's 始業 and 終業 are its pattern's first
 *  period's start and last period's end — read by clock time,
 *  so the morning and after-school bands count like any other
 *  period). Null when the pattern has no periods. */
export function leaveSlotsDaySpan(
  dayPeriods: readonly PeriodTime[],
): { startsAt: string; endsAt: string } | null {
  if (dayPeriods.length === 0) return null;
  let startsAt = dayPeriods[0]?.startsAt as string;
  let endsAt = dayPeriods[0]?.endsAt as string;
  for (const period of dayPeriods) {
    if (timeToMinutes(period.startsAt) < timeToMinutes(startsAt)) startsAt = period.startsAt;
    if (timeToMinutes(period.endsAt) > timeToMinutes(endsAt)) endsAt = period.endsAt;
  }
  return { startsAt, endsAt };
}

/** Issue #290: the outer limits of a leave taken by slots — the
 * earliest chosen slot's start less the hours added before, the
 * latest slot's end plus the hours added after, one band across
 * any break between the slots. Keep the outer limits in minutes until after validation:
 * clamping at midnight would hide an overrun. Duty conflicts still use
 * leaveSlotsClockRanges, where gaps and explicit starts matter. */
export function leaveSlotLimits(
  time: LeaveSlotsTime,
  slots: readonly LeaveSlotLike[],
): { start: number; end: number } | null {
  const chosen = slots.filter((slot) => time.slotIds.includes(slot.id));
  if (!chosen.length || chosen.length !== time.slotIds.length) return null;
  const first = Math.min(...chosen.map((slot) => timeToMinutes(slot.startsAt)));
  const last = Math.max(...chosen.map((slot) => timeToMinutes(slot.endsAt)));
  // Hours given an explicit start (a gap before or after the
  // slots) begin there; otherwise they touch the slots.
  const before = time.hoursBefore ?? 0;
  const after = time.hoursAfter ?? 0;
  return {
    start:
      time.hoursBefore !== null && time.startsBefore
        ? Math.min(timeToMinutes(time.startsBefore), first - before * 60)
        : first - before * 60,
    end:
      time.hoursAfter !== null && time.startsAfter
        ? Math.max(timeToMinutes(time.startsAfter) + after * 60, last + after * 60)
        : last + after * 60,
  };
}

/** The line's leading band (Issue #290), 「8:10〜13:55 」; empty
 *  when a slot is missing from the master. */
export function leaveSlotsTimePrefix(
  time: LeaveSlotsTime,
  slots: readonly LeaveSlotLike[],
): string {
  const limits = leaveSlotLimits(time, slots);
  if (!limits) return "";
  const clock = (minutes: number) => minutesToTimeString(minutes).replace(/^0/, "");
  return `${clock(limits.start)}〜${clock(limits.end)} `;
}

/** Whether the added hours run past the day's 始業 or 終業
 *  (Issue #290). Boundaries are allowed; a day without periods
 *  is not checked. */
export function leaveSlotsHoursProblem(
  time: LeaveSlotsTime,
  slots: readonly LeaveSlotLike[],
  span: ReturnType<typeof leaveSlotsDaySpan>,
): LeaveSlotsProblem | null {
  if (!span || (time.hoursBefore === null && time.hoursAfter === null)) return null;
  const limits = leaveSlotLimits(time, slots);
  if (!limits) return null;
  const start = timeToMinutes(span.startsAt);
  const end = timeToMinutes(span.endsAt);
  if (limits.start < start) return { code: "before_day_start" };
  if (limits.end > end) return { code: "after_day_end" };
  return null;
}

function minutesToTimeString(minutes: number): string {
  const clamped = Math.max(0, Math.min(minutes, 23 * 60 + 59));
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * The clock ranges a leave_slots time occupies on one day
 * (Issue #202 直す内容5, 論点の残り2): each chosen slot's own
 * range — the break between two slots belongs to neither — and
 * the added hours as one range each. An added block of hours
 * with a recorded start stands from that start for its hours;
 * without one, the hours before stand over the day's span from
 * its start to the first slot's start, and the hours after from
 * the last slot's end to the span's end — the wider reading, so
 * a conflict is surfaced rather than missed. A fallback range
 * that would be empty (the day's span starts at the first slot)
 * is left out. Slot ids the master does not know contribute no
 * range. Ranges come back in clock order.
 */
export function leaveSlotsClockRanges(
  time: LeaveSlotsTime,
  slots: readonly LeaveSlotLike[],
  daySpan: { startsAt: string; endsAt: string } | null,
): { startsAt: string; endsAt: string }[] {
  const byId = new Map(slots.map((slot) => [slot.id, slot] as const));
  const chosen = time.slotIds
    .map((id) => byId.get(id))
    .filter((slot): slot is LeaveSlotLike => slot !== undefined)
    .sort((a, b) => timeToMinutes(a.startsAt) - timeToMinutes(b.startsAt));
  const ranges: { startsAt: string; endsAt: string }[] = chosen.map((slot) => ({
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
  }));
  const first = chosen[0];
  const last = chosen[chosen.length - 1];
  if (time.hoursBefore !== null && first) {
    if (time.startsBefore !== null) {
      ranges.push({
        startsAt: time.startsBefore,
        endsAt: minutesToTimeString(timeToMinutes(time.startsBefore) + time.hoursBefore * 60),
      });
    } else if (daySpan && timeToMinutes(daySpan.startsAt) < timeToMinutes(first.startsAt)) {
      ranges.push({ startsAt: daySpan.startsAt, endsAt: first.startsAt });
    }
  }
  if (time.hoursAfter !== null && last) {
    if (time.startsAfter !== null) {
      ranges.push({
        startsAt: time.startsAfter,
        endsAt: minutesToTimeString(timeToMinutes(time.startsAfter) + time.hoursAfter * 60),
      });
    } else if (daySpan && timeToMinutes(last.endsAt) < timeToMinutes(daySpan.endsAt)) {
      ranges.push({ startsAt: last.endsAt, endsAt: daySpan.endsAt });
    }
  }
  return ranges.sort((a, b) => timeToMinutes(a.startsAt) - timeToMinutes(b.startsAt));
}

/** How an added block of hours is written: whole hours only
 *  (the one-hour step of Issue #202 論点の残り1), so "1h". */
export function formatLeaveHours(hours: number): string {
  return `${hours}h`;
}

/**
 * The text one leave_slots time contributes to a table line,
 * after the holder's name (Issue #202 直す内容4): the
 * classification's label with the chosen slots' marks appended
 * in the slots' display order, the added hours written with
 * the fullwidth plus on their own side of it — 「年休②③」,
 * 「1h＋年休②③」, 「年休②＋1h」, 「1h＋年休②＋1h」. The label
 * is the caller's to choose: the classification's own word for
 * a reader who may see it, 「休暇」 for one who may not (Issue
 * #203 論点6). A slot id the master no longer knows adds no
 * mark; the label still stands.
 */
export function leaveSlotsDisplayText(
  time: LeaveSlotsTime,
  slots: readonly LeaveSlotLike[],
  classificationLabel: string,
): string {
  const byId = new Map(slots.map((slot) => [slot.id, slot] as const));
  const marks = sortedLeaveSlotIds(time.slotIds, slots)
    .map((id) => byId.get(id)?.mark)
    .filter((mark): mark is string => typeof mark === "string")
    .join("");
  const core = `${classificationLabel}${marks}`;
  const before = time.hoursBefore !== null ? `${formatLeaveHours(time.hoursBefore)}＋` : "";
  const after = time.hoursAfter !== null ? `＋${formatLeaveHours(time.hoursAfter)}` : "";
  return `${before}${core}${after}`;
}
