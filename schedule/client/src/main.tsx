import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { BoardApp } from "./BoardApp";
import { boardDateOf, boardModeOf } from "./board";
import { GanttApp } from "./GanttApp";
import { ganttDateOf, isGanttAddress } from "./gantt";
import { PublicApp } from "./PublicApp";
import { createPublicApi, createScheduleApi, type PublicApi, type ScheduleApi } from "./api";
import { devAdapterEnabled } from "./devSwitch";
import "./theme.css";

/**
 * Entry point of the schedule screens (Issue #34). The API口 is the
 * HTTP client by default; the development adapter answers instead
 * only when explicitly enabled (`?dev=1` in a development build, or
 * a build with VITE_SCHEDULE_DEV_ADAPTER=1), so a production build
 * always talks to the server.
 *
 * The adapter module is imported dynamically, behind a guard the
 * bundler can fold at build time: in a production build made
 * without the env flag both halves of the guard are build-time
 * constants (not a development build, no flag), the branch is
 * dead, and the fixture data never reaches the built files at
 * all — Issue #131's production-build check reads the build
 * output for exactly that. A build made with the flag keeps the
 * adapter, as the flag intends.
 *
 * The public viewing page (Issue #41) is served by the same entry:
 * the server answers every path under /{slug}/schedule/ with this
 * page, so a `/public-view/{token}` path is told apart here, by
 * the path alone — it mounts the read-only public screen with the
 * token from the URL, and the signed-in app is never mounted.
 *
 * `?board=today` / `?board=next` / `?board=date&date=YYYY-MM-DD`
 * opens the staff-room board (Issues #372, #392) instead of the
 * tables: the same signed-in API口, and never on a public path.
 * `?gantt=1` (`&date=YYYY-MM-DD`) opens the one-day gantt of the
 * staff's absences (Issue #395) under the same conditions.
 */
const useDev = devAdapterEnabled(
  window.location.search,
  import.meta.env.VITE_SCHEDULE_DEV_ADAPTER,
  import.meta.env.DEV,
);

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("missing root element");

const publicMatch = /\/public-view\/([^/?#]+)/.exec(window.location.pathname);

const boardMode = boardModeOf(window.location.search);

async function start(root: HTMLElement): Promise<void> {
  let api: ScheduleApi;
  let publicApi: PublicApi | null = null;
  if (useDev && (import.meta.env.DEV || import.meta.env.VITE_SCHEDULE_DEV_ADAPTER === "1")) {
    const dev = await import("./devAdapter");
    // `?devRole=Viewer` (or Editor) signs the fixture person in
    // under that role (Issue #266), for walking the requests'
    // screens from the staff's side.
    const devRole = new URLSearchParams(window.location.search).get("devRole");
    api = dev.createDevApi({
      ...(devRole === "Viewer" || devRole === "Editor" ? { role: devRole } : {}),
      seedRequests: true,
    });
    if (publicMatch) {
      publicApi = dev.createDevPublicApi(decodeURIComponent(publicMatch[1] as string));
    }
  } else {
    api = createScheduleApi();
    if (publicMatch) {
      publicApi = createPublicApi(decodeURIComponent(publicMatch[1] as string));
    }
  }

  createRoot(root).render(
    <StrictMode>
      {publicMatch && publicApi ? (
        <PublicApp api={publicApi} />
      ) : boardMode ? (
        <BoardApp
          api={api}
          mode={boardMode}
          date={boardDateOf(window.location.search)}
          viewId={new URLSearchParams(window.location.search).get("view")}
        />
      ) : isGanttAddress(window.location.search) ? (
        <GanttApp api={api} initialDate={ganttDateOf(window.location.search)} />
      ) : (
        <App api={api} />
      )}
    </StrictMode>,
  );
}

void start(rootEl);
