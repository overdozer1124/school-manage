import { useTableDisplay } from "./TableDisplay";
import { useEffect, useMemo, useState } from "react";
import { ApiError, UnauthorizedError, type PublicApi } from "./api";
import { CalendarGrid } from "./CalendarGrid";
import { monthLabel, rangeFor, stepAnchor, undecidedForMonth, yearLabel } from "./lib";
import { MonthNotesHeader } from "./MonthNotes";
import { RowsTable, UndecidedSection } from "./RowsTable";
import { TransposedTable } from "./TransposedTable";
import { TwoColumnTable } from "./TwoColumnTable";
import { WeekTimeline } from "./WeekTimeline";
import { YearTable } from "./YearTable";
import type { BootstrapData, PublicBootstrapData, PublicRangeData, RangeData } from "./types";

function todayText(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// The public viewing screen (Issue #41). Whoever holds the URL
// reads the one view the token was issued for — no account, no
// sign-in — and nothing else: the bundle the server hands over
// is already stripped to that view's audience (no duties, no
// names, no absences), and this screen mounts only the reading
// parts of the month table. No input component exists here, and
// the public client has no write call to make even if one were
// mounted.

/** The public bootstrap, reshaped into the month table's
 *  bootstrap so the display components are shared as-is. The
 *  reader is nobody: no user, no role, no masters of people. */
function asTableBootstrap(boot: PublicBootstrapData): BootstrapData {
  return {
    school: boot.school,
    // No session area on the public screen (Issue #131): no
    // person is signed in, and there is no school to switch to.
    user: { name: null },
    schools: [],
    userId: "",
    teacherId: null,
    role: "",
    permissions: [],
    views: [boot.view],
    itemDefinitions: boot.itemDefinitions,
    targetGroups: boot.targetGroups,
    // The badge definitions ride along (Issue #251): without
    // them the shared table parts cannot resolve an entry's
    // badge id, and a public table would draw no badge even
    // though the server sent both the definitions and the ids.
    badges: boot.badges ?? [],
    kindTemplates: [],
    dutyDefinitions: [],
    locations: [],
    absenceSubdivisions: [],
    leaveSlots: [],
    inputOpener: "popover",
    // The school's span drawing (Issue #267), as the public
    // bootstrap names it.
    ...(boot.spanStyle ? { spanStyle: boot.spanStyle } : {}),
    masters: { staff: [], grades: boot.grades, dayPatterns: [] },
  };
}

export function PublicApp({ api }: { api: PublicApi }) {
  const display = useTableDisplay();
  const [boot, setBoot] = useState<PublicBootstrapData | null>(null);
  const [anchor, setAnchor] = useState<string>(() => todayText());
  const [range, setRange] = useState<PublicRangeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [rangeError, setRangeError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getPublicBootstrap()
      .then((data) => {
        if (!cancelled) setBoot(data);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        // A revoked or unknown token, or any other refusal, is
        // the same face to a reader: this URL cannot be used.
        // There is no sign-in to send them to — the URL is the
        // whole credential. The one different face is a 503: the
        // server itself cannot answer now (Issue #82 review), so
        // the reader is told to come back later instead of being
        // told their URL is dead.
        setUnavailable(e instanceof ApiError && e.status === 503);
        setError(
          e instanceof UnauthorizedError || e instanceof ApiError
            ? e.message
            : "読み込めませんでした",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!boot) return;
    let cancelled = false;
    const { from, to } = rangeFor(boot.view, anchor);
    api
      .getPublicRange({ from, to })
      .then((data) => {
        if (cancelled) return;
        setRange(data);
        setRangeError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setRangeError(e instanceof Error ? e.message : "読み込めませんでした");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, boot, anchor]);

  const tableBoot = useMemo(() => (boot ? asTableBootstrap(boot) : null), [boot]);

  if (error) {
    if (unavailable) {
      return (
        <div className="schedule-app">
          <main className="notice" role="alert">
            <h1>ただいま表示できません</h1>
            <p>しばらく待ってから、もう一度開いてください。</p>
          </main>
        </div>
      );
    }
    return (
      <div className="schedule-app">
        <main className="notice" role="alert">
          <h1>この公開URLは使えません</h1>
          <p>{error}</p>
          <p>URLが正しいか、配布した学校にご確認ください。</p>
        </main>
      </div>
    );
  }
  if (!boot || !tableBoot) {
    return (
      <div className="schedule-app">
        <main className="notice">読み込み中です…</main>
      </div>
    );
  }

  const view = boot.view;
  const undecided = range ? undecidedForMonth(range, anchor) : [];
  return (
    <div className="schedule-app" style={display.style}>
      {display.panel}
      <header className="app-header">
        <h1>{boot.school.name ?? "学校"} 行事予定</h1>
        <span className="view-name">{view.name}</span>
        {display.button(false)}
      </header>
      <div className="controls">
        <div className="period-nav" role="group" aria-label="表示期間">
          <button
            type="button"
            className="btn"
            onClick={() => setAnchor((a) => stepAnchor(view, a, -1))}
          >
            ‹ 前へ
          </button>
          <span className="period-label">
            {view.layout === "week_rows" ||
            view.layout === "week_timeline" ||
            (view.layout === "transposed" &&
              (view.periodScope === "week" || view.periodScope === "two_weeks"))
              ? rangeLabel(range)
              : view.layout === "year_columns" ||
                  (view.layout === "transposed" && view.periodScope === "year")
                ? yearLabel(anchor)
                : monthLabel(anchor)}
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => setAnchor((a) => stepAnchor(view, a, 1))}
          >
            次へ ›
          </button>
          <button type="button" className="btn" onClick={() => setAnchor(todayText())}>
            今日
          </button>
        </div>
      </div>
      {rangeError && (
        <p className="notice" role="alert">
          {rangeError}
        </p>
      )}
      {range?.latestPublication && (
        // The latest-version notice (Issue #48): the newest
        // issued version of this month, named by its label and
        // its issue date, so a reader holding a printed copy can
        // tell whether theirs is the newest one.
        <p className="latest-publication">
          この月の最新版は {range.latestPublication.versionLabel}（
          {issuedDateText(range.latestPublication.publishedAt)} 発行）です
        </p>
      )}
      {range ? (
        view.layout === "year_columns" ? (
          // The year table reads the same bundle, without an
          // editor: the public screen mounts no input (Issue
          // #42 draws L3 here too, so a public year view is the
          // year table and not a 366-row month table).
          <YearTable range={range} bootstrap={tableBoot} />
        ) : view.layout === "calendar_grid" ? (
          // The calendar grid likewise (Issue #43): the same
          // bundle, no editor — a public calendar view is the
          // grid, its day detail read-only.
          <>
            <CalendarGrid range={range} bootstrap={tableBoot} anchor={anchor} />
            <UndecidedSection events={undecided} />
          </>
        ) : view.layout === "week_timeline" ? (
          // The week timeline likewise (Issue #44): the same
          // bundle, no editor — a public timeline view is the
          // timeline read-only. The public bundle carries no
          // day patterns, so a period-axis view falls back to
          // the clock axis inside the component.
          <>
            <WeekTimeline range={range} bootstrap={tableBoot} />
            <UndecidedSection events={undecided} />
          </>
        ) : view.layout === "transposed" ? (
          // The transposed table likewise (Issue #45): the
          // same bundle, no editor — a public club table is
          // the table read-only, its rows the axis's targets.
          <>
            <TransposedTable range={range} bootstrap={tableBoot} />
            <UndecidedSection events={undecided} />
          </>
        ) : view.layout === "two_column" ? (
          // The two-column student table likewise (Issue #46):
          // the same bundle, no editor — a public student view
          // is the two halves read-only, headed by the month's
          // 生活目標・健康目標 (read-only here: the header is
          // given no api, so it can only show).
          <>
            <MonthNotesHeader
              key={`${range.view.id}:${anchor.slice(0, 7)}`}
              range={range}
              anchor={anchor}
            />
            <TwoColumnTable range={range} bootstrap={tableBoot} />
            <UndecidedSection events={undecided} />
          </>
        ) : (
          <>
            <RowsTable range={range} bootstrap={tableBoot} />
            <UndecidedSection events={undecided} />
          </>
        )
      ) : (
        !rangeError && <p className="notice">読み込み中です…</p>
      )}
    </div>
  );
}

function rangeLabel(range: RangeData | null): string {
  if (!range) return "";
  return `${range.from} ～ ${range.to}`;
}

/** An issue date as 「2026年11月18日」, in Japan time: the
 *  stored instant is UTC, and the day a version was issued is
 *  the day it was handed out in Japan. */
function issuedDateText(iso: string): string {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}年${part("month")}月${part("day")}日`;
}
