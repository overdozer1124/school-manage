import { Router, type Request, type Response } from "express";
import {
  calendarEventInputSchema,
  calendarEventRecordSchema,
  isValidDateString,
  normalizeAudience,
  normalizeVisibility,
  type Audience,
  type CalendarEventInput,
  type CalendarEventRecord,
} from "@school-manage/calendar-types";
import type { AuthConfig } from "../auth/config.js";
import { AuthError } from "../auth/errors.js";
import { requireMember, requireWriter } from "../auth/guards.js";
import type { AuthStore } from "../db/authStore.js";
import { RevisionConflictError } from "../db/changes.js";
import { markFields, type AttachmentStore } from "../db/attachments.js";
import {
  EventConflictError,
  EventNotFoundError,
  EventReferenceError,
  type EventStore,
} from "../db/events.js";
/**
 * The school calendar events API (Issue #24, DESIGN-INTEGRATION 2.2 /
 * 6): /platform/api/v1/calendar/events. Reads need a current
 * membership of the session's school; writes need Editor or more in
 * either product （連携5), and every write goes through the events
 * store, which records it in the outbox.
 *
 * A read names its audience (staff by default; family /
 * public for the public views). The store applies the shared
 * audience filter, so an event the audience may not see is never in
 * the response, and assignee names reach staff only
 * (DESIGN-AUTH-TENANCY 4.5).
 *
 * The write-check endpoint answers the write judgment — the same
 * requireWriter guard a PUT runs — without writing anything. The
 * schedule server asks it before saving a record's additional items
 * on their own (Issue #29): who may set a record's values is who may
 * save the record, and that verdict （連携5 included) is this
 * server's to give, never the caller's own role table.
 *
 * A save or the confirm endpoint records who confirmed the event
 * and when (confirmed_by / confirmed_at, Issue #85); those stamps
 * are part of the record a staff reader gets and are removed from
 * every non-staff response (see readResponse).
 */
export interface EventsRouterDeps {
  config: AuthConfig;
  authStore: AuthStore;
  eventStore: EventStore;
  /** When wired, staff reads carry each event's live attachment
   *  count (Issue #253): the tables draw the clip mark from it.
   *  Non-staff audiences never see the field — the public side
   *  shows neither attachments nor marks (論点4). */
  attachmentStore?: AttachmentStore;
}

function bodyObject(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AuthError(400, "入力が正しくありません");
  }
  return body as Record<string, unknown>;
}

/** The session's school is authoritative; a body naming another school is refused. */
function withSchool(body: Record<string, unknown>, schoolId: string): Record<string, unknown> {
  if (body.schoolId !== undefined && body.schoolId !== schoolId) {
    throw new AuthError(400, "入力が正しくありません");
  }
  return { ...body, schoolId };
}

function parseInput(candidate: Record<string, unknown>): CalendarEventInput {
  // A write still naming a pre-Issue-#163 visibility (guardian /
  // student) is stored as family (Issue #163): the value is
  // normalized before the shared schema sees it, so what is
  // stored is always a current value.
  const normalized =
    typeof candidate.visibility === "string"
      ? {
          ...candidate,
          visibility: normalizeVisibility(candidate.visibility) ?? candidate.visibility,
        }
      : candidate;
  const parsed = calendarEventInputSchema.safeParse(normalized);
  if (!parsed.success) throw new AuthError(400, "入力が正しくありません");
  return parsed.data;
}

function parseRevision(body: Record<string, unknown>): number {
  const revision = body.revision;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    throw new AuthError(400, "入力が正しくありません");
  }
  return revision;
}

function parseAudience(req: Request): Audience {
  const value = req.query.audience;
  if (value === undefined) return "staff";
  // A caller still naming a pre-Issue-#163 audience (guardian /
  // student) is read as family, so an older caller keeps working
  // through the migration.
  const parsed = typeof value === "string" ? normalizeAudience(value) : null;
  if (parsed === null) throw new AuthError(400, "入力が正しくありません");
  return parsed;
}

function parseRange(req: Request): { from: string; to: string } {
  const from = req.query.from;
  const to = req.query.to;
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    !isValidDateString(from) ||
    !isValidDateString(to) ||
    to < from
  ) {
    throw new AuthError(400, "入力が正しくありません");
  }
  return { from, to };
}

function handleError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof EventNotFoundError) {
    res.status(404).json({ error: "見つかりません" });
    return;
  }
  if (error instanceof RevisionConflictError) {
    // error.latest was already filtered to the privacy-safe fields
    // by the events store (see eventConflictLatest).
    res.status(409).json({ error: "ほかの人が先に変更しました", latest: error.latest });
    return;
  }
  if (error instanceof EventConflictError) {
    res.status(409).json({ error: "その操作は現在の状態と競合します" });
    return;
  }
  if (error instanceof EventReferenceError) {
    res.status(400).json({ error: "参照先が同じ学校にありません" });
    return;
  }
  res.status(500).json({ error: "サーバーエラーが発生しました" });
}

/**
 * The response body for one read. The record is validated with the
 * shared schema first; for a non-staff audience the creator / updater
 * person ids are then removed from the body (they are staff ids, and
 * the outward response must not carry them — review recommendation on
 * PR #57; assignees and staff-axis targets are already redacted by
 * the store's forAudience). The confirmation stamps (Issue #85) are
 * staff ids and a staff moment in the same way, so they leave with
 * the creator / updater ids.
 */
function readResponse(item: unknown, audience: Audience): Record<string, unknown> {
  const parsed = calendarEventRecordSchema.parse(item) as unknown as Record<string, unknown>;
  if (audience === "staff") return parsed;
  const body = { ...parsed };
  delete body.createdBy;
  delete body.updatedBy;
  delete body.confirmedBy;
  delete body.confirmedAt;
  return body;
}

export function createEventsRouter(deps: EventsRouterDeps): Router {
  const router = Router();
  const base = "/calendar/events";

  /** Staff read bodies with the attachment mark fields filled in:
   *  the files' and the links' counts (Issues #253 and #360) and
   *  the attachments the marks open (Issue #362).
   *  They ride as extra fields the shared record schema
   *  does not know; the schedule passes records
   *  through untouched, so the tables can draw their marks. */
  async function withMarks(
    schoolId: string,
    items: CalendarEventRecord[],
    bodies: Record<string, unknown>[],
    audience: Audience,
  ): Promise<Record<string, unknown>[]> {
    if (audience !== "staff" || !deps.attachmentStore || items.length === 0) return bodies;
    const marks = await deps.attachmentStore.markItemsForOwners(
      schoolId,
      "event",
      items.map((item) => item.id),
    );
    return bodies.map((body, index) => {
      return { ...body, ...markFields(marks.get(items[index]!.id)) };
    });
  }

  router.get(base, async (req, res) => {
    try {
      const { claims } = await requireMember(deps, req);
      const range = parseRange(req);
      const audience = parseAudience(req);
      const items = await deps.eventStore.listRange(
        claims.schoolId,
        { ...range, includeMoved: req.query.includeMoved === "1" },
        audience,
      );
      const bodies = items.map((item) => readResponse(item, audience));
      res.json({ items: await withMarks(claims.schoolId, items, bodies, audience) });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.get(`${base}/:id`, async (req, res) => {
    try {
      const { claims } = await requireMember(deps, req);
      const audience = parseAudience(req);
      const item = await deps.eventStore.get(claims.schoolId, req.params.id as string, audience);
      if (!item) throw new EventNotFoundError(req.params.id as string);
      const [body] = await withMarks(
        claims.schoolId,
        [item],
        [readResponse(item, audience)],
        audience,
      );
      res.json(body);
    } catch (error) {
      handleError(res, error);
    }
  });

  // The write judgment for one existing event, asked by the
  // schedule server before it saves that event's additional items
  // alone (setEventValues, Issue #29). An event write has no
  // per-record rule — the writer guard is the whole judgment, the
  // same one the PUT below runs — so the check is that guard plus
  // existence. The staff audience sees every visibility, so the
  // store read doubles as a within-school existence check. Nothing
  // is written and no record body is returned.
  router.get(`${base}/:id/write-check`, async (req, res) => {
    try {
      const { claims } = await requireWriter(deps, req);
      const id = req.params.id as string;
      const item = await deps.eventStore.get(claims.schoolId, id, "staff");
      if (!item) throw new EventNotFoundError(id);
      res.json({ writable: true });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post(base, async (req, res) => {
    try {
      const { claims } = await requireWriter(deps, req);
      const input = parseInput(withSchool(bodyObject(req), claims.schoolId));
      const created = await deps.eventStore.create(input, {
        userId: claims.personId,
        via: "platform",
      });
      res.status(201).json(calendarEventRecordSchema.parse(created));
    } catch (error) {
      handleError(res, error);
    }
  });

  router.put(`${base}/:id`, async (req, res) => {
    try {
      const { claims } = await requireWriter(deps, req);
      const id = req.params.id as string;
      const body = bodyObject(req);
      if (body.id !== undefined && body.id !== id) {
        throw new AuthError(400, "入力が正しくありません");
      }
      const revision = parseRevision(body);
      const input = parseInput(withSchool({ ...body, id }, claims.schoolId));
      const updated = await deps.eventStore.update(
        { ...input, revision },
        { userId: claims.personId, via: "platform" },
      );
      res.json(calendarEventRecordSchema.parse(updated));
    } catch (error) {
      handleError(res, error);
    }
  });

  // The confirmation half of the queue （確認待ち, 4.6), the events'
  // counterpart of the absences' confirm: a writer settles a
  // tentative event, and the store stamps who confirmed it and when
  // (Issue #85).
  router.post(`${base}/:id/confirm`, async (req, res) => {
    try {
      const { claims } = await requireWriter(deps, req);
      const revision = parseRevision(bodyObject(req));
      const confirmed = await deps.eventStore.confirm(
        claims.schoolId,
        req.params.id as string,
        revision,
        { userId: claims.personId, via: "platform" },
      );
      res.json(calendarEventRecordSchema.parse(confirmed));
    } catch (error) {
      handleError(res, error);
    }
  });

  router.delete(`${base}/:id`, async (req, res) => {
    try {
      const { claims } = await requireWriter(deps, req);
      const revision = parseRevision(bodyObject(req));
      await deps.eventStore.remove(claims.schoolId, req.params.id as string, revision, {
        userId: claims.personId,
        via: "platform",
      });
      res.status(204).end();
    } catch (error) {
      handleError(res, error);
    }
  });

  return router;
}
