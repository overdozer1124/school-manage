import { runSetupCli } from "./cli.js";

// Operator command (Issue #410): register a school that so far
// exists only in the timetable product, or add the missing timetable
// entitlement to a school the platform already has. Only what is
// missing is added; the schedule product's roles, entitlement and
// masters are never touched. Usage:
//   pnpm --filter @school-manage/platform setup:register-school \
//     --slug <slug> --name <学校名> \
//     --school-type <elementary|junior_high|compulsory> \
//     [--admin-email <メール>] [--admin-name <名前>]
runSetupCli("register-school");
