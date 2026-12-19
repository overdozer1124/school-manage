import { describe, expect, it } from "vitest";
import {
  canDecideEntryRequest,
  canViewEntryRequest,
  canViewLeaveRequestPrivate,
  isLeaveRequest,
  withoutLeavePrivateFields,
  type EntryRequestReader,
  type EntryRequestSubject,
} from "../src/index.js";

// Issue #266: who may see and who may decide a staff request.

const trip: EntryRequestSubject = {
  subjectKind: "absence",
  kind: "business_trip",
  staffId: "staff-2",
  requestedBy: "user-1",
};
const leave: EntryRequestSubject = { ...trip, kind: "leave" };
const event: EntryRequestSubject = {
  subjectKind: "event",
  kind: "event",
  staffId: null,
  requestedBy: "user-1",
};

const requester: EntryRequestReader = { userId: "user-1", teacherId: "staff-1", role: "Viewer" };
const subject: EntryRequestReader = { userId: "user-2", teacherId: "staff-2", role: "Viewer" };
const colleague: EntryRequestReader = { userId: "user-3", teacherId: "staff-3", role: "Viewer" };
const editor: EntryRequestReader = { userId: "user-4", teacherId: "staff-4", role: "Editor" };
const admin: EntryRequestReader = { userId: "user-5", teacherId: null, role: "Admin" };

describe("canViewEntryRequest", () => {
  it("shows an ordinary request to its sender, Editors and Admins by default", () => {
    for (const r of [requester, editor, admin]) {
      expect(canViewEntryRequest(event, r, "requester_and_editors")).toBe(true);
      expect(canViewEntryRequest(trip, r, "requester_and_editors")).toBe(true);
    }
    expect(canViewEntryRequest(event, colleague, "requester_and_editors")).toBe(false);
    expect(canViewEntryRequest(trip, subject, "requester_and_editors")).toBe(false);
  });

  it("shows an ordinary request to every member when the school chose all staff", () => {
    expect(canViewEntryRequest(event, colleague, "all_staff")).toBe(true);
    expect(canViewEntryRequest(trip, subject, "all_staff")).toBe(true);
  });

  it("keeps a leave request with the Admin and the person under either setting", () => {
    for (const visibility of ["requester_and_editors", "all_staff"] as const) {
      expect(canViewEntryRequest(leave, requester, visibility)).toBe(true);
      expect(canViewEntryRequest(leave, subject, visibility)).toBe(true);
      expect(canViewEntryRequest(leave, admin, visibility)).toBe(true);
      expect(canViewEntryRequest(leave, editor, visibility)).toBe(false);
      expect(canViewEntryRequest(leave, colleague, visibility)).toBe(false);
    }
  });
});

describe("canDecideEntryRequest", () => {
  it("lets Editors and Admins decide, and only the Admin a leave", () => {
    expect(canDecideEntryRequest(event, editor)).toBe(true);
    expect(canDecideEntryRequest(trip, editor)).toBe(true);
    expect(canDecideEntryRequest(leave, editor)).toBe(false);
    expect(canDecideEntryRequest(leave, admin)).toBe(true);
    expect(canDecideEntryRequest(event, requester)).toBe(false);
    expect(isLeaveRequest(leave)).toBe(true);
    expect(isLeaveRequest(trip)).toBe(false);
  });
});

describe("canViewLeaveRequestPrivate", () => {
  it("keeps a leave's private contents from a sender who is not the person", () => {
    // The sender sees the request (above), but not what it says.
    expect(canViewLeaveRequestPrivate(leave, requester)).toBe(false);
    expect(canViewLeaveRequestPrivate(leave, editor)).toBe(false);
    expect(canViewLeaveRequestPrivate(leave, subject)).toBe(true);
    expect(canViewLeaveRequestPrivate(leave, admin)).toBe(true);
    // Nothing else has a private part.
    expect(canViewLeaveRequestPrivate(trip, colleague)).toBe(true);
    expect(canViewLeaveRequestPrivate(event, colleague)).toBe(true);
  });

  it("takes out the classification, the texts and the style", () => {
    const out = withoutLeavePrivateFields({
      staffId: "staff-2",
      kind: "leave",
      fromDate: "2027-06-11",
      subdivisionKey: "sick",
      purpose: "p",
      note: "通院のため",
      location: "病院",
      textColor: "red",
      bold: true,
      badgeId: "b",
    });
    expect(out).toEqual({ staffId: "staff-2", kind: "leave", fromDate: "2027-06-11" });
  });
});
