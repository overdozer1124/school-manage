import { eventDateSpan } from "./audience.js";
import type { DatePrecision } from "./codes.js";

/**
 * What the one-day gantt screen is given (Issue #395): a day's
 * events, and who is away from their place that day. The screen
 * exists to show who is missing when, so its data is a shape of its
 * own that names every field it carries, built here from the
 * platform's records, instead of the records themselves.
 *
 * A leave carries its holder, its time and — where the platform let
 * this reader see it — its classification, and nothing else. Its
 * purpose, note and place are never copied, not even for the Admin
 * and the person themselves, who read them on the ordinary tables:
 * this screen is made to be looked at by the whole staff room. No
 * record's note is carried at all.
 */
export interface DayGanttEvent {
  id: string;
  title: string;
  /** The CalendarTime as stored; null for none. */
  time: unknown;
  cancelled: boolean;
  /** The roster members the event names as assignees. */
  staffIds: string[];
}

/** One leave, trip, training or other absence. */
export interface DayGanttAway {
  id: string;
  /** The absence kind's code. */
  kind: string;
  staffIds: string[];
  /** People who are not on the roster, as typed. A provisional
   *  entry only. */
  names: string[];
  /** Roles whose person is not decided yet. A provisional entry
   *  only. */
  roleIds: string[];
  time: unknown;
  /** The leave's classification; absent when the platform kept it
   *  from this reader. */
  subdivisionKey?: string | null;
  /** 件名 and 場所. Never present on a leave. */
  title?: string | null;
  location?: string | null;
}

export interface DayGanttEntries {
  events: DayGanttEvent[];
  away: DayGanttAway[];
}

/** The fields of a kind template the shaping reads. */
export interface DayGanttTemplate {
  subjectKind: string;
  kindCode: string;
  name: string;
}

type PlatformRecord = Record<string, unknown>;

function text(record: PlatformRecord, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/** The ids or names the assignees of one kind carry. */
function assignees(record: PlatformRecord, kind: string, key: string): string[] {
  const list = record["assignees"];
  if (!Array.isArray(list)) return [];
  const found = list.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const assignee = entry as PlatformRecord;
    const value = assignee["kind"] === kind ? text(assignee, key) : null;
    return value === null ? [] : [value];
  });
  return [...new Set(found)];
}

/**
 * Shapes one day's platform records for the screen.
 *
 * - An event stands on the days it covers. One whose day is not
 *   fixed (month / undecided) and a deadline, which takes nobody's
 *   time, are left out.
 * - An event of kind "other" labelled with an absence template's
 *   name is a provisional absence — its person is not on the roster
 *   or not decided — and stands among the absences.
 * - A cancelled trip keeps nobody away and is left out. A cancelled
 *   event stays, so that nobody looks for it in vain.
 */
export function dayGanttEntries(
  date: string,
  events: readonly PlatformRecord[],
  absences: readonly PlatformRecord[],
  templates: readonly DayGanttTemplate[],
): DayGanttEntries {
  const entries: DayGanttEntries = { events: [], away: [] };
  const pushAway = (
    base: Omit<DayGanttAway, "title" | "location" | "subdivisionKey">,
    details: () => Pick<DayGanttAway, "title" | "location">,
    record: PlatformRecord,
  ) => {
    entries.away.push({
      ...base,
      ...("subdivisionKey" in record ? { subdivisionKey: text(record, "subdivisionKey") } : {}),
      ...(base.kind === "leave" ? {} : details()),
    });
  };

  for (const event of events) {
    const id = text(event, "id");
    const precision = text(event, "datePrecision") ?? "day";
    if (id === null || (precision !== "day" && precision !== "range")) continue;
    const span = eventDateSpan({
      datePrecision: precision as DatePrecision,
      startsOn: text(event, "startsOn"),
      endsOn: text(event, "endsOn"),
    });
    if (!span || date < span.start || date > span.end) continue;
    const kind = text(event, "kind");
    if (kind === "deadline") continue;
    const time = event["time"] ?? null;
    const cancelled = event["cancelled"] === true;
    const staffIds = assignees(event, "staff", "staffId");
    const label = text(event, "kindLabel");
    const template =
      kind === "other" && label !== null
        ? templates.find((t) => t.subjectKind === "absence" && t.name === label)
        : undefined;
    if (!template) {
      const title = text(event, "title") ?? label ?? "（無題）";
      entries.events.push({ id, title, time, cancelled, staffIds });
      continue;
    }
    if (cancelled) continue;
    const names = assignees(event, "free_text", "name");
    const roleIds = assignees(event, "role", "roleId");
    // A provisional entry with a person or a role is titled after
    // them; its 件名 is the purpose. One with neither is its title.
    const named = names.length + roleIds.length + staffIds.length > 0;
    pushAway(
      { id, kind: template.kindCode, staffIds, names, roleIds, time },
      () => ({
        title: text(event, named ? "purpose" : "title"),
        location: text(event, "locationText"),
      }),
      event,
    );
  }

  for (const absence of absences) {
    const id = text(absence, "id");
    const staffId = text(absence, "staffId");
    const from = text(absence, "fromDate");
    const to = text(absence, "toDate");
    if (id === null || staffId === null || from === null || to === null) continue;
    if (date < from || date > to || absence["cancelled"] === true) continue;
    pushAway(
      {
        id,
        kind: text(absence, "kind") ?? "other",
        staffIds: [staffId],
        names: [],
        roleIds: [],
        time: absence["time"] ?? null,
      },
      () => ({ title: text(absence, "purpose"), location: text(absence, "location") }),
      absence,
    );
  }
  return entries;
}
