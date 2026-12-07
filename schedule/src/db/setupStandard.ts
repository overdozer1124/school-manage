import { schoolTypeSchema, type SchoolType } from "@school-manage/calendar-types";
import { applyStandardSetup, type StandardSetupSummary } from "./standardSetup.js";
import { createDb, type Db } from "./client.js";

/**
 * The operator command's data work (Issue #159): apply the
 * standard setup's schedule half to an existing school — this
 * database only. The school id and the school type arrive as
 * arguments, printed by the platform's setup:school-masters
 * command, which seeds the shared masters (grades, day
 * patterns, leave subdivisions) in the platform's own database
 * first: each product's command writes only its own database
 * (DESIGN-INTEGRATION §8-3-2), so this module never connects to
 * the platform database. It lives in the db layer, where raw
 * database access is allowed; src/setup/setupStandard.ts is the
 * thin command-line wrapper.
 */

export class SetupStandardError extends Error {}

export interface SetupStandardResult {
  schoolId: string;
  schoolType: SchoolType;
  summary: StandardSetupSummary;
}

/** The schedule database handle (CLI use), with its close. */
export function createScheduleDb(): { db: Db; close: () => Promise<void> } {
  const { db, queryClient } = createDb();
  return { db, close: () => queryClient.end() };
}

/**
 * Apply the standard setup to the school named by id, from the
 * given school type (one of the calendar-types enum values, as
 * printed by the platform's setup:school-masters). Safe to run
 * twice — the second run inserts nothing, because
 * applyStandardSetup fills only what is missing.
 */
export async function runSetupStandard(
  scheduleDb: Db,
  schoolId: string,
  schoolType: string,
): Promise<SetupStandardResult> {
  const id = schoolId.trim();
  if (!id) {
    throw new SetupStandardError("学校の id（--school-id）を指定してください");
  }
  const parsed = schoolTypeSchema.safeParse(schoolType.trim());
  if (!parsed.success) {
    throw new SetupStandardError(
      "校種（--school-type）は elementary（小学校）/ junior_high（中学校）/ compulsory（義務教育学校）のいずれかを指定してください（共通基盤の setup:school-masters の出力をそのまま渡せます）",
    );
  }
  const summary = await applyStandardSetup(scheduleDb, id, parsed.data, {
    entry: "command",
    actorPersonId: null,
  });
  if (!summary) {
    // The command path never passes onlyIfEmpty, so a null
    // summary cannot occur; keep the type honest anyway.
    throw new SetupStandardError("標準構成の適用に失敗しました");
  }
  return { schoolId: id, schoolType: parsed.data, summary };
}
