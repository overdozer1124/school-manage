import express, { Router, type NextFunction, type Request, type Response } from "express";
import {
  MAX_LINK_NAME_LENGTH,
  canViewAbsenceTexts,
  type AbsenceViewer,
} from "@school-manage/calendar-types";
import type { AuthConfig } from "../auth/config.js";
import { AuthError } from "../auth/errors.js";
import { requireMember, requireWriter, type AuthedMember } from "../auth/guards.js";
import type { AuthStore } from "../db/authStore.js";
import type { AbsenceStore } from "../db/absences.js";
import {
  AttachmentNotFoundError,
  AttachmentRejectedError,
  MAX_ATTACHMENT_BYTES,
  type AttachmentMeta,
  type AttachmentOwnerKind,
  type AttachmentStore,
} from "../db/attachments.js";
import type { EventStore } from "../db/events.js";
import type { Product } from "../db/schema.js";
import { isInlineContentType } from "./fileTypes.js";

/**
 * The attachments API (Issue #253):
 * /platform/api/v1/calendar/events/:id/attachments,
 * /platform/api/v1/calendar/absences/:id/attachments and
 * /platform/api/v1/calendar/attachments/:id[/content|/restore].
 *
 * The decided rules (2026-12-17, all 論点 (a)):
 * - Files hang on events and absences only — never on daily
 *   values (論点1) — and live in the platform database (論点2).
 * - Attaching and removing need Editor or more (論点5, the
 *   requireWriter guard); reading needs to be a member who may
 *   see the entry itself (論点4). An absence whose texts are
 *   hidden from the caller (a leave that is not theirs, for a
 *   non-admin) hides its attachments the same way: the answers
 *   are 404, so neither the files nor their existence leak.
 * - PDF and images are served inline (opened in a new tab by the
 *   client); the office kinds download, always with nosniff and
 *   an encoded filename (論点6). `?download=1` serves the inline
 *   kinds as a download too (Issue #362, the table's file mark);
 *   it changes the disposition alone, never who is served.
 *   Nothing here is reachable without a session: the public read
 *   path never carries attachments or their counts.
 *
 * The upload body is the file's raw bytes (the file name rides in
 * the x-file-name header, percent-encoded): the platform's JSON
 * body parser cannot carry a binary, and no multipart dependency
 * is taken on for one endpoint shape. The writer and the entry
 * are judged before the body is read.
 *
 * One more endpoint, POST /calendar/attachments/move, hands a
 * converted entry's files to the absence it became (必須4).
 *
 * Links (Issue #360) are attachments of the kind "link": POST
 * /calendar/{events|absences}/:id/links hangs one on, as JSON
 * ({ url, name? }), under the same writer guard. From there on it
 * is one more attachment — the list, the removal, the restore and
 * the move above carry it with the files, under the same sight
 * rule. It has no content to serve: that endpoint answers 404.
 */
export interface AttachmentsRouterDeps {
  config: AuthConfig;
  authStore: AuthStore;
  eventStore: EventStore;
  absenceStore: AbsenceStore;
  attachmentStore: AttachmentStore;
}

function handleError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof AttachmentNotFoundError) {
    notFound(res);
    return;
  }
  if (error instanceof AttachmentRejectedError) {
    res.status(400).json({ error: error.message, code: error.reason });
    return;
  }
  res.status(500).json({ error: "サーバーエラーが発生しました" });
}

function notFound(res: Response): void {
  res.status(404).json({ error: "見つかりません" });
}

/** Admin in either product of the session's school (the absence
 *  texts' rule asks it), computed like the absences router's. */
async function isAdminOf(authStore: AuthStore, membershipId: string): Promise<boolean> {
  const products: Product[] = ["schedule", "timetable"];
  for (const product of products) {
    const role = await authStore.findProductRole(membershipId, product);
    if (role?.role === "Admin") return true;
  }
  return false;
}

async function viewerOf(deps: AttachmentsRouterDeps, authed: AuthedMember): Promise<AbsenceViewer> {
  return {
    teacherId: authed.membership.teacherId,
    isAdmin: await isAdminOf(deps.authStore, authed.membership.id),
  };
}

/**
 * Whether this caller may see the owner's attachments at all
 * (論点4). An event is visible to every member as staff. An
 * absence follows the texts' rule: a hidden leave's attachments
 * stay with the person and the Admins, exactly like its purpose.
 */
async function assertOwnerVisible(
  deps: AttachmentsRouterDeps,
  authed: AuthedMember,
  ownerKind: AttachmentOwnerKind,
  ownerId: string,
): Promise<boolean> {
  const schoolId = authed.claims.schoolId;
  if (ownerKind === "event") {
    const event = await deps.eventStore.get(schoolId, ownerId, "staff");
    return event !== undefined;
  }
  const absence = await deps.absenceStore.get(schoolId, ownerId);
  if (!absence) return false;
  return canViewAbsenceTexts(absence, await viewerOf(deps, authed));
}

/** The upload's file name: percent-decoded, stripped of any path
 *  or control characters, and refused when unusable. */
function uploadFileName(req: Request): string {
  const raw = req.header("x-file-name");
  if (!raw) throw new AuthError(400, "ファイル名がありません");
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new AuthError(400, "ファイル名が正しくありません");
  }
  const name = [...decoded]
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return ch !== "/" && ch !== "\\" && code > 0x1f && code !== 0x7f;
    })
    .join("")
    .trim()
    .slice(0, 200);
  if (name === "" || !name.includes(".")) {
    throw new AuthError(400, "ファイル名が正しくありません");
  }
  return name;
}

/** A link's display name: optional, "" when none is given. */
function linkName(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new AuthError(400, "表示名が正しくありません");
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length > MAX_LINK_NAME_LENGTH) {
    throw new AuthError(400, `表示名は${MAX_LINK_NAME_LENGTH}文字までです`);
  }
  return name;
}

/** The raw upload body, a little over the file limit so the store
 *  itself answers for an oversized file with the decided message.
 *  Only the limit's own failure carries that message: a body that
 *  broke off on the way is a plainer failure, not a big file
 *  (review, 直した方がよい点2). */
function rawUpload(req: Request, res: Response, next: NextFunction): void {
  express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES + 1 })(req, res, (error) => {
    if (error) {
      const tooLarge = (error as { type?: unknown }).type === "entity.too.large";
      handleError(
        res,
        tooLarge
          ? new AttachmentRejectedError(
              "too_large",
              `ファイルは1つ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MBまでです`,
            )
          : new AuthError(400, "ファイルを受け取れませんでした"),
      );
      return;
    }
    next();
  });
}

function metaBody(meta: AttachmentMeta): Record<string, unknown> {
  return {
    id: meta.id,
    kind: meta.kind,
    url: meta.url,
    ownerKind: meta.ownerKind,
    ownerId: meta.ownerId,
    fileName: meta.fileName,
    contentType: meta.contentType,
    sizeBytes: meta.sizeBytes,
    createdBy: meta.createdBy,
    createdAt: meta.createdAt,
  };
}

export function createAttachmentsRouter(deps: AttachmentsRouterDeps): Router {
  const router = Router();

  const listHandler = (ownerKind: AttachmentOwnerKind) => async (req: Request, res: Response) => {
    try {
      const authed = await requireMember(deps, req);
      const ownerId = req.params.id as string;
      if (!(await assertOwnerVisible(deps, authed, ownerKind, ownerId))) {
        notFound(res);
        return;
      }
      const items = await deps.attachmentStore.listForOwner(
        authed.claims.schoolId,
        ownerKind,
        ownerId,
      );
      res.json({ items: items.map(metaBody) });
    } catch (error) {
      handleError(res, error);
    }
  };

  /** Whether an entry stands in the school — existence only:
   *  a writer may attach to any entry of the school (論点5) —
   *  including a hidden leave, whose texts stay hidden from
   *  them on every read path all the same. */
  async function ownerExists(
    authed: AuthedMember,
    ownerKind: AttachmentOwnerKind,
    ownerId: string,
  ): Promise<boolean> {
    return ownerKind === "event"
      ? (await deps.eventStore.get(authed.claims.schoolId, ownerId, "staff")) !== undefined
      : (await deps.absenceStore.get(authed.claims.schoolId, ownerId)) !== undefined;
  }

  /** The login and the entry are judged before a single byte of
   *  the file is taken in (review, 直した方がよい点2): an
   *  unauthenticated or misaddressed upload must not cost the
   *  server a 10 MB read first. The judged member rides on
   *  `res.locals` to the handler behind the raw body reader. */
  const beforeUpload =
    (ownerKind: AttachmentOwnerKind) =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const authed = await requireWriter(deps, req);
        if (!(await ownerExists(authed, ownerKind, req.params.id as string))) {
          notFound(res);
          return;
        }
        res.locals.authed = authed;
        next();
      } catch (error) {
        handleError(res, error);
      }
    };

  const uploadHandler = (ownerKind: AttachmentOwnerKind) => async (req: Request, res: Response) => {
    try {
      const authed = res.locals.authed as AuthedMember;
      const ownerId = req.params.id as string;
      const data: unknown = req.body;
      if (!Buffer.isBuffer(data)) {
        throw new AuthError(400, "ファイルが送られていません");
      }
      const created = await deps.attachmentStore.add({
        schoolId: authed.claims.schoolId,
        ownerKind,
        ownerId,
        fileName: uploadFileName(req),
        data,
        actorPersonId: authed.claims.personId,
      });
      res.status(201).json(metaBody(created));
    } catch (error) {
      handleError(res, error);
    }
  };

  const linkHandler = (ownerKind: AttachmentOwnerKind) => async (req: Request, res: Response) => {
    try {
      const authed = await requireWriter(deps, req);
      const ownerId = req.params.id as string;
      if (!(await ownerExists(authed, ownerKind, ownerId))) {
        notFound(res);
        return;
      }
      const body = (req.body ?? {}) as { url?: unknown; name?: unknown };
      const created = await deps.attachmentStore.addLink({
        schoolId: authed.claims.schoolId,
        ownerKind,
        ownerId,
        url: typeof body.url === "string" ? body.url : "",
        name: linkName(body.name),
        actorPersonId: authed.claims.personId,
      });
      res.status(201).json(metaBody(created));
    } catch (error) {
      handleError(res, error);
    }
  };

  router.post("/calendar/events/:id/links", linkHandler("event"));
  router.post("/calendar/absences/:id/links", linkHandler("absence"));

  router.get("/calendar/events/:id/attachments", listHandler("event"));
  router.post(
    "/calendar/events/:id/attachments",
    beforeUpload("event"),
    rawUpload,
    uploadHandler("event"),
  );
  router.get("/calendar/absences/:id/attachments", listHandler("absence"));
  router.post(
    "/calendar/absences/:id/attachments",
    beforeUpload("absence"),
    rawUpload,
    uploadHandler("absence"),
  );

  // The conversion's handover (Issue #253 必須4): the files of
  // a provisional or undecided entry move to the absence the
  // entry becomes, before the entry itself goes away. The
  // source follows the read paths' sight rule — a hidden
  // leave's files cannot be moved off it by someone who may
  // not see it — and both entries must stand in the school.
  router.post("/calendar/attachments/move", async (req, res) => {
    try {
      const authed = await requireWriter(deps, req);
      const body = (req.body ?? {}) as {
        fromKind?: unknown;
        fromId?: unknown;
        toKind?: unknown;
        toId?: unknown;
        ids?: unknown;
      };
      const kindOf = (value: unknown): AttachmentOwnerKind => {
        if (value === "event" || value === "absence") return value;
        throw new AuthError(400, "添付の引き継ぎの指定が正しくありません");
      };
      const idOf = (value: unknown): string => {
        if (typeof value === "string" && value !== "") return value;
        throw new AuthError(400, "添付の引き継ぎの指定が正しくありません");
      };
      const from = { ownerKind: kindOf(body.fromKind), ownerId: idOf(body.fromId) };
      const to = { ownerKind: kindOf(body.toKind), ownerId: idOf(body.toId) };
      if (
        !Array.isArray(body.ids) ||
        body.ids.length === 0 ||
        !body.ids.every((id) => typeof id === "string" && id !== "")
      ) {
        throw new AuthError(400, "添付の引き継ぎの指定が正しくありません");
      }
      const ids = body.ids as string[];
      if (!(await assertOwnerVisible(deps, authed, from.ownerKind, from.ownerId))) {
        notFound(res);
        return;
      }
      if (!(await ownerExists(authed, to.ownerKind, to.ownerId))) {
        notFound(res);
        return;
      }
      const moved = await deps.attachmentStore.moveAttachments({
        schoolId: authed.claims.schoolId,
        from,
        to,
        ids,
      });
      res.json({ items: moved.map(metaBody) });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.get("/calendar/attachments/:id/content", async (req, res) => {
    try {
      const authed = await requireMember(deps, req);
      const id = req.params.id as string;
      const found = await deps.attachmentStore.getContent(authed.claims.schoolId, id);
      if (!found) {
        notFound(res);
        return;
      }
      if (!(await assertOwnerVisible(deps, authed, found.meta.ownerKind, found.meta.ownerId))) {
        notFound(res);
        return;
      }
      const { meta, data } = found;
      const disposition =
        isInlineContentType(meta.contentType) && req.query.download !== "1"
          ? "inline"
          : "attachment";
      res
        .status(200)
        .set("Content-Type", meta.contentType)
        .set("Content-Length", String(data.length))
        .set(
          "Content-Disposition",
          `${disposition}; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`,
        )
        .set("X-Content-Type-Options", "nosniff")
        .set("Cache-Control", "private, no-store")
        .send(data);
    } catch (error) {
      handleError(res, error);
    }
  });

  // Removing and restoring judge the caller's sight of the
  // owner first, exactly as the list does (review,
  // 直した方がよい点4): a writer who may not see a hidden
  // leave must not learn that it carries a file by removing
  // or restoring one — the answer is the same 404.
  router.delete("/calendar/attachments/:id", async (req, res) => {
    try {
      const authed = await requireWriter(deps, req);
      const id = req.params.id as string;
      const found = await deps.attachmentStore.peek(authed.claims.schoolId, id);
      if (!found || found.deleted) {
        notFound(res);
        return;
      }
      if (!(await assertOwnerVisible(deps, authed, found.meta.ownerKind, found.meta.ownerId))) {
        notFound(res);
        return;
      }
      const removed = await deps.attachmentStore.softRemove(authed.claims.schoolId, id);
      if (!removed) {
        notFound(res);
        return;
      }
      res.json({ deleted: true, id });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/calendar/attachments/:id/restore", async (req, res) => {
    try {
      const authed = await requireWriter(deps, req);
      const id = req.params.id as string;
      const found = await deps.attachmentStore.peek(authed.claims.schoolId, id);
      if (!found || !found.deleted) {
        notFound(res);
        return;
      }
      // A file whose entry is gone for good is not brought
      // back (review, 直した方がよい点3): it would stand
      // invisible yet count against the school's total, with
      // no screen able to reach it ever again.
      if (!(await ownerExists(authed, found.meta.ownerKind, found.meta.ownerId))) {
        notFound(res);
        return;
      }
      if (!(await assertOwnerVisible(deps, authed, found.meta.ownerKind, found.meta.ownerId))) {
        notFound(res);
        return;
      }
      const restored = await deps.attachmentStore.restore(authed.claims.schoolId, id);
      if (!restored) {
        notFound(res);
        return;
      }
      res.json(metaBody(restored));
    } catch (error) {
      handleError(res, error);
    }
  });

  return router;
}
