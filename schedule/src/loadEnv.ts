import { existsSync } from "node:fs";

// Production environment loading (Issue #155).
//
// The canonical environment lives outside the repository in
// /etc/school-manage/schedule.env (DEPLOY.md section 3), and this
// entry-side load is what brings it into the process. PM2 cannot do
// it: PM2 has no working `env_file` support (verified on 6.0.14 and
// 7.1.2 in PR #154 — the values never reach the app), so the process
// definitions in deploy/ecosystem.config.cjs deliberately carry no
// secrets, and this service reads its own file at startup instead.
//
// This mirrors how school-timetable runs on the same VPS: its server
// loads its canonical env file itself at the entry point
// (loadProjectEnv), and PM2 only keeps the process alive. The
// differences are deliberate: the file here already lives at a fixed
// path outside the repository (no repository-local symlink is
// needed), and Node's built-in loadEnvFile replaces the dotenv
// dependency, so no package is added.
//
// The location can be overridden with SCHEDULE_ENV_FILE (the backup
// script in deploy/backup uses the same variable for the same
// meaning). When the file does not exist — every development and
// test machine — nothing is loaded and the environment is used
// exactly as provided. Values already present in the environment
// win: loadEnvFile never overrides, so a caller that sourced the
// file into its shell (DEPLOY.md section 6) sees no change.
export function loadScheduleEnvFile(): void {
  const envFile = process.env.SCHEDULE_ENV_FILE ?? "/etc/school-manage/schedule.env";
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

loadScheduleEnvFile();
