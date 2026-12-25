import type { ChooserSchool } from "./topDestination.js";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ENTITIES[char] as string);
}

/**
 * Fills the school into client/choose.html (Issue #370). The page's
 * two links are the schedule, /{slug}/schedule/, and the timetable,
 * /{slug}/timetable/ — the timetable's entry for a school's own
 * members, not /system/timetable/, which is its operator's.
 *
 * One pass over the template, so a school name that happens to hold a
 * placeholder is not filled in again.
 */
export function renderChoosePage(template: string, school: ChooserSchool): string {
  return template.replace(/__SCHOOL_(NAME|SLUG)__/g, (_match, field: string) =>
    escapeHtml(field === "NAME" ? school.name : school.slug),
  );
}
