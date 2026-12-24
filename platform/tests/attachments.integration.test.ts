import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig, type AuthConfig } from "../src/auth/config.js";
import { signSessionToken } from "../src/auth/tokens.js";
import { createAbsenceStore, createAbsenceSubdivisionStore } from "../src/db/absences.js";
import { createAttachmentStore } from "../src/db/attachments.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDb, type Db } from "../src/db/client.js";
import { createEventStore } from "../src/db/events.js";
import { runMigrations } from "../src/db/migrate.js";
import { memberships, persons, productRoles, schools, staffMembers } from "../src/db/schema.js";

// File attachments (Issue #253): the decided rules over HTTP —
// who may attach / open / remove (論点4・5), the type and size
// limits (論点3), the counts on the read responses, the delete
// cascade and restore the undo stands on (論点2), and the
// serving dispositions (論点6). The school total cap is shrunk
// through the store's test hook so it can be reached with small
// files. Runs only when PLATFORM_DATABASE_URL is set.
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const B = "school-b";
const SECRET = "attachments-test-secret";
const EVENTS = "/platform/api/v1/calendar/events";
const ABSENCES = "/platform/api/v1/calendar/absences";
const ATTACHMENTS = "/platform/api/v1/calendar/attachments";
const NOVEMBER = "from=2026-11-01&to=2026-11-30";

function pdfOfSize(size: number): Buffer {
  const head = Buffer.from("%PDF-1.4\n%", "latin1");
  return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 0x61)]);
}

const PDF = pdfOfSize(64);
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
  Buffer.from("[Content_Types].xml", "latin1"),
  Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
  Buffer.from("word/document.xml", "latin1"),
]);

function dayEvent(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "行事",
    kind: "event",
    kindLabel: null,
    datePrecision: "day",
    startsOn: "2026-11-10",
    endsOn: null,
    time: { kind: "all_day" },
    locationId: null,
    locationText: null,
    description: null,
    certainty: "confirmed",
    visibility: "family",
    targets: [],
    impacts: [],
    assignees: [],
    ...overrides,
  };
}

function absenceInput(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    staffId: "staff-1",
    fromDate: "2026-11-10",
    toDate: "2026-11-10",
    time: { kind: "all_day" },
    kind: "business_trip",
    subdivisionKey: null,
    purpose: "県教研大会",
    note: null,
    location: null,
    certainty: "confirmed",
    ...overrides,
  };
}

describe.skipIf(!url)("attachments", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let config: AuthConfig;
  let server: Server;
  let baseUrl: string;

  function sessionCookie(personId: string, schoolId: string): string {
    const token = signSessionToken(config, {
      personId,
      schoolId,
      email: `${personId}@example.jp`,
    });
    return `platform_session=${encodeURIComponent(token)}`;
  }

  const adminA = () => sessionCookie("person-admin", A);
  const editorA = () => sessionCookie("person-editor", A);
  const teacher1A = () => sessionCookie("person-teacher1", A);
  const teacher2A = () => sessionCookie("person-teacher2", A);
  const editorB = () => sessionCookie("person-b", B);

  interface Json {
    id?: string;
    error?: string;
    code?: string;
    attachmentCount?: number;
    linkCount?: number;
    items?: Json[];
    [key: string]: unknown;
  }

  async function api(
    method: string,
    path: string,
    options: { cookie?: string; body?: unknown } = {},
  ): Promise<{ status: number; json: Json }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Json;
    return { status: res.status, json };
  }

  async function upload(
    cookie: string | undefined,
    path: string,
    fileName: string,
    data: Buffer,
  ): Promise<{ status: number; json: Json }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        ...(cookie ? { cookie } : {}),
        "content-type": "application/octet-stream",
        "x-file-name": encodeURIComponent(fileName),
      },
      body: data,
    });
    const json = (await res.json().catch(() => ({}))) as Json;
    return { status: res.status, json };
  }

  async function content(
    cookie: string,
    id: string,
    query = "",
  ): Promise<{ status: number; headers: Headers; body: Buffer }> {
    const res = await fetch(`${baseUrl}${ATTACHMENTS}/${id}/content${query}`, {
      headers: { cookie },
    });
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
  }

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created = createDb(url);
    db = created.db;
    queryClient = created.queryClient;
    await runMigrations(db);

    await db.insert(schools).values([
      { schoolId: A, slug: "school-a", name: "A校" },
      { schoolId: B, slug: "school-b", name: "B校" },
    ]);
    await db.insert(persons).values([
      { id: "person-admin", email: "admin@example.jp", displayName: "管理者" },
      { id: "person-editor", email: "editor@example.jp", displayName: "編集者" },
      { id: "person-teacher1", email: "teacher1@example.jp", displayName: "教員1" },
      { id: "person-teacher2", email: "teacher2@example.jp", displayName: "教員2" },
      { id: "person-b", email: "b@example.jp", displayName: "B校教員" },
    ]);
    const staff = (schoolId: string, id: string, name: string, sortOrder: number) => ({
      schoolId,
      id,
      name,
      shortName: name,
      sortOrder,
      revision: 1,
      updatedBy: "person-editor",
      updatedVia: "platform" as const,
    });
    await db
      .insert(staffMembers)
      .values([staff(A, "staff-1", "教員1", 1), staff(A, "staff-2", "教員2", 2)]);
    await db.insert(memberships).values([
      { id: "m-admin", schoolId: A, personId: "person-admin", status: "approved", teacherId: null },
      {
        id: "m-editor",
        schoolId: A,
        personId: "person-editor",
        status: "approved",
        teacherId: null,
      },
      {
        id: "m-teacher1",
        schoolId: A,
        personId: "person-teacher1",
        status: "approved",
        teacherId: "staff-1",
      },
      {
        id: "m-teacher2",
        schoolId: A,
        personId: "person-teacher2",
        status: "approved",
        teacherId: "staff-2",
      },
      { id: "m-b", schoolId: B, personId: "person-b", status: "approved", teacherId: null },
    ]);
    await db.insert(productRoles).values([
      { id: "r-admin", schoolId: A, membershipId: "m-admin", product: "schedule", role: "Admin" },
      {
        id: "r-editor",
        schoolId: A,
        membershipId: "m-editor",
        product: "schedule",
        role: "Editor",
      },
      { id: "r-t1", schoolId: A, membershipId: "m-teacher1", product: "schedule", role: "Viewer" },
      { id: "r-t2", schoolId: A, membershipId: "m-teacher2", product: "schedule", role: "Viewer" },
      { id: "r-b", schoolId: B, membershipId: "m-b", product: "schedule", role: "Editor" },
    ]);

    config = loadAuthConfig({ JWT_SECRET: SECRET });
    const authStore = createAuthStore(db);
    const eventStore = createEventStore(db);
    const absenceStore = createAbsenceStore(db);
    // The school total cap, shrunk for the cap test (論点3).
    const attachmentStore = createAttachmentStore(db, { maxBytesPerSchool: 2048 });
    const app = createApp({
      events: { config, authStore, eventStore, attachmentStore },
      absences: {
        config,
        authStore,
        absenceStore,
        subdivisionStore: createAbsenceSubdivisionStore(db),
        attachmentStore,
      },
      attachments: { config, authStore, eventStore, absenceStore, attachmentStore },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no server address");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.close();
    await queryClient.end();
  });

  it("attaches a PDF to an event and serves it back inline", async () => {
    const created = await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-1") });
    expect(created.status).toBe(201);

    const up = await upload(editorA(), `${EVENTS}/ev-1/attachments`, "お知らせ.pdf", PDF);
    expect(up.status).toBe(201);
    expect(up.json.fileName).toBe("お知らせ.pdf");
    expect(up.json.contentType).toBe("application/pdf");
    expect(up.json.sizeBytes).toBe(PDF.length);
    const id = up.json.id as string;

    // A viewer of the school may list and open it (論点4).
    const list = await api("GET", `${EVENTS}/ev-1/attachments`, { cookie: teacher1A() });
    expect(list.status).toBe(200);
    expect(list.json.items?.map((i) => i.id)).toEqual([id]);

    const got = await content(teacher2A(), id);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("application/pdf");
    expect(got.headers.get("content-disposition")).toMatch(/^inline/);
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(got.body.equals(PDF)).toBe(true);
  });

  it("refuses uploads from a viewer and reads without a session", async () => {
    const up = await upload(teacher1A(), `${EVENTS}/ev-1/attachments`, "追加.pdf", PDF);
    expect(up.status).toBe(403);
    const list = await api("GET", `${EVENTS}/ev-1/attachments`, {});
    expect(list.status).toBe(401);
  });

  it("refuses a bad type, a renamed file and an oversized file", async () => {
    const exe = await upload(
      editorA(),
      `${EVENTS}/ev-1/attachments`,
      "setup.exe",
      Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
    );
    expect(exe.status).toBe(400);
    expect(exe.json.code).toBe("bad_type");

    const renamed = await upload(editorA(), `${EVENTS}/ev-1/attachments`, "写真.png", PDF);
    expect(renamed.status).toBe(400);
    expect(renamed.json.code).toBe("bad_type");

    const big = await upload(
      editorA(),
      `${EVENTS}/ev-1/attachments`,
      "大きい.pdf",
      pdfOfSize(10 * 1024 * 1024 + 1),
    );
    expect(big.status).toBe(400);
    expect(big.json.code).toBe("too_large");
  });

  it("serves an office file as a download", async () => {
    const up = await upload(editorA(), `${EVENTS}/ev-1/attachments`, "配布資料.docx", DOCX);
    expect(up.status).toBe(201);
    const got = await content(editorA(), up.json.id as string);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(got.headers.get("content-disposition")).toContain(encodeURIComponent("配布資料.docx"));
  });

  it("carries the count on staff event reads only", async () => {
    const one = await api("GET", `${EVENTS}/ev-1`, { cookie: teacher1A() });
    expect(one.json.attachmentCount).toBe(2);

    const staffList = await api("GET", `${EVENTS}?${NOVEMBER}`, { cookie: teacher1A() });
    const staffItem = staffList.json.items?.find((i) => i.id === "ev-1");
    expect(staffItem?.attachmentCount).toBe(2);

    const familyList = await api("GET", `${EVENTS}?${NOVEMBER}&audience=family`, {
      cookie: teacher1A(),
    });
    const familyItem = familyList.json.items?.find((i) => i.id === "ev-1");
    expect(familyItem).toBeDefined();
    expect(familyItem?.attachmentCount).toBeUndefined();
  });

  // What the marks open (Issue #362): on a read exactly where
  // the counts are, and the bytes still behind the content
  // route's own check.
  it("hands a viewer the files the marks open, and serves them as downloads", async () => {
    const list = await api("GET", `${EVENTS}/ev-1/attachments`, { cookie: teacher1A() });
    const expected = (list.json.items ?? []).map((i) => ({
      id: i.id,
      kind: "file",
      name: i.fileName,
    }));
    expect(expected.map((i) => i.name)).toEqual(["お知らせ.pdf", "配布資料.docx"]);
    const one = await api("GET", `${EVENTS}/ev-1`, { cookie: teacher1A() });
    expect(one.json.attachmentItems).toEqual(expected);
    const staffList = await api("GET", `${EVENTS}?${NOVEMBER}`, { cookie: teacher1A() });
    expect(staffList.json.items?.find((i) => i.id === "ev-1")?.attachmentItems).toEqual(expected);
    for (const path of [
      `${EVENTS}?${NOVEMBER}&audience=family`,
      `${EVENTS}?${NOVEMBER}&audience=public`,
    ]) {
      const outward = await api("GET", path, { cookie: teacher1A() });
      expect(outward.status).toBe(200);
      expect(JSON.stringify(outward.json)).not.toMatch(/attachmentItems|お知らせ\.pdf/);
    }

    // The PDF opens inline from the detail screen, and downloads
    // from the mark: the same bytes, the same check.
    const id = expected[0]?.id as string;
    const got = await content(teacher1A(), id, "?download=1");
    expect(got.status).toBe(200);
    expect(got.headers.get("content-disposition")).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent("お知らせ.pdf")}`,
    );
    expect(got.body.equals(PDF)).toBe(true);
    expect((await content(editorB(), id, "?download=1")).status).toBe(404);
    expect((await content("", id, "?download=1")).status).toBe(401);
  });

  it("allows five files on one entry and no more", async () => {
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-2") });
    for (let i = 0; i < 5; i++) {
      const up = await upload(editorA(), `${EVENTS}/ev-2/attachments`, `資料${i}.pdf`, PDF);
      expect(up.status).toBe(201);
    }
    const sixth = await upload(editorA(), `${EVENTS}/ev-2/attachments`, "資料5.pdf", PDF);
    expect(sixth.status).toBe(400);
    expect(sixth.json.code).toBe("too_many");
  });

  it("removes one attachment and restores it (the undo's halves)", async () => {
    const list = await api("GET", `${EVENTS}/ev-2/attachments`, { cookie: editorA() });
    const target = (list.json.items ?? [])[0] as Json;

    const refused = await api("DELETE", `${ATTACHMENTS}/${target.id}`, { cookie: teacher1A() });
    expect(refused.status).toBe(403);

    const removed = await api("DELETE", `${ATTACHMENTS}/${target.id}`, { cookie: editorA() });
    expect(removed.status).toBe(200);
    const after = await api("GET", `${EVENTS}/ev-2/attachments`, { cookie: editorA() });
    expect(after.json.items?.length).toBe(4);
    const gone = await content(editorA(), target.id as string);
    expect(gone.status).toBe(404);

    const restored = await api("POST", `${ATTACHMENTS}/${target.id}/restore`, {
      cookie: editorA(),
    });
    expect(restored.status).toBe(200);
    const back = await api("GET", `${EVENTS}/ev-2/attachments`, { cookie: editorA() });
    expect(back.json.items?.length).toBe(5);
  });

  it("deleting the entry takes its attachments; standing it back up lets them return", async () => {
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-3") });
    const up = await upload(editorA(), `${EVENTS}/ev-3/attachments`, "要項.pdf", PDF);
    const attachmentId = up.json.id as string;

    const deleted = await api("DELETE", `${EVENTS}/ev-3`, {
      cookie: editorA(),
      body: { revision: 1 },
    });
    expect(deleted.status).toBe(204);

    const recreated = await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-3") });
    expect(recreated.status).toBe(201);
    const list = await api("GET", `${EVENTS}/ev-3/attachments`, { cookie: editorA() });
    expect(list.json.items).toEqual([]);

    const restored = await api("POST", `${ATTACHMENTS}/${attachmentId}/restore`, {
      cookie: editorA(),
    });
    expect(restored.status).toBe(200);
    const back = await api("GET", `${EVENTS}/ev-3/attachments`, { cookie: editorA() });
    expect(back.json.items?.map((i) => i.id)).toEqual([attachmentId]);
  });

  it("keeps another school out entirely", async () => {
    const list = await api("GET", `${EVENTS}/ev-1/attachments`, { cookie: editorB() });
    expect(list.status).toBe(404);
    const ev1 = await api("GET", `${EVENTS}/ev-1/attachments`, { cookie: editorA() });
    const first = (ev1.json.items ?? [])[0] as Json;
    const got = await content(editorB(), first.id as string);
    expect(got.status).toBe(404);
  });

  it("absence attachments follow the texts' rule", async () => {
    const trip = await api("POST", ABSENCES, { cookie: editorA(), body: absenceInput("abs-trip") });
    expect(trip.status).toBe(201);
    const tripUp = await upload(editorA(), `${ABSENCES}/abs-trip/attachments`, "要項.pdf", PDF);
    expect(tripUp.status).toBe(201);

    // A trip's texts are staff information: a colleague may list.
    const tripList = await api("GET", `${ABSENCES}/abs-trip/attachments`, { cookie: teacher2A() });
    expect(tripList.status).toBe(200);
    expect(tripList.json.items?.length).toBe(1);

    const leave = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-leave", { kind: "leave", purpose: null }),
    });
    expect(leave.status).toBe(201);
    const leaveUp = await upload(editorA(), `${ABSENCES}/abs-leave/attachments`, "届出.pdf", PDF);
    expect(leaveUp.status).toBe(201);
    const leaveAttachmentId = leaveUp.json.id as string;

    // A hidden leave: a colleague gets neither the list, nor the
    // file, nor even the count on the absence list (論点4).
    const hidden = await api("GET", `${ABSENCES}/abs-leave/attachments`, { cookie: teacher2A() });
    expect(hidden.status).toBe(404);
    const hiddenContent = await content(teacher2A(), leaveAttachmentId);
    expect(hiddenContent.status).toBe(404);
    expect((await content(teacher2A(), leaveAttachmentId, "?download=1")).status).toBe(404);
    const listForColleague = await api("GET", `${ABSENCES}?${NOVEMBER}`, { cookie: teacher2A() });
    expect(
      listForColleague.json.items?.find((i) => i.id === "abs-leave")?.attachmentCount,
    ).toBeUndefined();
    expect(listForColleague.json.items?.find((i) => i.id === "abs-trip")?.attachmentCount).toBe(1);

    // The person themself and an admin may list and open it.
    const own = await api("GET", `${ABSENCES}/abs-leave/attachments`, { cookie: teacher1A() });
    expect(own.status).toBe(200);
    const byAdmin = await api("GET", `${ABSENCES}/abs-leave/attachments`, { cookie: adminA() });
    expect(byAdmin.status).toBe(200);
    const ownContent = await content(teacher1A(), leaveAttachmentId);
    expect(ownContent.status).toBe(200);
    const listForSelf = await api("GET", `${ABSENCES}?${NOVEMBER}`, { cookie: teacher1A() });
    expect(listForSelf.json.items?.find((i) => i.id === "abs-leave")?.attachmentCount).toBe(1);
  });

  it("refuses uploads past the school's total", async () => {
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-cap") });
    const first = await upload(
      editorA(),
      `${EVENTS}/ev-cap/attachments`,
      "大1.pdf",
      pdfOfSize(1000),
    );
    expect(first.status).toBe(201);
    const second = await upload(
      editorA(),
      `${EVENTS}/ev-cap/attachments`,
      "大2.pdf",
      pdfOfSize(1000),
    );
    expect(second.status).toBe(400);
    expect(second.json.code).toBe("school_full");
  });

  it("judges the writer and the entry before taking an upload in", async () => {
    // No session: refused without the body being read for
    // anything (review, 直した方がよい点2).
    const noSession = await upload(undefined, `${EVENTS}/ev-1/attachments`, "追加.pdf", PDF);
    expect(noSession.status).toBe(401);
    const missing = await upload(editorA(), `${EVENTS}/ev-nope/attachments`, "追加.pdf", PDF);
    expect(missing.status).toBe(404);
  });

  it("moves a converted entry's files to its absence, and back", async () => {
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-move") });
    const up1 = await upload(editorA(), `${EVENTS}/ev-move/attachments`, "命令書.pdf", PDF);
    const up2 = await upload(editorA(), `${EVENTS}/ev-move/attachments`, "日程.pdf", PDF);
    expect(up1.status).toBe(201);
    expect(up2.status).toBe(201);
    const ids = [up1.json.id as string, up2.json.id as string];
    const trip = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-move"),
    });
    expect(trip.status).toBe(201);

    const move = (cookie: string | undefined, body: unknown) =>
      api("POST", `${ATTACHMENTS}/move`, { ...(cookie ? { cookie } : {}), body });

    // A viewer may not move files; a stranger id and a missing
    // target are refused before anything changes hands.
    const byViewer = await move(teacher1A(), {
      fromKind: "event",
      fromId: "ev-move",
      toKind: "absence",
      toId: "abs-move",
      ids,
    });
    expect(byViewer.status).toBe(403);
    const stranger = await move(editorA(), {
      fromKind: "event",
      fromId: "ev-move",
      toKind: "absence",
      toId: "abs-move",
      ids: ["att-nope"],
    });
    expect(stranger.status).toBe(404);
    const noTarget = await move(editorA(), {
      fromKind: "event",
      fromId: "ev-move",
      toKind: "absence",
      toId: "abs-nope",
      ids,
    });
    expect(noTarget.status).toBe(404);

    const moved = await move(editorA(), {
      fromKind: "event",
      fromId: "ev-move",
      toKind: "absence",
      toId: "abs-move",
      ids,
    });
    expect(moved.status).toBe(200);
    expect(moved.json.items?.map((i) => i.id).sort()).toEqual([...ids].sort());

    // Nothing stays on the event's side; the absence carries
    // both files, and their bytes still serve.
    const eventList = await api("GET", `${EVENTS}/ev-move/attachments`, { cookie: editorA() });
    expect(eventList.json.items).toEqual([]);
    const absenceList = await api("GET", `${ABSENCES}/abs-move/attachments`, {
      cookie: editorA(),
    });
    expect(absenceList.json.items?.length).toBe(2);
    const got = await content(editorA(), ids[0] as string);
    expect(got.status).toBe(200);
    expect(got.body.equals(PDF)).toBe(true);

    // The conversion's undo hands them back the same way.
    const back = await move(editorA(), {
      fromKind: "absence",
      fromId: "abs-move",
      toKind: "event",
      toId: "ev-move",
      ids,
    });
    expect(back.status).toBe(200);
    const home = await api("GET", `${EVENTS}/ev-move/attachments`, { cookie: editorA() });
    expect(home.json.items?.length).toBe(2);
  });

  it("hides a hidden leave's files from remove and restore too", async () => {
    const own = await api("GET", `${ABSENCES}/abs-leave/attachments`, { cookie: adminA() });
    const target = (own.json.items ?? [])[0] as Json;
    expect(target).toBeDefined();

    // The editor may not see this leave: removing its file
    // answers 404, as the list does (直した方がよい点4).
    const removeByEditor = await api("DELETE", `${ATTACHMENTS}/${target.id}`, {
      cookie: editorA(),
    });
    expect(removeByEditor.status).toBe(404);

    const removed = await api("DELETE", `${ATTACHMENTS}/${target.id}`, { cookie: adminA() });
    expect(removed.status).toBe(200);
    const restoreByEditor = await api("POST", `${ATTACHMENTS}/${target.id}/restore`, {
      cookie: editorA(),
    });
    expect(restoreByEditor.status).toBe(404);
    const restored = await api("POST", `${ATTACHMENTS}/${target.id}/restore`, {
      cookie: adminA(),
    });
    expect(restored.status).toBe(200);
  });

  it("does not restore a file whose entry is gone for good", async () => {
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-gone") });
    const up = await upload(editorA(), `${EVENTS}/ev-gone/attachments`, "要項.pdf", PDF);
    expect(up.status).toBe(201);
    const deleted = await api("DELETE", `${EVENTS}/ev-gone`, {
      cookie: editorA(),
      body: { revision: 1 },
    });
    expect(deleted.status).toBe(204);
    const restored = await api("POST", `${ATTACHMENTS}/${up.json.id}/restore`, {
      cookie: editorA(),
    });
    expect(restored.status).toBe(404);
  });

  it("counts a removed file against the school's total until the purge", async () => {
    // The cap stands at 2048 and the school already holds most
    // of it: one 200-byte file fits, and removing it frees
    // nothing — its bytes still occupy the database for the
    // undo window, so the next same-size file is refused
    // (直した方がよい点1).
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-total") });
    const first = await upload(
      editorA(),
      `${EVENTS}/ev-total/attachments`,
      "集計1.pdf",
      pdfOfSize(200),
    );
    expect(first.status).toBe(201);
    const removed = await api("DELETE", `${ATTACHMENTS}/${first.json.id}`, { cookie: editorA() });
    expect(removed.status).toBe(200);
    const second = await upload(
      editorA(),
      `${EVENTS}/ev-total/attachments`,
      "集計2.pdf",
      pdfOfSize(200),
    );
    expect(second.status).toBe(400);
    expect(second.json.code).toBe("school_full");
  });

  // Links (Issue #360): attachments of the kind "link", under
  // the files' own rules. The school's bytes are all but used up
  // by now, which must not stand in a link's way.
  const addLink = (cookie: string | undefined, path: string, body: unknown) =>
    api("POST", `${path}/links`, { ...(cookie ? { cookie } : {}), body });

  it("hangs links on an event, listed with the files and counted apart", async () => {
    await api("POST", EVENTS, { cookie: editorA(), body: dayEvent("ev-link") });
    const named = await addLink(editorA(), `${EVENTS}/ev-link`, {
      url: " https://example.jp/guide?a=1 ",
      name: " 実施要項 ",
    });
    expect(named.status).toBe(201);
    expect(named.json).toMatchObject({
      kind: "link",
      url: "https://example.jp/guide?a=1",
      fileName: "実施要項",
    });
    const bare = await addLink(editorA(), `${EVENTS}/ev-link`, { url: "http://example.jp/" });
    expect(bare.status).toBe(201);
    expect(bare.json).toMatchObject({ url: "http://example.jp/", fileName: "" });

    const list = await api("GET", `${EVENTS}/ev-link/attachments`, { cookie: teacher1A() });
    expect(list.json.items?.map((i) => [i.kind, i.url])).toEqual([
      ["link", "https://example.jp/guide?a=1"],
      ["link", "http://example.jp/"],
    ]);
    // A link has no bytes to serve.
    expect((await content(editorA(), named.json.id as string)).status).toBe(404);

    const one = await api("GET", `${EVENTS}/ev-link`, { cookie: teacher1A() });
    expect(one.json.linkCount).toBe(2);
    expect(one.json.attachmentItems).toEqual([
      { id: named.json.id, kind: "link", name: "実施要項", url: "https://example.jp/guide?a=1" },
      { id: bare.json.id, kind: "link", name: "", url: "http://example.jp/" },
    ]);
    expect(one.json.attachmentCount).toBeUndefined();
    const staff = await api("GET", `${EVENTS}?${NOVEMBER}`, { cookie: teacher1A() });
    expect(staff.json.items?.find((i) => i.id === "ev-link")?.linkCount).toBe(2);
    // An entry with files alone carries no link count.
    const files = staff.json.items?.find((i) => i.id === "ev-1");
    expect(files?.attachmentCount).toBe(2);
    expect(files?.linkCount).toBeUndefined();
    // Nothing off the staff side.
    const family = await api("GET", `${EVENTS}?${NOVEMBER}&audience=family`, {
      cookie: teacher1A(),
    });
    const familyItem = family.json.items?.find((i) => i.id === "ev-link");
    expect(familyItem).toBeDefined();
    expect(familyItem?.linkCount).toBeUndefined();
    expect(JSON.stringify(family.json)).not.toContain("example.jp/guide");
  });

  it("refuses a link that is not http(s), a viewer's, a stranger's and a missing entry's", async () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,x",
      "ftp://example.jp/",
      "example.jp",
      "",
      undefined,
    ]) {
      const res = await addLink(editorA(), `${EVENTS}/ev-link`, { url });
      expect(res.status).toBe(400);
      expect(res.json.code).toBe("bad_url");
    }
    const url = "https://example.jp/";
    const long = await addLink(editorA(), `${EVENTS}/ev-link`, { url, name: "あ".repeat(201) });
    expect(long.status).toBe(400);
    expect((await addLink(undefined, `${EVENTS}/ev-link`, { url })).status).toBe(401);
    expect((await addLink(teacher1A(), `${EVENTS}/ev-link`, { url })).status).toBe(403);
    expect((await addLink(editorB(), `${EVENTS}/ev-link`, { url })).status).toBe(404);
    expect((await addLink(editorA(), `${EVENTS}/ev-nope`, { url })).status).toBe(404);
  });

  it("limits links apart from the files", async () => {
    // ev-2 stands at its five files; ten links still fit.
    for (let i = 0; i < 10; i++) {
      const res = await addLink(editorA(), `${EVENTS}/ev-2`, { url: `https://example.jp/${i}` });
      expect(res.status).toBe(201);
    }
    const eleventh = await addLink(editorA(), `${EVENTS}/ev-2`, { url: "https://example.jp/x" });
    expect(eleventh.status).toBe(400);
    expect(eleventh.json.code).toBe("too_many");
    const one = await api("GET", `${EVENTS}/ev-2`, { cookie: editorA() });
    expect(one.json).toMatchObject({ attachmentCount: 5, linkCount: 10 });
  });

  it("removes, restores, moves and cascades a link as it does a file", async () => {
    const list = await api("GET", `${EVENTS}/ev-link/attachments`, { cookie: editorA() });
    const ids = (list.json.items ?? []).map((i) => i.id as string);
    const first = ids[0] as string;
    const live = async (path: string) =>
      ((await api("GET", `${path}/attachments`, { cookie: editorA() })).json.items ?? []).map(
        (i) => i.id,
      );

    const refused = await api("DELETE", `${ATTACHMENTS}/${first}`, { cookie: teacher1A() });
    expect(refused.status).toBe(403);
    await api("DELETE", `${ATTACHMENTS}/${first}`, { cookie: editorA() });
    expect(await live(`${EVENTS}/ev-link`)).toEqual([ids[1]]);
    const restored = await api("POST", `${ATTACHMENTS}/${first}/restore`, { cookie: editorA() });
    expect(restored.status).toBe(200);
    expect(restored.json.kind).toBe("link");

    await api("POST", ABSENCES, { cookie: editorA(), body: absenceInput("abs-link") });
    const moved = await api("POST", `${ATTACHMENTS}/move`, {
      cookie: editorA(),
      body: {
        fromKind: "event",
        fromId: "ev-link",
        toKind: "absence",
        toId: "abs-link",
        ids,
      },
    });
    expect(moved.status).toBe(200);
    expect(await live(`${EVENTS}/ev-link`)).toEqual([]);
    expect(await live(`${ABSENCES}/abs-link`)).toEqual(ids);

    const deleted = await api("DELETE", `${ABSENCES}/abs-link`, {
      cookie: editorA(),
      body: { revision: 1 },
    });
    expect(deleted.status).toBe(204);
    await api("POST", ABSENCES, { cookie: editorA(), body: absenceInput("abs-link") });
    expect(await live(`${ABSENCES}/abs-link`)).toEqual([]);
    const back = await api("POST", `${ATTACHMENTS}/${first}/restore`, { cookie: editorA() });
    expect(back.status).toBe(200);
    expect(await live(`${ABSENCES}/abs-link`)).toEqual([first]);
  });

  it("hides a hidden leave's links, count and all", async () => {
    const added = await addLink(adminA(), `${ABSENCES}/abs-leave`, { url: "https://example.jp/l" });
    expect(added.status).toBe(201);
    const list = await api("GET", `${ABSENCES}/abs-leave/attachments`, { cookie: teacher2A() });
    expect(list.status).toBe(404);
    const colleague = await api("GET", `${ABSENCES}?${NOVEMBER}`, { cookie: teacher2A() });
    const hidden = colleague.json.items?.find((i) => i.id === "abs-leave");
    expect(hidden).toBeDefined();
    expect(hidden?.linkCount).toBeUndefined();
    // Neither the URL nor the file's name rides on it (Issue #362).
    expect(hidden).not.toHaveProperty("attachmentItems");
    expect(JSON.stringify(colleague.json)).not.toMatch(/example\.jp\/l"|届出\.pdf/);
    const self = await api("GET", `${ABSENCES}?${NOVEMBER}`, { cookie: teacher1A() });
    const own = self.json.items?.find((i) => i.id === "abs-leave");
    expect(own?.linkCount).toBe(1);
    expect(own?.attachmentItems).toMatchObject([
      { kind: "file", name: "届出.pdf" },
      { kind: "link", url: "https://example.jp/l" },
    ]);
    const removal = await api("DELETE", `${ATTACHMENTS}/${added.json.id}`, { cookie: editorA() });
    expect(removal.status).toBe(404);
  });
});
