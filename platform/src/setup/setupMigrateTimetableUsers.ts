import { runCli } from "./cli.js";
import { migrateTimetableUsersCommand } from "./migrateTimetableUsers.js";

// Operator command (Issue #412): move the timetable product's users
// onto the platform — persons, memberships and timetable roles. The
// timetable database (TIMETABLE_DATABASE_URL) is only ever read. A
// dry run unless --apply is given. Usage:
//   pnpm --filter @school-manage/platform setup:migrate-timetable-users \
//     [--dry-run | --apply] [--map-out <リポジトリの外の絶対パス>]
runCli(() => migrateTimetableUsersCommand(process.argv.slice(2)));
