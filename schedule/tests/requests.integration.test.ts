import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuthAccessError, type AuthContext, type Role } from "@school-manage/platform-client";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDefinitionActions } from "../src/definitions/actions.js";
import { createEventActions } from "../src/events/actions.js";
import { createPlatformApiClient, PlatformRelayError } from "../src/platformClient.js";
import { createRequestActions } from "../src/requests/actions.js";

// The staff's requests (Issue #266). A Viewer sends a request; it
// is stored on the schedule side and nothing reaches the platform.
// An Editor or Admin approves it — the approval makes the entry on
// the (fake) platform under the approver's own cookie — or rejects
// it with a reason. Who sees a request follows the school's
// setting and the leave privacy rule, and who decides follows
// request.decide, narrowed to the Admin for a leave.
const url = process.env.SCHEDULE_DATABASE_URL;

const EDITOR_COOKIE = "platform_session=editor";
const VIEWER_COOKIE = "platform_session=viewer";
const EVENTS = "/platform/api/v1/calendar/events";
const ABSENCES = "/platform/api/v1/calendar/absences";

interface FakeCall {
  method: string;
  path: string;
  cookie: string | undefined;
  body: Record<string, unknown> | null;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A small in-memory platform: creates, reads, deletes and the
 *  range lists, refusing every write from the Viewer's cookie the
 *  way the real platform refuses a non-writer's event. */
class FakePlatform {
  calls: FakeCall[] = [];
  refuseNextPost = false;
  events = new Map<string, Record<string, unknown>>();
  absences = new Map<string, Record<string, unknown>>();

  writes(): FakeCall[] {
    return this.calls.filter((c) => c.method !== "GET");
  }

  fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const full = String(input).replace("http://platform.test", "");
    const [path, query] = full.split("?") as [string, string | undefined];
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const cookie = new Headers(init?.headers).get("cookie") ?? undefined;
    this.calls.push({ method, path, cookie, body });
    for (const [base, store] of [
      [EVENTS, this.events],
      [ABSENCES, this.absences],
    ] as const) {
      if (path === base && method === "GET") {
        void query;
        return Promise.resolve(jsonResponse(200, { items: [...store.values()] }));
      }
      if (path === base && method === "POST") {
        if (cookie === VIEWER_COOKIE || this.refuseNextPost) {
          this.refuseNextPost = false;
          return Promise.resolve(jsonResponse(403, { error: "権限がありません" }));
        }
        const record: Record<string, unknown> = { ...(body ?? {}), revision: 1 };
        store.set(record.id as string, record);
        return Promise.resolve(jsonResponse(201, record));
      }
      if (path.startsWith(`${base}/`)) {
        const id = decodeURIComponent(path.slice(base.length + 1));
        const record = store.get(id);
        if (!record) return Promise.resolve(jsonResponse(404, { error: "見つかりません" }));
        if (method === "GET") return Promise.resolve(jsonResponse(200, record));
        if (method === "DELETE") {
          if (cookie === VIEWER_COOKIE) {
            return Promise.resolve(jsonResponse(403, { error: "権限がありません" }));
          }
          store.delete(id);
          return Promise.resolve(new Response(null, { status: 204 }));
        }
      }
    }
    return Promise.resolve(jsonResponse(404, { error: "見つかりません" }));
  };
}

const A = "school-a";

function person(
  userId: string,
  role: Role,
  teacherId: string | null,
  schoolId: string = A,
): AuthContext {
  return {
    userId,
    schoolId,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId,
    schoolType: null,
  };
}

const viewer = person("user-viewer", "Viewer", "staff-viewer");
const colleague = person("user-colleague", "Viewer", "staff-colleague");
const leaveSubject = person("user-subject", "Viewer", "staff-subject");
const editor = person("user-editor", "Editor", "staff-editor");
const admin = person("user-admin", "Admin", null);

const eventRecord = (title = "学年集会") => ({
  id: "draft-1",
  title,
  kind: "event",
  kindLabel: null,
  datePrecision: "day",
  startsOn: "2027-06-10",
  endsOn: "2027-06-10",
  time: null,
  locationId: null,
  locationText: "体育館",
  purpose: null,
  description: null,
  // A request may not choose a style or a badge: these are
  // dropped when it is sent (論点3付随).
  textColor: "red",
  bold: true,
  badgeId: "badge-x",
  certainty: "tentative",
  visibility: "staff_only",
  targets: [],
  impacts: [],
  assignees: [],
});

const absenceRecord = (kind: "business_trip" | "leave", staffId: string) => ({
  id: "draft-2",
  staffId,
  fromDate: "2027-06-11",
  toDate: "2027-06-12",
  time: { kind: "all_day" },
  kind,
  certainty: "tentative",
  purpose: kind === "leave" ? null : "研修会",
  note: kind === "leave" ? "通院のため" : null,
  location: null,
  subdivisionKey: kind === "leave" ? "sick" : null,
});

function statusOf(error: unknown): number | undefined {
  if (error instanceof AuthAccessError) return error.status;
  if (error instanceof PlatformRelayError) return error.status;
  return undefined;
}

describe.skipIf(!url)("staff requests and their approval", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let fake: FakePlatform;
  let actions: ReturnType<typeof createRequestActions>;
  let defs: ReturnType<typeof createDefinitionActions>;
  let eventActions: ReturnType<typeof createEventActions>;

  beforeAll(async () => {
    const adminClient = postgres(url as string, { max: 1 });
    await adminClient.unsafe("drop schema public cascade");
    await adminClient.unsafe("create schema public");
    await adminClient.unsafe("drop schema if exists drizzle cascade");
    await adminClient.end();
    const created = createDb(url);
    db = created.db;
    queryClient = created.queryClient;
    await runMigrations(db);
    defs = createDefinitionActions(db);
    await defs.upsertItemDefinition.run(admin, {
      id: "item-bring",
      key: "bring",
      name: "持ち物",
      valueType: "text",
      granularity: "day",
      defaultVisibility: "staff_only",
    });
  });

  beforeEach(async () => {
    await queryClient.unsafe("delete from entry_requests");
    await queryClient.unsafe("delete from event_values");
    fake = new FakePlatform();
    const client = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: fake.fetch,
    });
    actions = createRequestActions(db, client);
    eventActions = createEventActions(db, client);
    await defs.saveSettings.run(admin, {
      inputOpener: "popover",
      requestVisibility: "requester_and_editors",
    });
  });

  afterAll(async () => {
    await queryClient.end();
  });

  const submitEvent = (by: AuthContext = viewer, title?: string) =>
    actions.submitRequest.run(by, {
      cookie: VIEWER_COOKIE,
      subjectKind: "event",
      templateKey: "event",
      record: eventRecord(title),
      values: [{ itemDefinitionId: "item-bring", value: "上履き" }],
      memo: "学年で相談済みです",
    });

  const submitAbsence = (kind: "business_trip" | "leave", staffId: string) =>
    actions.submitRequest.run(viewer, {
      cookie: VIEWER_COOKIE,
      subjectKind: "absence",
      record: absenceRecord(kind, staffId),
    });

  it("stores a Viewer's request without touching the platform", async () => {
    const sent = await submitEvent();
    expect(sent.status).toBe("pending");
    expect(sent.mine).toBe(true);
    expect(sent.canDecide).toBe(false);
    expect(sent.memo).toBe("学年で相談済みです");
    expect(sent.fromDate).toBe("2027-06-10");
    // No style, no badge, and the entry it asks for is settled.
    expect(sent.record).toMatchObject({
      title: "学年集会",
      textColor: null,
      bold: false,
      badgeId: null,
      certainty: "confirmed",
    });
    expect(sent.record).not.toHaveProperty("schoolId");
    expect(fake.writes()).toHaveLength(0);
  });

  it("refuses a request whose record the platform could never take", async () => {
    const error = await actions.submitRequest
      .run(viewer, {
        cookie: VIEWER_COOKIE,
        subjectKind: "event",
        record: { ...eventRecord(), title: "" },
      })
      .catch((e: unknown) => e);
    expect((error as Error).name).toBe("ZodError");
  });

  it("refuses a Viewer's approval and rejection (request.decide)", async () => {
    const sent = await submitEvent();
    for (const call of [
      () =>
        actions.approveRequest.run(viewer, {
          cookie: VIEWER_COOKIE,
          id: sent.id,
          revision: sent.revision,
        }),
      () =>
        actions.rejectRequest.run(viewer, {
          cookie: VIEWER_COOKIE,
          id: sent.id,
          revision: sent.revision,
        }),
      () =>
        actions.revertRequestDecision.run(viewer, {
          cookie: VIEWER_COOKIE,
          id: sent.id,
          revision: sent.revision,
        }),
    ]) {
      expect(statusOf(await call().catch((e: unknown) => e))).toBe(403);
    }
    expect(fake.writes()).toHaveLength(0);
  });

  it("makes the entry under the approver's cookie when an Editor approves", async () => {
    const sent = await submitEvent();
    const result = await actions.approveRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: sent.id,
      revision: sent.revision,
    });
    expect(result.request.status).toBe("approved");
    expect(result.request.decidedBy).toBe("user-editor");
    const posts = fake.writes();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ method: "POST", path: EVENTS, cookie: EDITOR_COOKIE });
    expect(posts[0]?.body?.title).toBe("学年集会");
    expect(posts[0]?.body?.id).toBe(result.request.createdSubjectId);
    // The additional items ride with the approval.
    const values = await eventActions.getEventValues.run(editor, {
      cookie: EDITOR_COOKIE,
      subjectKind: "event",
      subjectId: result.request.createdSubjectId as string,
    });
    expect(values.map((v) => v.valueText)).toEqual(["上履き"]);
  });

  it("approves the request as the decider corrected it", async () => {
    const sent = await submitEvent();
    await actions.approveRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: sent.id,
      revision: sent.revision,
      record: { ...sent.record, title: "学年集会（2年）" },
      values: [],
    });
    expect(fake.writes()[0]?.body?.title).toBe("学年集会（2年）");
    const mine = await actions.getMyRequests.run(viewer, { cookie: VIEWER_COOKIE });
    expect(mine.items[0]?.record["title"]).toBe("学年集会（2年）");
  });

  it("lets only one of two deciders approve the same request", async () => {
    const sent = await submitEvent();
    await actions.approveRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: sent.id,
      revision: sent.revision,
    });
    const second = await actions.approveRequest
      .run(admin, { cookie: EDITOR_COOKIE, id: sent.id, revision: sent.revision })
      .catch((e: unknown) => e);
    expect(statusOf(second)).toBe(409);
    expect(fake.writes()).toHaveLength(1);
  });

  it("puts the request back to pending when the platform refuses the entry", async () => {
    const sent = await submitEvent();
    fake.refuseNextPost = true;
    const error = await actions.approveRequest
      .run(editor, { cookie: EDITOR_COOKIE, id: sent.id, revision: sent.revision })
      .catch((e: unknown) => e);
    expect(statusOf(error)).toBe(403);
    const list = await actions.getRequests.run(editor, { cookie: EDITOR_COOKIE });
    expect(list.items[0]?.status).toBe("pending");
    expect(list.items[0]?.createdSubjectId).toBeNull();
  });

  it("rejects with a reason the sender can read", async () => {
    const sent = await submitEvent();
    await actions.rejectRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: sent.id,
      revision: sent.revision,
      reason: "同じ日に別の行事があります",
    });
    const mine = await actions.getMyRequests.run(viewer, { cookie: VIEWER_COOKIE });
    expect(mine.items[0]).toMatchObject({
      status: "rejected",
      rejectReason: "同じ日に別の行事があります",
    });
    expect(fake.writes()).toHaveLength(0);
  });

  it("undoes an approval: the entry goes and the request waits again", async () => {
    const sent = await submitEvent();
    const { request } = await actions.approveRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: sent.id,
      revision: sent.revision,
    });
    expect(fake.events.size).toBe(1);
    const back = await actions.revertRequestDecision.run(editor, {
      cookie: EDITOR_COOKIE,
      id: request.id,
      revision: request.revision,
    });
    expect(back.status).toBe("pending");
    expect(fake.events.size).toBe(0);
    // Approved again, it makes a fresh record.
    const again = await actions.approveRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: back.id,
      revision: back.revision,
    });
    expect(again.request.createdSubjectId).not.toBe(request.createdSubjectId);
    expect(fake.events.size).toBe(1);
  });

  it("lets the sender take back only their own waiting request", async () => {
    const sent = await submitEvent();
    const other = await actions.withdrawRequest
      .run(colleague, { cookie: VIEWER_COOKIE, id: sent.id })
      .catch((e: unknown) => e);
    expect(statusOf(other)).toBe(409);
    await actions.withdrawRequest.run(viewer, { cookie: VIEWER_COOKIE, id: sent.id });
    const mine = await actions.getMyRequests.run(viewer, { cookie: VIEWER_COOKIE });
    expect(mine.items).toHaveLength(0);
  });

  it("accepts a request for someone else's trip, and an Editor approves it", async () => {
    const sent = await submitAbsence("business_trip", "staff-colleague");
    expect(sent.staffId).toBe("staff-colleague");
    const { request } = await actions.approveRequest.run(editor, {
      cookie: EDITOR_COOKIE,
      id: sent.id,
      revision: sent.revision,
    });
    expect(fake.writes()[0]).toMatchObject({ method: "POST", path: ABSENCES });
    expect(fake.absences.get(request.createdSubjectId as string)?.staffId).toBe("staff-colleague");
  });

  describe("leave requests", () => {
    it("are the Admin's alone to decide; an Editor gets only the count", async () => {
      const sent = await submitAbsence("leave", "staff-subject");
      const editorList = await actions.getRequests.run(editor, { cookie: EDITOR_COOKIE });
      expect(editorList.items).toHaveLength(0);
      expect(editorList.hiddenLeaveCount).toBe(1);
      for (const call of [
        () =>
          actions.approveRequest.run(editor, {
            cookie: EDITOR_COOKIE,
            id: sent.id,
            revision: sent.revision,
          }),
        () =>
          actions.rejectRequest.run(editor, {
            cookie: EDITOR_COOKIE,
            id: sent.id,
            revision: sent.revision,
          }),
      ]) {
        // The Editor may not see it, so it reads as not there.
        expect(statusOf(await call().catch((e: unknown) => e))).toBe(404);
      }
      const adminList = await actions.getRequests.run(admin, { cookie: EDITOR_COOKIE });
      expect(adminList.items).toHaveLength(1);
      expect(adminList.items[0]?.canDecide).toBe(true);
      expect(adminList.items[0]?.record["note"]).toBe("通院のため");
      expect(adminList.hiddenLeaveCount).toBe(0);
      await actions.approveRequest.run(admin, {
        cookie: EDITOR_COOKIE,
        id: sent.id,
        revision: sent.revision,
      });
      expect(fake.writes()).toHaveLength(1);
    });

    it("show their contents to the sender, the person and the Admin, under either setting", async () => {
      await submitAbsence("leave", "staff-subject");
      for (const visibility of ["requester_and_editors", "all_staff"] as const) {
        await defs.saveSettings.run(admin, {
          inputOpener: "popover",
          requestVisibility: visibility,
        });
        const seen = async (reader: AuthContext) =>
          (await actions.getRequests.run(reader, { cookie: VIEWER_COOKIE })).items.length;
        expect(await seen(viewer)).toBe(1);
        expect(await seen(leaveSubject)).toBe(1);
        expect(await seen(admin)).toBe(1);
        expect(await seen(editor)).toBe(0);
        expect(await seen(colleague)).toBe(0);
      }
    });

    it("cannot be smuggled past an Editor by correcting a trip into a leave", async () => {
      const sent = await submitAbsence("business_trip", "staff-subject");
      const error = await actions.approveRequest
        .run(editor, {
          cookie: EDITOR_COOKIE,
          id: sent.id,
          revision: sent.revision,
          record: { ...sent.record, kind: "leave" },
        })
        .catch((e: unknown) => e);
      expect(statusOf(error)).toBe(403);
      expect(fake.writes()).toHaveLength(0);
    });
  });

  describe("the visibility setting", () => {
    it("keeps a request from other Viewers by default and shows it to all staff when set", async () => {
      await submitEvent();
      const read = async (reader: AuthContext) =>
        (
          await actions.getRequests.run(reader, {
            cookie: VIEWER_COOKIE,
            from: "2027-06-01",
            to: "2027-06-30",
          })
        ).items.length;
      expect(await read(colleague)).toBe(0);
      expect(await read(editor)).toBe(1);
      await defs.saveSettings.run(admin, {
        inputOpener: "popover",
        requestVisibility: "all_staff",
      });
      expect(await read(colleague)).toBe(1);
      // A colleague who may see it still may not decide it.
      const list = await actions.getRequests.run(colleague, { cookie: VIEWER_COOKIE });
      expect(list.items[0]?.canDecide).toBe(false);
      expect(list.items[0]?.mine).toBe(false);
    });

    it("is the Admin's to change, and an omitted value keeps it", async () => {
      const error = await defs.saveSettings
        .run(editor, { inputOpener: "popover", requestVisibility: "all_staff" })
        .catch((e: unknown) => e);
      expect(statusOf(error)).toBe(403);
      await defs.saveSettings.run(admin, {
        inputOpener: "popover",
        requestVisibility: "all_staff",
      });
      const saved = await defs.saveSettings.run(admin, { inputOpener: "modal" });
      expect(saved.requestVisibility).toBe("all_staff");
    });

    it("narrows the period read to the requests overlapping it", async () => {
      await submitEvent();
      const outside = await actions.getRequests.run(editor, {
        cookie: EDITOR_COOKIE,
        from: "2027-07-01",
        to: "2027-07-31",
      });
      expect(outside.items).toHaveLength(0);
    });

    it("keeps one school's requests from another school's readers", async () => {
      await submitEvent();
      const other = await actions.getRequests.run(person("user-b", "Admin", null, "school-b"), {
        cookie: EDITOR_COOKIE,
      });
      expect(other.items).toHaveLength(0);
    });
  });

  it("tells the decider when an entry like the request already stands", async () => {
    const sent = await submitEvent();
    fake.events.set("existing", {
      id: "existing",
      title: "学年 集会",
      startsOn: "2027-06-10",
      endsOn: "2027-06-10",
      revision: 1,
    });
    const list = await actions.getRequests.run(editor, {
      cookie: EDITOR_COOKIE,
      status: "pending",
      withDuplicates: true,
    });
    expect(list.items.find((i) => i.id === sent.id)?.duplicate).toBe(true);
  });
});
