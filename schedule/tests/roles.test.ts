import { describe, expect, it } from "vitest";
import { addDays, roleReassignmentCandidates, todayInJapan } from "../src/roles/types.js";

/**
 * The role re-assignment judgment (Issue #204, decisions B and
 * G): the candidates are the future absences entered under a
 * role whose named person held the role once but no longer
 * holds it on the absence's first day — the past is never
 * offered, an absence entered by name is never offered, a
 * substitute's row (a participant who never held the role) is
 * never offered, and a row nobody can take over — or whose
 * only takers already sit in the same group — is not offered
 * either.
 */
const absence = (over: Record<string, unknown> = {}) => ({
  id: "abs-1",
  revision: 3,
  staffId: "staff-1",
  roleId: "role-1",
  groupId: "grp-1",
  fromDate: "2026-12-20",
  toDate: "2026-12-20",
  kind: "training",
  purpose: "県教研大会",
  ...over,
});

const assignment = (over: Record<string, unknown> = {}) => ({
  roleId: "role-1",
  staffId: "staff-2",
  fromDate: "2026-04-01",
  toDate: null as string | null,
  ...over,
});

describe("roleReassignmentCandidates", () => {
  it("offers a future absence whose person no longer holds the role", () => {
    const candidates = roleReassignmentCandidates(
      [absence()],
      [assignment(), assignment({ staffId: "staff-1", toDate: "2026-11-30" })],
      "2026-12-16",
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      absenceId: "abs-1",
      fromStaffId: "staff-1",
      candidateStaffIds: ["staff-2"],
    });
  });

  it("never offers a substitute's row — a participant who never held the role", () => {
    // The holder (staff-2) and a substitute (staff-3) joined
    // the same group on the same day. The substitute was never
    // given the role, so their row is not a candidate even
    // though the holder's links never changed: offering it
    // would re-point it at the holder and put the holder
    // twice in the same group.
    const candidates = roleReassignmentCandidates(
      [
        absence({ id: "abs-holder", staffId: "staff-2" }),
        absence({ id: "abs-sub", staffId: "staff-3" }),
      ],
      [assignment()],
      "2026-12-16",
    );
    expect(candidates).toEqual([]);
  });

  it("keeps a holder who already sits in the same group out of the targets", () => {
    // staff-1 held the role until November; staff-2 and
    // staff-3 hold it on the day. staff-2 already has a row in
    // the same group, so only staff-3 can take staff-1's row.
    const candidates = roleReassignmentCandidates(
      [absence(), absence({ id: "abs-2", staffId: "staff-2" })],
      [
        assignment({ staffId: "staff-1", toDate: "2026-11-30" }),
        assignment(),
        assignment({ staffId: "staff-3" }),
      ],
      "2026-12-16",
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      absenceId: "abs-1",
      candidateStaffIds: ["staff-3"],
    });
  });

  it("does not offer a row whose only taker already sits in the same group", () => {
    const candidates = roleReassignmentCandidates(
      [absence(), absence({ id: "abs-2", staffId: "staff-2" })],
      [assignment({ staffId: "staff-1", toDate: "2026-11-30" }), assignment()],
      "2026-12-16",
    );
    expect(candidates).toEqual([]);
  });

  it("does not offer an absence whose person still holds the role that day", () => {
    const candidates = roleReassignmentCandidates(
      [absence()],
      [assignment(), assignment({ staffId: "staff-1" })],
      "2026-12-16",
    );
    expect(candidates).toEqual([]);
  });

  it("judges a multi-day absence by its first day", () => {
    // staff-1 holds the role until 2026-12-19; the absence
    // starts on the 20th, so it is offered even though its span
    // reaches back over days the old holder still covered.
    const candidates = roleReassignmentCandidates(
      [absence({ fromDate: "2026-12-20", toDate: "2026-12-22" })],
      [
        assignment({ staffId: "staff-1", toDate: "2026-12-19" }),
        assignment({ staffId: "staff-2", fromDate: "2026-12-20" }),
      ],
      "2026-12-16",
    );
    expect(candidates).toHaveLength(1);
  });

  it("never offers the past, nor today (the horizon is tomorrow)", () => {
    const links = [assignment(), assignment({ staffId: "staff-1", toDate: "2026-11-30" })];
    expect(
      roleReassignmentCandidates([absence({ fromDate: "2026-12-15" })], links, "2026-12-16"),
    ).toEqual([]);
    expect(
      roleReassignmentCandidates([absence({ fromDate: "2026-12-16" })], links, "2026-12-17"),
    ).toEqual([]);
    expect(
      roleReassignmentCandidates([absence({ fromDate: "2026-12-17" })], links, "2026-12-17"),
    ).toHaveLength(1);
  });

  it("does not offer an absence entered by name, nor one nobody can take", () => {
    expect(
      roleReassignmentCandidates([absence({ roleId: null })], [assignment()], "2026-12-16"),
    ).toEqual([]);
    expect(roleReassignmentCandidates([absence()], [], "2026-12-16")).toEqual([]);
    // The only assignment is the person's own, already ended:
    // nobody holds the role that day, so there is no one to
    // re-point at.
    expect(
      roleReassignmentCandidates(
        [absence()],
        [assignment({ staffId: "staff-1", toDate: "2026-12-01" })],
        "2026-12-16",
      ),
    ).toEqual([]);
  });

  it("orders candidates by date, then role, then id", () => {
    const candidates = roleReassignmentCandidates(
      [
        absence({ id: "abs-b", fromDate: "2026-12-21" }),
        absence({ id: "abs-a", fromDate: "2026-12-20" }),
        absence({ id: "abs-c", fromDate: "2026-12-20", roleId: "role-0" }),
      ],
      [
        assignment(),
        assignment({ roleId: "role-0" }),
        assignment({ staffId: "staff-1", toDate: "2026-11-30" }),
        assignment({ roleId: "role-0", staffId: "staff-1", toDate: "2026-11-30" }),
      ],
      "2026-12-16",
    );
    expect(candidates.map((c) => c.absenceId)).toEqual(["abs-c", "abs-a", "abs-b"]);
  });
});

describe("the horizon dates", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-12-15", 1)).toBe("2026-12-16");
  });

  it("reads today in Japan time", () => {
    // 2026-12-15 15:30 UTC is already 2026-12-16 in Japan.
    expect(todayInJapan(new Date("2026-12-15T15:30:00Z"))).toBe("2026-12-16");
    expect(todayInJapan(new Date("2026-12-15T14:59:00Z"))).toBe("2026-12-15");
  });
});
