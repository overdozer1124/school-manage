import { runSetupCli } from "./cli.js";

// Operator command (Issue #159): seed the shared masters of a
// school that already exists — its type's grades and day patterns
// for a school that has none of that kind yet, plus the default
// leave subdivisions. This is the platform half of the standard
// setup; the schedule half is the schedule product's own
// setup:standard, which takes this command's school_id and
// school_type output as its arguments. Usage:
//   pnpm --filter @school-manage/platform setup:school-masters \
//     --slug <slug>
runSetupCli("school-masters");
