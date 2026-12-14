import {
  createDb,
  ProvisionalPurposeError,
  runProvisionalPurpose,
} from "../db/provisionalPurpose.js";

export { runProvisionalPurpose, ProvisionalPurposeError };
export type { ProvisionalPurposeResult } from "../db/provisionalPurpose.js";

/**
 * Operator command (Issue #200): move the 件名 out of the titles
 * of a school's existing provisional entries into the platform
 * events' purpose field. Usage:
 *   pnpm --filter @school-manage/schedule setup:provisional-purpose \
 *     --school-id <school_id> [--dry-run]
 * Both database URLs are needed: the school's kind templates
 * (which kinds ask for a purpose) live in the schedule database,
 * the events themselves in the platform database
 * (SCHEDULE_DATABASE_URL / PLATFORM_DATABASE_URL). With
 * --dry-run the command only lists what it would move. The
 * entries it moved are listed with the 件名 it took out, and the
 * count is printed at the end; running it again moves nothing.
 * The data work lives in src/db/provisionalPurpose.ts; this file
 * is the command-line shell.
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
  const dryRun = args.includes("--dry-run");
  if (!schoolId) {
    throw new ProvisionalPurposeError(
      "使い方: setup:provisional-purpose --school-id <school_id> [--dry-run]",
    );
  }
  if (!process.env.SCHEDULE_DATABASE_URL) {
    throw new ProvisionalPurposeError("SCHEDULE_DATABASE_URL が必要です");
  }
  if (!process.env.PLATFORM_DATABASE_URL) {
    throw new ProvisionalPurposeError("PLATFORM_DATABASE_URL が必要です");
  }
  const schedule = createDb(process.env.SCHEDULE_DATABASE_URL);
  const platform = createDb(process.env.PLATFORM_DATABASE_URL);
  try {
    const result = await runProvisionalPurpose(schedule.db, platform.db, schoolId, { dryRun });
    for (const item of result.items) {
      console.log(
        `${dryRun ? "移す予定" : "移しました"}: ${item.title} → 件名「${item.purpose}」（行事 ${item.eventId}）`,
      );
    }
    console.log(
      dryRun
        ? `学校 ${schoolId}: 対象 ${result.examined} 件のうち、件名を移す行は ${result.items.length} 件です（--dry-run のため書き込んでいません）。`
        : `学校 ${schoolId}: 対象 ${result.examined} 件のうち、${result.items.length} 件の件名を用務の欄へ移しました。`,
    );
  } finally {
    await schedule.queryClient.end();
    await platform.queryClient.end();
  }
}

// Run only when executed as the command, not when imported
// (the integration tests import runProvisionalPurpose from here).
if (
  process.argv[1]?.endsWith("setupProvisionalPurpose.ts") ||
  process.argv[1]?.endsWith("setupProvisionalPurpose.js")
) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(redact(message));
    process.exitCode = 1;
  });
}
