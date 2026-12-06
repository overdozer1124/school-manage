import { runSetupCli } from "./cli.js";

// Operator command (Issue #158): record the school type of a school
// that already exists (created before the type existed). Only the
// type is written; the school's grades and day patterns are not
// created or touched. Usage:
//   pnpm --filter @school-manage/platform setup:school-type \
//     --slug <slug> --school-type <elementary|junior_high|compulsory>
runSetupCli("school-type");
