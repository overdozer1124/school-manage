import { describe, expect, it, vi } from "vitest";
import {
  ApiError,
  ForbiddenError,
  UnauthorizedError,
  createScheduleApi,
  platformLoginUrl,
} from "../src/api";

// The API口's status handling (Issue #34, DESIGN-AUTH-TENANCY 4.8):
// 401 and 403 must stay apart — 401 sends the person to the
// platform login, 403 shows the server's wording for the refusal
// (Issue #131: the platform names the cause — a lapsed contract,
// a missing role — and the screen reads it as it came).
function fetchReturning(status: number, body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  ) as unknown as typeof fetch;
}

describe("schedule api client", () => {
  it("returns the parsed body on success and posts to the action endpoint", async () => {
    const fetchImpl = fetchReturning(200, { school: { id: "s1", name: "テスト学校" } });
    const api = createScheduleApi({ fetchImpl, baseUrl: "./api" });
    await expect(api.getBootstrap()).resolves.toEqual({ school: { id: "s1", name: "テスト学校" } });
    expect(fetchImpl).toHaveBeenCalledWith(
      "./api/getBootstrap",
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
  });

  it("posts a write action to its endpoint with the input as the body (Issue #35)", async () => {
    const fetchImpl = fetchReturning(200, { record: { id: "ev-1" }, values: [] });
    const api = createScheduleApi({ fetchImpl, baseUrl: "./api" });
    await expect(api.createEvent({ event: { id: "ev-1", title: "運動会" } })).resolves.toEqual({
      record: { id: "ev-1" },
      values: [],
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "./api/createEvent",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ event: { id: "ev-1", title: "運動会" } }),
      }),
    );
  });

  it("posts a link to the platform's own endpoint (Issue #360)", async () => {
    const fetchImpl = fetchReturning(201, { id: "att-1", kind: "link" });
    const api = createScheduleApi({ fetchImpl, platformBaseUrl: "/platform/api/v1" });
    await api.addAttachmentLink!({
      subjectKind: "absence",
      subjectId: "a/1",
      url: "https://example.jp/",
      name: "要項",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/platform/api/v1/calendar/absences/a%2F1/links",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ url: "https://example.jp/", name: "要項" }),
      }),
    );
  });

  it("throws UnauthorizedError on 401", async () => {
    const api = createScheduleApi({ fetchImpl: fetchReturning(401, { error: "認証が必要です" }) });
    await expect(api.getBootstrap()).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(api.getBootstrap()).rejects.toMatchObject({ status: 401 });
  });

  it("throws ForbiddenError on 403, distinct from 401", async () => {
    const api = createScheduleApi({
      fetchImpl: fetchReturning(403, { error: "権限がありません" }),
    });
    const error = await api
      .getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "v1" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).not.toBeInstanceOf(UnauthorizedError);
    expect((error as ForbiddenError).message).toBe("権限がありません");
  });

  it("keeps the server's own 403 wording (Issue #131)", async () => {
    const wording =
      "この学校では、行事予定の契約が有効ではありません。学校の管理者に相談してください。";
    const api = createScheduleApi({ fetchImpl: fetchReturning(403, { error: wording }) });
    const error = await api.getBootstrap().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).message).toBe(wording);
  });

  it("falls back to 「権限がありません」 when a 403 carries no wording", async () => {
    const api = createScheduleApi({ fetchImpl: fetchReturning(403, {}) });
    const error = await api.getBootstrap().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).message).toBe("権限がありません");
  });

  it("ends the platform session on logout (Issue #131)", async () => {
    const fetchImpl = fetchReturning(200, { success: true });
    const api = createScheduleApi({ fetchImpl, baseUrl: "./api" });
    await expect(api.logout()).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledWith(
      "/platform/api/v1/auth/logout",
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
  });

  it("throws a plain ApiError on other failures, keeping the server's message", async () => {
    const api = createScheduleApi({ fetchImpl: fetchReturning(500, { error: "内部エラー" }) });
    const error = await api.getBootstrap().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(UnauthorizedError);
    expect(error).not.toBeInstanceOf(ForbiddenError);
    expect((error as ApiError).message).toBe("内部エラー");
  });
});

describe("platformLoginUrl (Issue #129)", () => {
  it("attaches the given page as the return path", () => {
    expect(platformLoginUrl("/school-a/schedule/")).toBe(
      "/platform/login?return=%2Fschool-a%2Fschedule%2F",
    );
  });

  it("defaults to the current page, query included", () => {
    window.history.pushState({}, "", "/school-a/schedule/?view=month");
    expect(platformLoginUrl()).toBe(
      `/platform/login?return=${encodeURIComponent("/school-a/schedule/?view=month")}`,
    );
    window.history.pushState({}, "", "/");
  });
});
