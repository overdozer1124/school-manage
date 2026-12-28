import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createAbsencesRouter, type AbsencesRouterDeps } from "./absences/routes.js";
import { createAttachmentsRouter, type AttachmentsRouterDeps } from "./attachments/routes.js";
import { renderChoosePage } from "./auth/choosePage.js";
import { createAuthRouter, type AuthRouterDeps } from "./auth/routes.js";
import { topDestination } from "./auth/topDestination.js";
import { createCalendarRouter, type CalendarRouterDeps } from "./calendar/routes.js";
import { createChangesRouter, type ChangesRouterDeps } from "./changes/routes.js";
import { createEventsRouter, type EventsRouterDeps } from "./events/routes.js";
import { createMastersRouter, type MastersRouterDeps } from "./masters/routes.js";
import { createMembersRouter, type MembersRouterDeps } from "./memberships/routes.js";
import { createPublicReadRouter, type PublicReadRouterDeps } from "./publicRead/routes.js";

/**
 * The platform HTTP app: the health check the external monitoring pings
 * (8-3-3) and, when the dependencies are provided, the login API under
 * /platform/api/v1/auth and the change refetch API under
 * /platform/api/v1/changes. The entry point always provides them; the
 * health test builds the app without, so /healthz stays answerable on
 * its own.
 *
 * When a database check is provided (the entry point wires one,
 * Issue #135), /healthz runs it and answers 503 while the database
 * cannot be reached, so the external monitoring notices a platform
 * whose process is up but whose database is gone. Without a check —
 * the shape the health test uses — it answers ok on its own.
 */
export interface AppDeps {
  auth?: AuthRouterDeps;
  changes?: ChangesRouterDeps;
  masters?: MastersRouterDeps;
  events?: EventsRouterDeps;
  calendar?: CalendarRouterDeps;
  absences?: AbsencesRouterDeps;
  attachments?: AttachmentsRouterDeps;
  publicRead?: PublicReadRouterDeps;
  members?: MembersRouterDeps;
  /** Directory of the built login screens (client/dist). When it
   *  does not exist the /platform/login path and the top page stay
   *  unserved; tests point it at a fixture directory. */
  loginClientDistDir?: string;
  /** Probes the platform database for /healthz (Issue #135):
   *  resolves when the database answers, rejects when it does not.
   *  Absent in tests that build the app without a database. */
  checkDatabase?: () => Promise<void>;
}

/** How long /healthz waits for the database before answering 503:
 *  a database that cannot answer in this span is, for monitoring
 *  purposes, down. */
const HEALTH_CHECK_TIMEOUT_MS = 5_000;

async function runHealthCheck(check: () => Promise<void>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("health check timed out")),
          HEALTH_CHECK_TIMEOUT_MS,
        );
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createApp(deps: AppDeps = {}) {
  const app = express();
  // Behind the reverse proxy (DESIGN 8-3-1), req.ip is the proxy's
  // address unless the deployment says which proxies to trust; the
  // login rate limit counts by req.ip, so this decides whose failures
  // are counted together (Issue #16).
  if (deps.auth?.config.trustProxy) {
    app.set("trust proxy", deps.auth.config.trustProxy);
  }
  app.use(express.json());

  app.get("/healthz", async (_req, res) => {
    if (deps.checkDatabase && !(await runHealthCheck(deps.checkDatabase))) {
      res.status(503).json({ status: "error" });
      return;
    }
    res.json({ status: "ok" });
  });

  if (deps.auth) {
    app.use("/platform/api/v1/auth", createAuthRouter(deps.auth));
  }

  if (deps.changes) {
    app.use("/platform/api/v1", createChangesRouter(deps.changes));
  }

  if (deps.masters) {
    app.use("/platform/api/v1", createMastersRouter(deps.masters));
  }

  if (deps.events) {
    app.use("/platform/api/v1", createEventsRouter(deps.events));
  }

  if (deps.calendar) {
    app.use("/platform/api/v1", createCalendarRouter(deps.calendar));
  }

  if (deps.absences) {
    app.use("/platform/api/v1", createAbsencesRouter(deps.absences));
  }

  // File attachments on events and absences (Issue #253). The
  // router carries its own raw-body parser for the uploads, so the
  // JSON parser above never sees a file's bytes.
  if (deps.attachments) {
    app.use("/platform/api/v1", createAttachmentsRouter(deps.attachments));
  }

  // Membership administration (Issue #128): a school administrator
  // invites, approves and manages their own school's members.
  if (deps.members) {
    app.use("/platform/api/v1", createMembersRouter(deps.members));
  }

  // The public-read path (Issue #82): the schedule server's
  // session-less reads for the public viewing pages, authenticated
  // by the service credential rather than a member's session.
  if (deps.publicRead) {
    app.use("/platform/api/v1", createPublicReadRouter(deps.publicRead));
  }

  // The login screens (Issue #129): the built platform/client is
  // served under /platform/login on the shared domain (8-3-1),
  // the same arrangement as the schedule server's screens. The
  // entry file sits beside src/ in a checkout and beside the
  // bundled server in production, so ../client/dist names the
  // same directory in both. When the build output does not exist,
  // /platform/login stays unserved rather than answering with
  // something else.
  //
  // The path is /platform/login, not /login (Issue #149): the
  // timetable v4 already uses a bare /login as its sign-in entry
  // on the same domain, and nginx routes /login there, so the
  // platform answers nothing at /login. When the timetable moves
  // onto the platform, the screens can take /login over.
  const loginDistDir =
    deps.loginClientDistDir ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../client/dist");
  if (existsSync(path.join(loginDistDir, "index.html"))) {
    const loginIndex = path.join(loginDistDir, "index.html");
    // The exact path first: the Google callback returns to
    // /platform/login?code=…&state=…, and a static directory
    // redirect would be one more hop for it to survive.
    app.get(["/platform/login", "/platform/privacy-policy"], (_req, res) => {
      res.sendFile(loginIndex);
    });
    app.use("/platform/login", express.static(loginDistDir));
    // SPA fallback: the screens route by state, not by URL, so any
    // path under /platform/login that is not a file is the screen
    // itself.
    app.get("/platform/login/*splat", (_req, res) => {
      res.sendFile(loginIndex);
    });
  }

  // The icon browsers ask for on their own, whatever the page says
  // (Issue #385): the same file the login build carries.
  const faviconFile = path.join(loginDistDir, "favicon.ico");
  if (existsSync(faviconFile)) {
    app.get("/favicon.ico", (_req, res) => {
      res.sendFile(faviconFile);
    });
  }

  // The top page (Issue #366): GET / introduces school-manage to a
  // person who is not signed in, and lets a signed-in person choose
  // between their school's schedule and timetable (Issue #370). Both
  // are plain pages from the same build, whose assets are absolute
  // under /platform/login/, so they need no other path of their own.
  // In production nginx decides which requests for "/" come here; the
  // timetable's own uses of "/" stay with it. The answer depends on
  // the session, so nothing may keep a copy.
  const topPage = path.join(loginDistDir, "top.html");
  if (existsSync(topPage)) {
    app.get("/", async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const destination = deps.auth ? await topDestination(deps.auth, req) : null;
      if (destination?.kind === "redirect") {
        res.redirect(302, destination.path);
        return;
      }
      if (destination?.kind === "choose") {
        const template = await readFile(path.join(loginDistDir, "choose.html"), "utf8");
        res.type("html").send(renderChoosePage(template, destination.school));
        return;
      }
      res.sendFile(topPage);
    });
  }

  return app;
}
