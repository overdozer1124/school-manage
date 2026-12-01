/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- PM2 loads
   ecosystem files as CommonJS; require/module/__dirname are Node's CJS globals. */
// PM2 process definitions for production (Issue #132).
//
// This mirrors how school-timetable runs on the same VPS: PM2 keeps
// the processes alive, and `pm2 save` + `pm2 startup` revive them
// after a reboot. The real environment lives OUTSIDE the repository,
// one file per service under /etc/school-manage/ (school-timetable
// keeps its canonical env file outside its repository the same way),
// owned by the service user `school-manage` with mode 600, so only
// that user can read them (DEPLOY.md section 3 sets the owner).
// Nothing secret is written here.
//
// The env files are NOT passed through PM2 (Issue #155): PM2 has no
// working `env_file` support (verified on 6.0.14 and 7.1.2 — the
// values never reach the app), so each service reads its own file
// at startup instead (process.loadEnvFile in src/loadEnv.ts), the
// same shape as school-timetable, whose server loads its canonical
// env file itself. This also keeps the secret values out of PM2's
// own state: they appear in neither this file nor `pm2 show` nor
// the saved process dump — only in the running process itself.
// Editing a file under /etc/school-manage/ and restarting the
// process (DEPLOY.md section 7) is enough to apply the new values,
// because every start reads the file again.
//
// Start from the repository root:
//   pm2 start deploy/ecosystem.config.cjs
const path = require("node:path");

const root = path.join(__dirname, "..");

module.exports = {
  apps: [
    {
      name: "school-manage-platform",
      cwd: path.join(root, "platform"),
      script: "dist/index.js",
      interpreter: "node",
      env: { NODE_ENV: "production" },
    },
    {
      name: "school-manage-schedule",
      cwd: path.join(root, "schedule"),
      script: "dist/index.js",
      interpreter: "node",
      env: { NODE_ENV: "production" },
    },
  ],
};
