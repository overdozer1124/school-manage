import { describe, expect, it } from "vitest";
import { ApiError, type ScheduleApi } from "../src/api";
import { createUndoableApi, type UndoableApi } from "../src/undo";
import type { AttachmentData, BootstrapData, RangeData } from "../src/types";

// Attachments in the undo history (Issue #253 論点2, on Issue
// #224's machinery): an attach / detach made on the detail
// screen is a step of the screen's operation, and a delete's
// undo brings the files the delete took with the record back.
// The fake carries the platform's semantics — a detach and an
// entry delete only soft-delete a file, and a restore brings
// it back by id. Another person's change is simulated by
// calling the fake directly, behind the history's back.

type Rec = Record<string, unknown>;

const DATE = "2026-11-10";

function bootstrapFixture(): BootstrapData {
  return {
    itemDefinitions: [],
    masters: { staff: [{ id: "staff-1", name: "山田" }], grades: [], dayPatterns: [] },
  } as unknown as BootstrapData;
}

/** A complete event shape — every key of the platform's
 *  record — because only a complete snapshot can be created
 *  again by an undo (Issue #224 re-review, 必須4). */
const eventBody = (id: string, title: string): Rec => ({
  schoolId: "school-1",
  id,
  updatedBy: "user-1",
  updatedVia: "schedule",
  createdBy: "user-1",
  confirmedBy: "user-1",
  confirmedAt: "2026-11-01T00:00:00.000Z",
  title,
  kind: "event",
  kindLabel: null,
  datePrecision: "day",
  startsOn: DATE,
  endsOn: DATE,
  time: { kind: "all_day" },
  locationId: null,
  locationText: null,
  purpose: null,
  description: null,
  certainty: "confirmed",
  visibility: "staff_only",
  targets: [],
  impacts: [],
  assignees: [],
  textColor: null,
  bold: false,
  badgeId: null,
});

/** A complete absence shape, for the same reason as the
 *  event's: a conversion's redo stands the absence back up
 *  from its snapshot. */
const absenceBody = (id: string, staffId: string): Rec => ({
  schoolId: "school-1",
  id,
  updatedBy: "user-1",
  updatedVia: "schedule",
  createdBy: "user-1",
  confirmedBy: "user-1",
  confirmedAt: "2026-11-01T00:00:00.000Z",
  staffId,
  fromDate: DATE,
  toDate: DATE,
  time: { kind: "all_day" },
  kind: "business_trip",
  certainty: "confirmed",
  roleId: null,
  groupId: null,
  purpose: "出張",
  note: null,
  location: null,
  subdivisionKey: null,
  textColor: null,
  bold: false,
  badgeId: null,
});

interface FakeAttachment {
  meta: AttachmentData;
  deleted: boolean;
}

class FakeApi {
  events = new Map<string, Rec>();
  absences = new Map<string, Rec>();
  attachments = new Map<string, FakeAttachment>();
  /** Stands in for an absence the reader may not see (a
   *  colleague's hidden leave): the platform refuses to move
   *  its files with a 404 that hides its existence. */
  refuseAbsenceMoves = false;
  private seq = 0;

  liveFor(ownerId: string): AttachmentData[] {
    return [...this.attachments.values()]
      .filter((a) => !a.deleted && a.meta.ownerId === ownerId)
      .map((a) => a.meta);
  }

  api: ScheduleApi = {
    getRange: async () => this.range(),
    createEvent: async (input: Parameters<ScheduleApi["createEvent"]>[0]) => {
      const record: Rec = { ...input.event, revision: 1 };
      this.events.set(input.event["id"] as string, record);
      return { record, values: [] };
    },
    createAbsence: async (input: Parameters<ScheduleApi["createAbsence"]>[0]) => {
      const record: Rec = { ...input.absence, revision: 1 };
      this.absences.set(input.absence["id"] as string, record);
      return { record, values: [] };
    },
    deleteAbsence: async (input: Parameters<ScheduleApi["deleteAbsence"]>[0]) => {
      const existing = this.absences.get(input.id);
      if (!existing) throw new Error(`not found: ${input.id}`);
      if (existing["revision"] !== input.revision) throw new ApiError(409, "revision conflict");
      this.absences.delete(input.id);
      // The platform takes the entry's attachments with it,
      // as with an event's delete.
      for (const a of this.attachments.values()) {
        if (a.meta.ownerId === input.id) a.deleted = true;
      }
      return { deleted: true as const };
    },
    updateEvent: async (input: Parameters<ScheduleApi["updateEvent"]>[0]) => {
      const existing = this.events.get(input.id);
      if (!existing) throw new Error(`not found: ${input.id}`);
      if (existing["revision"] !== input.revision) throw new ApiError(409, "revision conflict");
      const record = { ...input.event, id: input.id, revision: input.revision + 1 };
      this.events.set(input.id, record);
      return { record, values: null };
    },
    deleteEvent: async (input: Parameters<ScheduleApi["deleteEvent"]>[0]) => {
      const existing = this.events.get(input.id);
      if (!existing) throw new Error(`not found: ${input.id}`);
      if (existing["revision"] !== input.revision) throw new ApiError(409, "revision conflict");
      this.events.delete(input.id);
      // The platform takes the entry's attachments with it
      // (soft-deleted, Issue #253 論点2).
      for (const a of this.attachments.values()) {
        if (a.meta.ownerId === input.id) a.deleted = true;
      }
      return { deleted: true as const };
    },
    getEventValues: async () => [],
    setEventValues: async () => ({}),
    listAttachments: async (input: { subjectKind: "event" | "absence"; subjectId: string }) =>
      this.liveFor(input.subjectId),
    uploadAttachment: async (input: {
      subjectKind: "event" | "absence";
      subjectId: string;
      file: File;
    }) => {
      const meta: AttachmentData = {
        id: `att-${++this.seq}`,
        ownerKind: input.subjectKind,
        ownerId: input.subjectId,
        fileName: input.file.name,
        contentType: "application/pdf",
        sizeBytes: input.file.size,
        createdBy: "user-1",
        createdAt: "2026-11-10T00:00:00.000Z",
      };
      this.attachments.set(meta.id, { meta, deleted: false });
      return meta;
    },
    addAttachmentLink: async (input: {
      subjectKind: "event" | "absence";
      subjectId: string;
      url: string;
      name: string;
    }) => {
      const meta: AttachmentData = {
        id: `att-${++this.seq}`,
        ownerKind: input.subjectKind,
        ownerId: input.subjectId,
        kind: "link",
        url: input.url,
        fileName: input.name,
        contentType: "",
        sizeBytes: 0,
        createdBy: "user-1",
        createdAt: "2026-11-10T00:00:00.000Z",
      };
      this.attachments.set(meta.id, { meta, deleted: false });
      return meta;
    },
    removeAttachment: async (input: { id: string }) => {
      const found = this.attachments.get(input.id);
      if (!found || found.deleted) throw new ApiError(404, "見つかりません");
      found.deleted = true;
      return { deleted: true as const };
    },
    restoreAttachment: async (input: { id: string }) => {
      const found = this.attachments.get(input.id);
      if (!found || !found.deleted) throw new ApiError(404, "見つかりません");
      found.deleted = false;
      return found.meta;
    },
    moveAttachments: async (input: {
      fromKind: "event" | "absence";
      fromId: string;
      toKind: "event" | "absence";
      toId: string;
      ids: string[];
    }) => {
      if (this.refuseAbsenceMoves && input.fromKind === "absence") {
        throw new ApiError(404, "見つかりません");
      }
      const moved: AttachmentData[] = [];
      for (const id of input.ids) {
        const found = this.attachments.get(id);
        if (
          !found ||
          found.deleted ||
          found.meta.ownerKind !== input.fromKind ||
          found.meta.ownerId !== input.fromId
        ) {
          throw new ApiError(404, "見つかりません");
        }
        found.meta = { ...found.meta, ownerKind: input.toKind, ownerId: input.toId };
        moved.push(found.meta);
      }
      return moved;
    },
    attachmentContentUrl: (id: string) => `fake:///${id}`,
  } as unknown as ScheduleApi;

  range(): RangeData {
    return {
      view: { id: "view-1" },
      from: "2026-11-01",
      to: "2026-11-30",
      days: [
        {
          date: DATE,
          day: {},
          holidays: [],
          // The staff read's shape: the live attachment count
          // rides on the record (Issue #253).
          events: [...this.events.values()].map((record) => {
            const live = this.liveFor(record["id"] as string);
            const links = live.filter((a) => a.kind === "link").length;
            const count = live.length - links;
            return {
              ...record,
              ...(count > 0 ? { attachmentCount: count } : {}),
              ...(links > 0 ? { linkCount: links } : {}),
            };
          }),
          absences: [],
          entryOrder: [],
          dailyValues: [],
          dutyAssignments: [],
        },
      ],
      undecided: [],
      eventValues: [],
      conflicts: [],
      monthNotes: [],
    } as unknown as RangeData;
  }
}

function setup(): { fake: FakeApi; undoable: UndoableApi } {
  const fake = new FakeApi();
  const undoable = createUndoableApi(fake.api, {
    getBootstrap: () => bootstrapFixture(),
    notify: () => {},
  });
  return { fake, undoable };
}

const pdf = (name: string): File => new File(["%PDF-1.4\n"], name, { type: "application/pdf" });

describe("attachments in the undo history (Issue #253)", () => {
  it("undoes an attach and redoes it", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "行事"), revision: 1 });

    await undoable.api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-1",
      file: pdf("お知らせ.pdf"),
    });
    expect(fake.liveFor("ev-1")).toHaveLength(1);
    expect(undoable.canUndo()).toBe(true);
    expect(undoable.undoLabel()).toBe("『お知らせ.pdf』の添付");

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.liveFor("ev-1")).toHaveLength(0);

    const redone = await undoable.redo();
    expect(redone.kind).toBe("done");
    expect(fake.liveFor("ev-1")).toHaveLength(1);
  });

  it("undoes a detach by restoring the file", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "行事"), revision: 1 });
    const created = await fake.api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-1",
      file: pdf("要項.pdf"),
    });

    await undoable.api.removeAttachment?.({ id: created?.id as string });
    expect(fake.liveFor("ev-1")).toHaveLength(0);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.liveFor("ev-1")).toHaveLength(1);
  });

  it("undoing an entry's delete brings its attachments back", async () => {
    const { fake, undoable } = setup();
    await undoable.api.createEvent({ event: eventBody("ev-1", "行事") });
    undoable.flushPending();
    await fake.api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-1",
      file: pdf("要項.pdf"),
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    await undoable.api.deleteEvent({ id: "ev-1", revision: 1 });
    expect(fake.events.has("ev-1")).toBe(false);
    expect(fake.liveFor("ev-1")).toHaveLength(0);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(true);
    expect(fake.liveFor("ev-1")).toHaveLength(1);
  });

  it("a conversion hands the files to the absence, and its undo hands them back", async () => {
    const { fake, undoable } = setup();
    await undoable.api.createEvent({ event: eventBody("ev-1", "仮の出張") });
    undoable.flushPending();
    await fake.api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-1",
      file: pdf("出張命令書.pdf"),
    });
    expect(fake.liveFor("ev-1")).toHaveLength(1);

    // The conversion as the detail screen drives it (Issue
    // #253 必須4): register the absence, hand the files over,
    // then take the provisional event away — one operation,
    // inside the modal's session as the screen runs it.
    undoable.beginOperation();
    await undoable.api.createAbsence({ absence: absenceBody("ab-1", "staff-1") });
    const items = (await undoable.api.listAttachments?.({
      subjectKind: "event",
      subjectId: "ev-1",
    })) as AttachmentData[];
    await undoable.api.moveAttachments?.({
      fromKind: "event",
      fromId: "ev-1",
      toKind: "absence",
      toId: "ab-1",
      ids: items.map((item) => item.id),
    });
    await undoable.api.deleteEvent({ id: "ev-1", revision: 1 });
    undoable.endOperation();

    // Nothing is left on the event's side; the absence carries
    // the file, live.
    expect(fake.events.has("ev-1")).toBe(false);
    expect(fake.liveFor("ev-1")).toHaveLength(0);
    expect(fake.absences.has("ab-1")).toBe(true);
    expect(fake.liveFor("ab-1")).toHaveLength(1);
    expect(fake.liveFor("ab-1")[0]?.fileName).toBe("出張命令書.pdf");

    // Undoing the conversion stands the event back up with its
    // file, and the absence goes away.
    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(true);
    expect(fake.liveFor("ev-1")).toHaveLength(1);
    expect(fake.absences.has("ab-1")).toBe(false);
    expect(fake.liveFor("ab-1")).toHaveLength(0);

    // And the redo converts again, files and all.
    const redone = await undoable.redo();
    expect(redone.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(false);
    expect(fake.liveFor("ev-1")).toHaveLength(0);
    expect(fake.absences.has("ab-1")).toBe(true);
    expect(fake.liveFor("ab-1")).toHaveLength(1);
  });

  it("undoing a conversion into an absence the reader may not see says the files cannot move back", async () => {
    const { fake, undoable } = setup();
    await undoable.api.createEvent({ event: eventBody("ev-1", "仮の休暇") });
    undoable.flushPending();
    await fake.api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-1",
      file: pdf("命令書.pdf"),
    });

    undoable.beginOperation();
    await undoable.api.createAbsence({ absence: absenceBody("ab-1", "staff-1") });
    const items = (await undoable.api.listAttachments?.({
      subjectKind: "event",
      subjectId: "ev-1",
    })) as AttachmentData[];
    await undoable.api.moveAttachments?.({
      fromKind: "event",
      fromId: "ev-1",
      toKind: "absence",
      toId: "ab-1",
      ids: items.map((item) => item.id),
    });
    await undoable.api.deleteEvent({ id: "ev-1", revision: 1 });
    undoable.endOperation();
    expect(fake.liveFor("ab-1")).toHaveLength(1);

    // The absence is a colleague's hidden leave for this
    // reader: the platform will not move its files, and
    // answers 404 so nothing about it shows (Issue #253
    // 再レビュー; ODN 2026-12-18 (a) — the behaviour stands,
    // but the reader is told the undo cannot be done, not
    // that someone else changed the entry).
    fake.refuseAbsenceMoves = true;
    const undone = await undoable.undo();
    expect(undone.kind).toBe("failed");
    if (undone.kind === "failed") {
      expect(undone.message).toContain("添付ファイル");
    }
    // Nothing moved and nothing half-restored: the converted
    // shape stands exactly as the conversion left it.
    expect(fake.events.has("ev-1")).toBe(false);
    expect(fake.absences.has("ab-1")).toBe(true);
    expect(fake.liveFor("ab-1")).toHaveLength(1);
  });

  it("an attachment count on a re-read is not a change of the record", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "行事"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: eventBody("ev-1", "行事（変更）"),
    });
    undoable.flushPending();

    // A file is attached behind the history's back and the
    // range is read again: the record the screen now holds
    // carries a count the step's snapshot does not. The undo
    // must still land — the count is bookkeeping, not content.
    await fake.api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-1",
      file: pdf("要項.pdf"),
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.get("ev-1")).toMatchObject({ title: "行事" });
    expect(fake.liveFor("ev-1")).toHaveLength(1);
  });

  it("undoes and redoes a link's add and removal (Issue #360)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "行事"), revision: 1 });
    const link = { subjectKind: "event" as const, subjectId: "ev-1", url: "https://example.jp/" };

    const created = await undoable.api.addAttachmentLink?.({ ...link, name: "" });
    expect(undoable.undoLabel()).toBe("リンク『https://example.jp/』の追加");
    expect((await undoable.undo()).kind).toBe("done");
    expect(fake.liveFor("ev-1")).toHaveLength(0);
    expect((await undoable.redo()).kind).toBe("done");
    expect(fake.liveFor("ev-1")).toHaveLength(1);
    undoable.flushPending();

    await undoable.api.removeAttachment?.({ id: created?.id as string, kind: "link" });
    expect(undoable.undoLabel()).toBe("リンクの取り外し");
    expect(fake.liveFor("ev-1")).toHaveLength(0);
    expect((await undoable.undo()).kind).toBe("done");
    expect(fake.liveFor("ev-1")[0]?.url).toBe("https://example.jp/");
  });

  it("a link count on a re-read is not a change of the record (Issue #360)", async () => {
    const { fake, undoable } = setup();
    const range = { from: "2026-11-01", to: "2026-11-30", viewId: "view-1" };
    fake.events.set("ev-1", { ...eventBody("ev-1", "行事"), revision: 1 });
    await undoable.api.getRange(range);
    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: eventBody("ev-1", "行事（変更）"),
    });
    undoable.flushPending();
    await fake.api.addAttachmentLink?.({
      subjectKind: "event",
      subjectId: "ev-1",
      url: "https://example.jp/",
      name: "要項",
    });
    await undoable.api.getRange(range);
    expect((await undoable.undo()).kind).toBe("done");
    expect(fake.events.get("ev-1")).toMatchObject({ title: "行事" });
  });
});
