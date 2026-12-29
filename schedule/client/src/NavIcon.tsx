/** Small stroke icons for the sidebar's items (Issue #176 asks
 * for an icon next to the words; the words always stay), shared
 * with the settings screens (Issue #249, point 1: one set of
 * icons for the app, the mockup's shapes added to it). */
export type NavIconName =
  | "grid"
  | "calendar"
  | "alert"
  | "check"
  | "printer"
  | "sliders"
  | "users"
  | "pin"
  | "undo"
  | "redo"
  | "swap"
  | "logout"
  | "user"
  // The settings screens' icons (Issue #249): the mockup's
  // shapes, drawn on the same 24px grid.
  | "school"
  | "home"
  | "back"
  | "right"
  | "table"
  | "list"
  | "sort"
  | "people"
  | "clock"
  | "link"
  | "plus"
  | "eye"
  | "search"
  // Issue #266: the staff's requests (a speech bubble).
  | "message"
  // Issue #372: the staff-room board (a monitor on its stand).
  | "monitor"
  // Issue #395: the one-day gantt (bars against a time axis).
  | "gantt";

export function NavIcon({ name }: { name: NavIconName }) {
  const shapes = {
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" />
        <rect x="14" y="3" width="7" height="7" />
        <rect x="14" y="14" width="7" height="7" />
        <rect x="3" y="14" width="7" height="7" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </>
    ),
    alert: (
      <>
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </>
    ),
    check: (
      <>
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </>
    ),
    printer: (
      <>
        <polyline points="6 9 6 2 18 2 18 9" />
        <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
        <rect x="6" y="14" width="12" height="8" />
      </>
    ),
    sliders: (
      <>
        <line x1="4" y1="21" x2="4" y2="14" />
        <line x1="4" y1="10" x2="4" y2="3" />
        <line x1="12" y1="21" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="3" />
        <line x1="20" y1="21" x2="20" y2="16" />
        <line x1="20" y1="12" x2="20" y2="3" />
        <line x1="1" y1="14" x2="7" y2="14" />
        <line x1="9" y1="8" x2="15" y2="8" />
        <line x1="17" y1="16" x2="23" y2="16" />
      </>
    ),
    users: (
      <>
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    pin: (
      <>
        <path d="M9 4h6l-1 7 3 3H7l3-7z" />
        <line x1="12" y1="14" x2="12" y2="21" />
      </>
    ),
    undo: (
      <>
        <path d="M9 14 4 9l5-5" />
        <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
      </>
    ),
    redo: (
      <>
        <path d="m15 14 5-5-5-5" />
        <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
      </>
    ),
    // The rail's own icons (Issue #227): the reorder and the
    // session area had no icons while the words stood next to
    // them; folded, every item needs one.
    swap: (
      <>
        <path d="m7 15 5 5 5-5" />
        <path d="m7 9 5-5 5 5" />
      </>
    ),
    logout: (
      <>
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <polyline points="16 17 21 12 16 7" />
        <line x1="21" y1="12" x2="9" y2="12" />
      </>
    ),
    user: (
      <>
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </>
    ),
    school: <path d="m3 10 9-6 9 6M5 10v10h14V10m-9 10v-6h4v6M3 20h18" />,
    home: <path d="m3 11 9-8 9 8M5 10v10h14V10m-9 10v-6h4v6" />,
    back: <path d="M20 12H4m7 7-7-7 7-7" />,
    right: <path d="m9 6 6 6-6 6" />,
    table: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 9h18m-12 0v11m6-11v11" />
      </>
    ),
    list: <path d="M10 6h10M10 12h10M10 18h10M4 6h2m-2 6h2m-2 6h2" />,
    sort: <path d="M7 4v16m-4-4 4 4 4-4m4-12h6m-6 5h4m-4 5h2" />,
    people: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m3-7a4 4 0 0 1 3 4v3m-4-15a3 3 0 0 1 0 6" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    link: (
      <path d="M10 13a4 4 0 0 0 6 1l4-4a4 4 0 0 0-6-6l-2 2m2 5a4 4 0 0 0-6-1l-4 4a4 4 0 0 0 6 6l2-2" />
    ),
    plus: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M12 8v8m-4-4h8" />
      </>
    ),
    eye: (
      <>
        <path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z" />
        <circle cx="12" cy="12" r="2.5" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    monitor: (
      <>
        <rect x="2" y="4" width="20" height="13" rx="2" />
        <path d="M8 21h8m-4-4v4" />
      </>
    ),
    gantt: <path d="M3 3v18h18M7 7h7m-3 5h9M8 17h6" />,
    message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  };
  return (
    <svg
      className="nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name]}
    </svg>
  );
}
