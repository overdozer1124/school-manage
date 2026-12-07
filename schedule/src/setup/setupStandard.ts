import { createScheduleDb, runSetupStandard, SetupStandardError } from "../db/setupStandard.js";

export { runSetupStandard, SetupStandardError };
export type { SetupStandardResult } from "../db/setupStandard.js";

/**
 * Operator command (Issue #159): apply the standard setup's
 * schedule half to an existing school. Usage:
 *   pnpm --filter @school-manage/schedule setup:standard \
 *     --school-id <school_id> --school-type <校種>
 * The school id and the school type are the platform's
 * setup:school-masters output — run that command first: it seeds
 * the shared masters (grades, day patterns, leave subdivisions)
 * in the platform database, which this command never touches.
 * What the standard setup contains and how it fills only what is
 * missing is documented in docs/OPERATIONS.md. The data work
 * lives in src/db/setupStandard.ts; this file is the
 * command-line shell.
 */

function redact(text: string): string {
  return text.replace(/postgres(ql)?:\/\/\S+/g, "postgres://<redacted>");
}

function flagValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const schoolId = flagValue(args, "--school-id");
  const schoolType = flagValue(args, "--school-type");
  if (!schoolId || !schoolType) {
    throw new SetupStandardError(
      "使い方: setup:standard --school-id <school_id> --school-type <校種>（school_id と校種は共通基盤の setup:school-masters の出力です）",
    );
  }
  if (!process.env.SCHEDULE_DATABASE_URL) {
    throw new SetupStandardError("SCHEDULE_DATABASE_URL が必要です");
  }
  const { db, close } = createScheduleDb();
  try {
    const result = await runSetupStandard(db, schoolId, schoolType);
    const s = result.summary;
    console.log(
      [
        `学校 ${result.schoolId}（校種 ${result.schoolType}）に標準構成を適用しました。`,
        `行事予定: 項目 ${s.insertedItemDefinitions} 件・対象軸 ${s.insertedTargetGroups} 件・ビュー ${s.insertedViews} 件・当番 ${s.insertedDutyDefinitions} 件・種別のひな形 ${s.insertedKindTemplates} 件を追加`,
        "（すでにあるものはそのまま残しています）",
      ].join("\n"),
    );
  } finally {
    await close();
  }
}

// Run only when executed as the command, not when imported
// (the integration tests import runSetupStandard from here).
if (
  process.argv[1]?.endsWith("setupStandard.ts") ||
  process.argv[1]?.endsWith("setupStandard.js")
) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(redact(message));
    process.exitCode = 1;
  });
}
