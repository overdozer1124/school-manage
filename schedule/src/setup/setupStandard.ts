import {
  createPlatformSql,
  createScheduleDb,
  runSetupStandard,
  SetupStandardError,
} from "../db/setupStandard.js";

export { runSetupStandard, SetupStandardError };
export type { SetupStandardResult } from "../db/setupStandard.js";

/**
 * Operator command (Issue #159): apply the standard setup to an
 * existing school. Usage:
 *   pnpm --filter @school-manage/schedule setup:standard --slug <slug>
 * The school type is read from the platform (set it first with
 * the platform's setup:school-type); what the standard setup
 * contains and how it fills only what is missing is documented
 * in docs/OPERATIONS.md. The data work lives in
 * src/db/setupStandard.ts; this file is the command-line shell.
 */

function redact(text: string): string {
  return text.replace(/postgres(ql)?:\/\/\S+/g, "postgres://<redacted>");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const slugIndex = args.indexOf("--slug");
  const slug = slugIndex >= 0 ? args[slugIndex + 1] : undefined;
  if (!slug) {
    throw new SetupStandardError("使い方: setup:standard --slug <slug>");
  }
  const scheduleUrl = process.env.SCHEDULE_DATABASE_URL;
  const platformUrl = process.env.PLATFORM_DATABASE_URL;
  if (!scheduleUrl || !platformUrl) {
    throw new SetupStandardError(
      "SCHEDULE_DATABASE_URL と PLATFORM_DATABASE_URL の両方が必要です（標準構成は共通基盤の学年・日課も用意するため）",
    );
  }
  const { db, close } = createScheduleDb();
  const platformSql = createPlatformSql(platformUrl);
  try {
    const result = await runSetupStandard(db, platformSql, slug);
    const s = result.summary;
    console.log(
      [
        `学校 ${slug}（${result.schoolId}）校種 ${result.schoolType} に標準構成を適用しました。`,
        `共通基盤: 学年 ${result.mastersCreated.grades} 件・日課 ${result.mastersCreated.dayPatterns} 件・休暇の分類 ${result.subdivisionsCreated} 件を追加`,
        `行事予定: 項目 ${s.insertedItemDefinitions} 件・対象軸 ${s.insertedTargetGroups} 件・ビュー ${s.insertedViews} 件・当番 ${s.insertedDutyDefinitions} 件・種別のひな形 ${s.insertedKindTemplates} 件を追加`,
        "（すでにあるものはそのまま残しています）",
      ].join("\n"),
    );
  } finally {
    await platformSql.end();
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
