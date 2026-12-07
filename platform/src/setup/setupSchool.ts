import { runSetupCli } from "./cli.js";

// Operator command (Issue #127): create the first school and its
// administrator. The school type (Issue #158) is required and
// decides the grades and day patterns the school starts with. Usage:
//   pnpm --filter @school-manage/platform setup:school \
//     --slug <slug> --name <学校名> --admin-email <メール> --admin-name <名前> \
//     --school-type <elementary|junior_high|compulsory> [--plan <プラン>]
runSetupCli("school");
