import { describe, expect, it } from "vitest";
import { dayGanttEntries } from "../src/index.js";

// What the one-day gantt is given (Issue #395).

const DATE = "2027-10-04";
const templates = [
  { subjectKind: "absence", kindCode: "leave", name: "休暇" },
  { subjectKind: "absence", kindCode: "business_trip", name: "出張" },
];
const SECRET = "内密の事情";

const event = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "event",
  kindLabel: null,
  title: id,
  datePrecision: "day",
  startsOn: DATE,
  endsOn: DATE,
  time: null,
  assignees: [],
  ...over,
});
const absence = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  staffId: "s1",
  kind: "business_trip",
  fromDate: DATE,
  toDate: DATE,
  time: { kind: "all_day" },
  purpose: "研究会",
  location: "県庁",
  note: SECRET,
  subdivisionKey: null,
  ...over,
});
const shape = (events: Record<string, unknown>[], absences: Record<string, unknown>[] = []) =>
  dayGanttEntries(DATE, events, absences, templates);

describe("dayGanttEntries (Issue #395)", () => {
  it("carries a leave's holder, time and classification, and none of its words", () => {
    const { away } = shape(
      [],
      [
        absence("l1", {
          kind: "leave",
          subdivisionKey: "annual",
          purpose: SECRET,
          location: SECRET,
        }),
      ],
    );
    expect(away).toEqual([
      {
        id: "l1",
        kind: "leave",
        staffIds: ["s1"],
        names: [],
        roleIds: [],
        time: { kind: "all_day" },
        subdivisionKey: "annual",
      },
    ]);
  });

  it("does not make up a classification the platform kept back", () => {
    const { subdivisionKey, ...restricted } = absence("l1", { kind: "leave" });
    expect(subdivisionKey).toBeNull();
    expect(shape([], [restricted]).away[0]).not.toHaveProperty("subdivisionKey");
  });

  it("keeps a provisional leave's words back too, its title included", () => {
    const provisional = event("p1", {
      kind: "other",
      kindLabel: "休暇",
      title: SECRET,
      purpose: SECRET,
      description: SECRET,
      locationText: SECRET,
    });
    const named = { ...provisional, id: "p2", assignees: [{ kind: "free_text", name: "講師" }] };
    const entries = shape([provisional, named]);
    expect(entries.events).toEqual([]);
    expect(entries.away.map((a) => a.names)).toEqual([[], ["講師"]]);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it("gives a trip its title and place, but no note", () => {
    const entries = shape([event("e", { description: SECRET })], [absence("t1")]);
    expect(entries.away[0]).toMatchObject({ title: "研究会", location: "県庁" });
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it("takes the events standing on the day, less deadlines and unfixed days", () => {
    const entries = shape([
      event("plain"),
      event("span", { datePrecision: "range", startsOn: "2027-10-01", endsOn: "2027-10-06" }),
      event("other-day", { startsOn: "2027-10-05", endsOn: "2027-10-05" }),
      event("month", { datePrecision: "month" }),
      event("due", { kind: "deadline" }),
      event("off", { cancelled: true }),
    ]);
    expect(entries.events.map((e) => [e.id, e.cancelled])).toEqual([
      ["plain", false],
      ["span", false],
      ["off", true],
    ]);
  });

  it("leaves out a cancelled absence and one of another day", () => {
    const entries = shape(
      [],
      [
        absence("off", { cancelled: true }),
        absence("later", { fromDate: "2027-10-05", toDate: "2027-10-05" }),
        absence("on"),
      ],
    );
    expect(entries.away.map((a) => a.id)).toEqual(["on"]);
  });
});
