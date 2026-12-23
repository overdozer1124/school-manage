import "@testing-library/jest-dom/vitest";
import { NAME_MARK_STYLES, type NameMarkStyle } from "@school-manage/calendar-types";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import {
  BadgedText,
  EntryText,
  EntryTitle,
  NameMarkProvider,
  StyledVerticalParts,
} from "../src/cellText";
import { createDevApi } from "../src/devAdapter";
import { PLAIN_ENTRY_STYLE } from "../src/lib";

afterEach(cleanup);

// The leading 【名前】 of an entry's title, drawn in the school's
// frame (Issue #317): only when the bracketed word is a name on
// the staff roster, only at the very head of the title, and only
// in the drawing — the text an entry carries is unchanged.

const STAFF = [
  { id: "t1", name: "田中 一郎" },
  { id: "t2", name: "佐藤" },
];

function withMarks(style: NameMarkStyle | undefined, node: React.ReactNode) {
  return render(
    <NameMarkProvider
      bootstrap={{
        ...(style ? { nameMarkStyle: style } : {}),
        masters: { staff: STAFF, grades: [], dayPatterns: [] },
      }}
    >
      <div data-testid="out">{node}</div>
    </NameMarkProvider>,
  );
}

const out = () => screen.getByTestId("out");

describe("the name frame on screen (Issue #317)", () => {
  it("draws a roster name in the rounded box by default, after the time", () => {
    withMarks(undefined, <EntryText text="9:00〜 【佐藤】出張" />);
    const mark = out().querySelector(".name-mark");
    expect(mark).toHaveClass("name-mark-rounded");
    expect(mark).toHaveTextContent(/^佐藤$/);
    // The time column is untouched and the brackets are gone.
    expect(out().querySelector(".entry-time")).toHaveTextContent("9:00〜");
    expect(out()).toHaveTextContent(/^9:00〜 佐藤出張$/);
  });

  it("matches the roster as typed names are matched: blanks do not count", () => {
    withMarks("box", <EntryTitle text="【田中一郎】研修" />);
    expect(out().querySelector(".name-mark-box")).toHaveTextContent(/^田中一郎$/);
  });

  const drawn: Record<NameMarkStyle, string> = {
    corner: "【佐藤】出張",
    paren: "（佐藤）出張",
    bracket: "［佐藤］出張",
    box: "佐藤出張",
    rounded: "佐藤出張",
    ellipse: "佐藤出張",
  };
  for (const style of NAME_MARK_STYLES) {
    it(`draws the 「${style}」 style`, () => {
      withMarks(style, <EntryTitle text="【佐藤】出張" />);
      const mark = out().querySelector(".name-mark");
      expect(mark).toHaveClass(`name-mark-${style}`);
      expect(out().textContent).toBe(drawn[style]);
      if (style !== "corner") {
        expect(out().textContent).not.toContain("【");
      }
    });
  }

  it("keeps 【】 around the name when the mark is the whole title", () => {
    withMarks("corner", <EntryTitle text="【佐藤】" />);
    expect(out().textContent).toBe("【佐藤】");
  });

  it("leaves classification marks, names not on the roster and later marks alone", () => {
    for (const text of [
      "【中】職員会議",
      "【重要！】提出",
      "【山田】出張",
      "出張【佐藤】",
      "【中】【佐藤】会議",
    ]) {
      cleanup();
      withMarks("rounded", <EntryTitle text={text} />);
      expect(out().querySelector(".name-mark")).toBeNull();
      expect(out().textContent).toBe(text);
    }
  });

  it("frames a bare roster name at the head too (Issue #334)", () => {
    withMarks("rounded", <EntryText text="9:00〜 佐藤 GIGA校内研修" />);
    const mark = out().querySelector(".name-mark-rounded");
    expect(mark).toHaveTextContent(/^佐藤$/);
    expect(out().querySelector(".entry-time")).toHaveTextContent("9:00〜");
    expect(out().textContent).toBe("9:00〜 佐藤 GIGA校内研修");
    cleanup();
    // Written with the roster's inner blank, ended by a full-width blank;
    // a character style writes its characters around the bare name.
    withMarks("paren", <EntryTitle text={"田中 一郎\u3000出張"} />);
    expect(out().querySelector(".name-mark-paren")).toHaveTextContent(/^（田中 一郎）$/);
    expect(out().textContent).toBe("（田中 一郎）\u3000出張");
  });

  it("leaves a bare family name, a run-on name and other words alone (Issue #334)", () => {
    for (const text of ["田中 出張", "佐藤先生 出張", "佐藤出張", "職員会議"]) {
      cleanup();
      withMarks("rounded", <EntryTitle text={text} />);
      expect(out().querySelector(".name-mark")).toBeNull();
      expect(out().textContent).toBe(text);
    }
  });

  it("draws the title as written outside a provider", () => {
    render(
      <div data-testid="out">
        <EntryTitle text="【佐藤】出張" />
      </div>,
    );
    expect(out().textContent).toBe("【佐藤】出張");
  });

  it("frames the name inside a cancelled or moved title too", () => {
    withMarks("rounded", <EntryTitle text="【佐藤】出張" cancelled />);
    expect(out().querySelector("s .name-mark-rounded")).toHaveTextContent("佐藤");
  });

  it("frames the plain lines of the calendar and the timeline, after their time", () => {
    withMarks("paren", <BadgedText text="13:00〜 【佐藤】出張" />);
    expect(out().textContent).toBe("13:00〜 （佐藤）出張");
  });

  it("frames entry strips in vertical writing, never a daily value's parts", () => {
    const parts = [{ text: "【佐藤】出張", style: PLAIN_ENTRY_STYLE, badge: null }];
    withMarks("rounded", <StyledVerticalParts parts={parts} titles />);
    expect(out().querySelector(".v-strip .name-mark-rounded")).not.toBeNull();
    cleanup();
    withMarks("rounded", <StyledVerticalParts parts={parts} />);
    expect(out().querySelector(".name-mark")).toBeNull();
    expect(out().textContent).toBe("【佐藤】出張");
  });
});

// The whole screen, on the development adapter (its roster:
// 田中先生・佐藤先生・鈴木先生).

const titled = (id: string, title: string) => ({
  event: {
    id,
    kind: "event",
    kindLabel: null,
    title,
    datePrecision: "day",
    startsOn: "2026-11-20",
    endsOn: "2026-11-20",
    time: null,
    locationId: null,
    locationText: null,
    description: null,
    certainty: "confirmed",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [],
  },
});

async function openApp(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelector('tr[data-date="2026-11-20"]')).not.toBeNull());
}

const row = () => document.querySelector('tr[data-date="2026-11-20"]') as HTMLElement;

describe("the name frame in the app (Issue #317)", () => {
  it("draws the roster name in the rounded box, and the detail keeps the brackets", async () => {
    const api = createDevApi();
    await api.createEvent(titled("ev-name-1", "【佐藤先生】出張"));
    await api.createEvent(titled("ev-name-2", "【中】打ち合わせ"));
    await openApp(api);
    await waitFor(() => expect(row().querySelector(".name-mark-rounded")).not.toBeNull());
    expect(row().querySelector(".name-mark-rounded")).toHaveTextContent(/^佐藤先生$/);
    expect(row()).toHaveTextContent("【中】打ち合わせ");
    // The edit screen still shows the title as stored.
    fireEvent.click(within(row()).getByRole("button", { name: /佐藤先生出張/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("【佐藤先生】出張")).toBeInTheDocument();
  }, 20000);

  it("frames the holder of a whole-day leave (Issue #345)", async () => {
    await openApp(createDevApi());
    // The seeded leave of 2026-11-13 (佐藤先生, 年休, no time).
    const leave = within(
      document.querySelector('tr[data-date="2026-11-13"]') as HTMLElement,
    ).getByRole("button", { name: "佐藤先生 年休1日" });
    expect(leave.querySelector(".name-mark-rounded")).toHaveTextContent(/^佐藤先生$/);
  }, 20000);

  it("frames the holder of a leave taken by the hour (Issue #348)", async () => {
    const api = createDevApi();
    await api.createAbsence({
      absence: {
        id: "abs-hours",
        staffId: "teacher-2",
        fromDate: "2026-11-20",
        toDate: "2026-11-20",
        time: { kind: "clock", startsAt: "14:40", endsAt: "16:40" },
        kind: "leave",
        certainty: "confirmed",
        purpose: null,
        location: null,
        note: null,
        subdivisionKey: "annual",
      },
    });
    await openApp(api);
    const leave = await within(row()).findByRole("button", { name: /佐藤先生 年休2h$/ });
    expect(leave.querySelector(".name-mark-rounded")).toHaveTextContent(/^佐藤先生$/);
    expect(leave.querySelector(".entry-time")).toHaveTextContent("14:40〜16:40");
  }, 20000);

  it("saves the frame on the 表 settings screen and redraws the table", async () => {
    const api = createDevApi();
    await api.createEvent(titled("ev-name-1", "【佐藤先生】出張"));
    await openApp(api);
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    const ellipse = (await inPage.findByLabelText("だ円")) as HTMLInputElement;
    expect((inPage.getByLabelText("角丸の四角") as HTMLInputElement).checked).toBe(true);
    expect(
      NAME_MARK_STYLES.map((s) => inPage.getByRole("radio", { name: radioName(s) })),
    ).toHaveLength(6);
    fireEvent.click(ellipse);
    fireEvent.click(inPage.getByRole("button", { name: "囲み方を保存" }));
    await waitFor(async () => expect((await api.getBootstrap()).nameMarkStyle).toBe("ellipse"));
    // The span drawing is untouched by this save.
    expect((await api.getBootstrap()).spanStyle).toBe("line");
    fireEvent.click(screen.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(row().querySelector(".name-mark-ellipse")).not.toBeNull());
  }, 30000);
});

function radioName(style: NameMarkStyle): string {
  return {
    corner: "【】",
    paren: "（）",
    bracket: "［］",
    box: "四角",
    rounded: "角丸の四角",
    ellipse: "だ円",
  }[style];
}
