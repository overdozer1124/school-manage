import { createDb, LeaveColumnError, runLeaveColumn } from "../db/leaveColumn.js";

export { runLeaveColumn, LeaveColumnError };
export type { LeaveColumnResult, LeaveColumnViewResult } from "../db/leaveColumn.js";

/**
 * Operator command (Issue #217): add the 休暇 item and, in every
 * view that carries a 職員動静 column, a leave column
 * immediately right of it — for schools set up before the leave
 * column joined the standard configuration. Usage:
 *   pnpm --filter @school-manage/schedule setup:leave-column \
 *     --school-id <school_id> [--dry-run]
 * Only the schedule database is needed (SCHEDULE_DATABASE_URL):
 * items and views both live there. With --dry-run the command
 * only lists what it would add; running it again adds nothing.
 * The data work lives in src/db/leaveColumn.ts; this file is the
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
  const dryRun = args.includes("--dry-run");
  if (!schoolId) {
    throw new LeaveColumnError("使い方: setup:leave-column --school-id <school_id> [--dry-run]");
  }
  if (!process.env.SCHEDULE_DATABASE_URL) {
    throw new LeaveColumnError("SCHEDULE_DATABASE_URL が必要です");
  }
  const schedule = createDb(process.env.SCHEDULE_DATABASE_URL);
  try {
    const result = await runLeaveColumn(schedule.db, schoolId, { dryRun });
    console.log(
      result.item.action === "insert"
        ? dryRun
          ? `項目「休暇」（${result.item.id}）を追加する予定です。`
          : `項目「休暇」（${result.item.id}）を追加しました。`
        : `項目「休暇」（${result.item.id}）はすでに追加されています（型: ${result.item.valueType}）。`,
    );
    if (result.item.action === "existing" && result.item.valueType !== "event_list") {
      // An item of another type does not act as a leave column:
      // say so plainly, so the operator is not left believing
      // the columns added below show leave (Issue #217 review).
      console.log(
        "注意: 項目「休暇」の型が event_list ではないため、この項目の列は休暇の列にはなりません。",
      );
    }
    for (const view of result.views) {
      if (view.action === "insert") {
        console.log(
          `${dryRun ? "列を追加する予定" : "列を追加しました"}: 表「${view.viewName}」の職員動静の右（並び順 ${view.sort}）`,
        );
      } else if (view.action === "already") {
        console.log(`すでに追加されています: 表「${view.viewName}」（並び順 ${view.sort}）`);
      } else {
        console.log(`対象外です: 表「${view.viewName}」（職員動静の列がありません）`);
      }
    }
    const added = result.views.filter((v) => v.action === "insert").length;
    console.log(
      dryRun
        ? `学校 ${schoolId}: 休暇の列を追加する表は ${added} 件です（--dry-run のため書き込んでいません）。`
        : `学校 ${schoolId}: 休暇の列を ${added} 件の表に追加しました。`,
    );
  } finally {
    await schedule.queryClient.end();
  }
}

// Run only when executed as the command, not when imported
// (the integration tests import runLeaveColumn from here).
if (
  process.argv[1]?.endsWith("setupLeaveColumn.ts") ||
  process.argv[1]?.endsWith("setupLeaveColumn.js")
) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(redact(message));
    process.exitCode = 1;
  });
}
