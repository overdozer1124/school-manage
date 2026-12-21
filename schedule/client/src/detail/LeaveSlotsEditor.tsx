import {
  isValidTimeString,
  leaveSlotsDaySpan,
  leaveSlotsHoursProblem,
  leaveSlotOptions,
  leaveSlotsDisplayText,
  sortedLeaveSlotIds,
  validateLeaveSlotsTime,
  type LeaveSlotLike,
  type LeaveSlotsProblem,
  type LeaveSlotsTime,
} from "@school-manage/calendar-types";
import { dayPeriodBands } from "../lib";
import type { ScheduleApi } from "../api";
import type { BootstrapData } from "../types";

/**
 * The 区分 step of a leave entry (Issue #202), shared by the
 * quick-entry popover and the detail modal so the two inputs
 * cannot drift: the slots the day and the classification offer
 * as checkboxes (several may stand together — 年休②③), the
 * hours that may be added before and after them in whole hours,
 * and the optional start each added span stands from. The
 * combinations the basic rule refuses (a slot twice, two slots
 * whose times overlap, added hours whose recorded start runs
 * into a slot) are named under the choices, and the
 * callers refuse to save while a problem stands.
 *
 * The slot names are shown only to a reader who may see the
 * classification (canSeeNames): everyone else gets the marks
 * and the times, which the display itself also shows them
 * (Issue #203 論点6).
 */
export interface LeaveSlotsDraft {
  slotIds: string[];
  hoursBefore: number | null;
  hoursAfter: number | null;
  /** "HH:MM" or "" for no recorded start. */
  startsBefore: string;
  startsAfter: string;
}

export const emptyLeaveSlotsDraft = (): LeaveSlotsDraft => ({
  slotIds: [],
  hoursBefore: null,
  hoursAfter: null,
  startsBefore: "",
  startsAfter: "",
});

export function leaveSlotsDraftOf(time: LeaveSlotsTime): LeaveSlotsDraft {
  return {
    slotIds: [...time.slotIds],
    hoursBefore: time.hoursBefore,
    hoursAfter: time.hoursAfter,
    startsBefore: time.startsBefore ?? "",
    startsAfter: time.startsAfter ?? "",
  };
}

/** A record's leave_slots time, read defensively: the shape a
 *  slots draft starts from, or null when the record's time is
 *  another kind (or no shape the editor can stand behind). */
export function leaveSlotsTimeOfRecord(record: Record<string, unknown>): LeaveSlotsTime | null {
  const time = record["time"];
  if (typeof time !== "object" || time === null) return null;
  const t = time as Record<string, unknown>;
  if (t["kind"] !== "leave_slots" || !Array.isArray(t["slotIds"])) return null;
  const hours = (v: unknown): number | null =>
    typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
  const start = (v: unknown): string | null =>
    typeof v === "string" && isValidTimeString(v) ? v : null;
  return {
    kind: "leave_slots",
    slotIds: (t["slotIds"] as unknown[]).filter((id): id is string => typeof id === "string"),
    hoursBefore: hours(t["hoursBefore"]),
    hoursAfter: hours(t["hoursAfter"]),
    startsBefore: start(t["startsBefore"]),
    startsAfter: start(t["startsAfter"]),
  };
}

/** The stored time a draft names: the slot ids in the slots'
 *  display order, a start kept only beside its hours. Null while
 *  no slot is chosen — a slots time needs at least one. */
export function leaveSlotsTimeOf(
  draft: LeaveSlotsDraft,
  slots: readonly LeaveSlotLike[],
): LeaveSlotsTime | null {
  if (draft.slotIds.length === 0) return null;
  return {
    kind: "leave_slots",
    slotIds: sortedLeaveSlotIds(draft.slotIds, slots),
    hoursBefore: draft.hoursBefore,
    hoursAfter: draft.hoursAfter,
    startsBefore:
      draft.hoursBefore !== null && draft.startsBefore !== "" ? draft.startsBefore : null,
    startsAfter: draft.hoursAfter !== null && draft.startsAfter !== "" ? draft.startsAfter : null,
  };
}

/** The problems a draft would be refused for, judged for one
 *  day: the same shared validation the platform runs. */
export function leaveSlotsDraftProblems(
  draft: LeaveSlotsDraft,
  slots: readonly LeaveSlotLike[],
  opts: { dayType: string | null; subdivisionKey: string | null },
): LeaveSlotsProblem[] {
  const time = leaveSlotsTimeOf(draft, slots);
  if (!time) return [];
  return validateLeaveSlotsTime(time, slots, opts);
}

/** Read the edited dates, including days outside the current table. */
export async function leaveHoursNotice(
  api: ScheduleApi,
  bootstrap: BootstrapData,
  time: LeaveSlotsTime,
  from: string,
  to: string,
) {
  if (time.hoursBefore === null && time.hoursAfter === null) return null;
  const view = bootstrap.views[0];
  if (!view) return "日課を確認できません";
  const { days } = await api.getRange({ from, to, viewId: view.id });
  for (const day of days) {
    const periods = dayPeriodBands(bootstrap, day).flatMap(({ period, startsAt, endsAt }) =>
      startsAt && endsAt ? [{ period, startsAt, endsAt }] : [],
    );
    const problem = leaveSlotsHoursProblem(time, bootstrap.leaveSlots, leaveSlotsDaySpan(periods));
    if (problem) return `${day.date} ${leaveSlotsProblemText(problem)}`;
  }
  return null;
}

export function leaveSlotsProblemText(problem: LeaveSlotsProblem): string {
  switch (problem.code) {
    case "before_day_start":
      return "休暇の開始が始業より早くなります。足す時間を見直してください";
    case "after_day_end":
      return "休暇の終了が終業より遅くなります。足す時間を見直してください";
    case "no_subdivision":
      return "分類を選んでください";
    case "unknown_slot":
    case "inactive_slot":
      return "選べない区分が含まれています";
    case "subdivision_mismatch":
      return "この分類では使えない区分が含まれています";
    case "day_type_mismatch":
      return "この日の種別では使えない区分が含まれています";
    case "overlap":
      return "時間帯が重なる区分は一緒に選べません";
    case "before_not_before_slots":
      return "前に足す時間は、最初の区分が始まるまでに収まるようにしてください";
    case "after_not_after_slots":
      return "後に足す時間は、最後の区分が終わってから始まるようにしてください";
  }
}

export function LeaveSlotsEditor({
  bootstrap,
  subdivisionKey,
  subdivisionLabel,
  dayType,
  draft,
  onChange,
  canSeeNames,
}: {
  bootstrap: BootstrapData;
  subdivisionKey: string | null;
  /** The classification's word, for the composed preview. */
  subdivisionLabel: string;
  dayType: string | null;
  draft: LeaveSlotsDraft;
  onChange: (draft: LeaveSlotsDraft) => void;
  canSeeNames: boolean;
}) {
  const options = leaveSlotOptions(bootstrap.leaveSlots, { dayType, subdivisionKey });
  const problems = leaveSlotsDraftProblems(draft, bootstrap.leaveSlots, {
    dayType,
    subdivisionKey,
  });
  const time = leaveSlotsTimeOf(draft, bootstrap.leaveSlots);

  const toggle = (id: string) => {
    const slotIds = draft.slotIds.includes(id)
      ? draft.slotIds.filter((s) => s !== id)
      : [...draft.slotIds, id];
    onChange({ ...draft, slotIds });
  };

  const hoursField = (
    side: "hoursBefore" | "hoursAfter",
    startSide: "startsBefore" | "startsAfter",
    label: string,
  ) => (
    <span className="leave-slots-hours">
      <label>
        {label}
        <input
          type="number"
          min={1}
          step={1}
          aria-label={`${label}の時間数`}
          value={draft[side] ?? ""}
          onChange={(e) => {
            const raw = e.target.value;
            const hours = raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 1));
            onChange({
              ...draft,
              [side]: hours,
              [startSide]: hours === null ? "" : draft[startSide],
            });
          }}
        />
        時間
      </label>
      <label>
        開始
        <input
          type="time"
          aria-label={`${label}の開始時刻`}
          value={draft[startSide]}
          disabled={draft[side] === null}
          onChange={(e) => onChange({ ...draft, [startSide]: e.target.value })}
        />
      </label>
    </span>
  );

  return (
    <div className="leave-slots-editor">
      {options.length === 0 ? (
        <p className="leave-slots-empty">
          この分類で使える区分は登録されていません（設定の「年休の区分」で登録できます）
        </p>
      ) : (
        <div className="leave-slots-choices">
          {options.map((slot) => (
            <label key={slot.id} className="leave-slots-choice">
              <input
                type="checkbox"
                checked={draft.slotIds.includes(slot.id)}
                onChange={() => toggle(slot.id)}
              />
              <span className="leave-slots-mark">{slot.mark}</span>
              {canSeeNames && <span className="leave-slots-name">{slot.name}</span>}
              <span className="leave-slots-span">
                {slot.startsAt}〜{slot.endsAt}
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="leave-slots-extra">
        {hoursField("hoursBefore", "startsBefore", "前に足す")}
        {hoursField("hoursAfter", "startsAfter", "後に足す")}
      </div>
      {time && (
        <p className="leave-slots-preview">
          {leaveSlotsDisplayText(time, bootstrap.leaveSlots, subdivisionLabel)}
        </p>
      )}
      {problems.map((problem, i) => (
        <p key={i} className="leave-slots-problem" role="alert">
          {leaveSlotsProblemText(problem)}
        </p>
      ))}
    </div>
  );
}
