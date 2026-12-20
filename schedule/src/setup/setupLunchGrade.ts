import { createDb, runLunchGrade } from "../db/lunchGrade.js";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const params = args.filter((arg) => arg !== "--dry-run");
  const schoolId = params[1];
  if (
    params.length !== 2 ||
    params[0] !== "--school-id" ||
    !schoolId ||
    schoolId.startsWith("--")
  ) {
    throw new Error("使い方: setup:lunch-grade --school-id <school_id> [--dry-run]");
  }
  const { db, queryClient } = createDb();
  try {
    const count = await runLunchGrade(db, schoolId, dryRun);
    console.log(
      `学校 ${schoolId}: 給食の学年軸を${dryRun ? "追加予定（dry-run）" : "追加"} ${count}件`,
    );
  } finally {
    await queryClient.end();
  }
}
main().catch((error: unknown) => {
  console.error(
    (error instanceof Error ? error.message : String(error)).replace(
      /postgres(ql)?:\/\/\S+/g,
      "postgres://<redacted>",
    ),
  );
  process.exitCode = 1;
});
