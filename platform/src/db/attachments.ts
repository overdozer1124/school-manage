import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { attachments, schools } from "./schema.js";
import { detectAttachmentType, type AttachmentType } from "../attachments/fileTypes.js";

/**
 * The attachment store (Issue #253). Files live in the platform
 * database (decision 論点2); this store owns the decided limits
 * (論点3: at most 5 files per entry, 10 MB per file, 1 GB per
 * school) and the soft-delete that the schedule's undo restores
 * from. Attachments carry no change-feed entries of their own:
 * they are read live through the platform API together with the
 * entry they hang on, and no other product holds a copy.
 */

export type AttachmentOwnerKind = "event" | "absence";

export interface AttachmentMeta {
  id: string;
  ownerKind: AttachmentOwnerKind;
  ownerId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  createdBy: string;
  createdAt: string;
}

/** The decided limits (Issue #253 論点3). */
export const MAX_ATTACHMENTS_PER_ENTRY = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES_PER_SCHOOL = 1024 * 1024 * 1024;

/** How long a soft-deleted attachment is kept for undo (論点2). */
const PURGE_AFTER_DAYS = 30;

/** The attachment does not exist (live) in this school: 404. */
export class AttachmentNotFoundError extends Error {
  constructor(id: string) {
    super(`attachment not found: ${id}`);
    this.name = "AttachmentNotFoundError";
  }
}

/** The upload or restore breaks a decided rule: 400 with a reason. */
export class AttachmentRejectedError extends Error {
  constructor(
    readonly reason: "too_many" | "too_large" | "school_full" | "bad_type" | "empty",
    message: string,
  ) {
    super(message);
    this.name = "AttachmentRejectedError";
  }
}

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

type AttachmentRow = typeof attachments.$inferSelect;

/**
 * The columns every read but the content's own may touch. The
 * file bytes (`data`) are read by `getContent` alone (review
 * 必須2): a list or a meta read must not pull up to 5 × 10 MB
 * out of the database just to hand back names and sizes.
 */
const metaColumns = {
  id: attachments.id,
  ownerKind: attachments.ownerKind,
  ownerId: attachments.ownerId,
  fileName: attachments.fileName,
  contentType: attachments.contentType,
  sizeBytes: attachments.sizeBytes,
  createdBy: attachments.createdBy,
  createdAt: attachments.createdAt,
} as const;

type AttachmentMetaRow = Pick<
  AttachmentRow,
  | "id"
  | "ownerKind"
  | "ownerId"
  | "fileName"
  | "contentType"
  | "sizeBytes"
  | "createdBy"
  | "createdAt"
>;

function toMeta(row: AttachmentMetaRow): AttachmentMeta {
  return {
    id: row.id,
    ownerKind: row.ownerKind as AttachmentOwnerKind,
    ownerId: row.ownerId,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AttachmentStoreOptions {
  /** Test hook: the school total cap (default 1 GB, 論点3). */
  maxBytesPerSchool?: number;
}

export interface AttachmentStore {
  /** The live attachments of one entry, oldest first. */
  listForOwner(
    schoolId: string,
    ownerKind: AttachmentOwnerKind,
    ownerId: string,
  ): Promise<AttachmentMeta[]>;
  /** Live counts per owner id, for the read responses' marks. */
  countsForOwners(
    schoolId: string,
    ownerKind: AttachmentOwnerKind,
    ownerIds: string[],
  ): Promise<Map<string, number>>;
  /** One live attachment's meta, or undefined. */
  getMeta(schoolId: string, id: string): Promise<AttachmentMeta | undefined>;
  /** One attachment's meta whether it stands or is removed,
   *  with the removed flag: the remove / restore routes judge
   *  the caller's sight of the owner before they act, and the
   *  restore route whether the owner still stands. */
  peek(
    schoolId: string,
    id: string,
  ): Promise<{ meta: AttachmentMeta; deleted: boolean } | undefined>;
  /** One live attachment with its bytes, or undefined. */
  getContent(
    schoolId: string,
    id: string,
  ): Promise<{ meta: AttachmentMeta; data: Buffer } | undefined>;
  /**
   * Stores one file on an entry. The type is verified from the
   * bytes (論点3) and every decided limit is enforced; the caller
   * has already checked that the entry exists in the school.
   */
  add(input: {
    schoolId: string;
    ownerKind: AttachmentOwnerKind;
    ownerId: string;
    fileName: string;
    data: Buffer;
    actorPersonId: string;
  }): Promise<AttachmentMeta>;
  /** Soft-deletes one live attachment; undefined when not found. */
  softRemove(schoolId: string, id: string): Promise<AttachmentMeta | undefined>;
  /**
   * Brings a soft-deleted attachment back (the undo of a removal or
   * of its entry's deletion). Refused when the entry has meanwhile
   * filled its five slots or the school its total.
   */
  restore(schoolId: string, id: string): Promise<AttachmentMeta | undefined>;
  /**
   * Hands live attachments from one entry to another (Issue
   * #253 必須4, ODN's decision (a) of 2026-12-17: a provisional
   * or undecided entry converted into an absence takes its
   * files with it). Every named id must stand live on the
   * source — a missing one refuses the whole move — and the
   * target's five slots bind as they do for an upload. The
   * conversion's undo calls this back the other way with the
   * same ids.
   */
  moveAttachments(input: {
    schoolId: string;
    from: { ownerKind: AttachmentOwnerKind; ownerId: string };
    to: { ownerKind: AttachmentOwnerKind; ownerId: string };
    ids: string[];
  }): Promise<AttachmentMeta[]>;
}

export function createAttachmentStore(
  db: Db,
  options: AttachmentStoreOptions = {},
): AttachmentStore {
  const maxBytesPerSchool = options.maxBytesPerSchool ?? MAX_ATTACHMENT_BYTES_PER_SCHOOL;

  /**
   * The counts the limit checks read: the owner's live files,
   * and the school's bytes over every row that still occupies
   * the database — a removed file's bytes stay for the undo
   * window (論点2), so they count against the school's total
   * until the purge drops them (review, 直した方がよい点1:
   * counting only the live ones let "attach 10 MB, remove,
   * repeat" grow the database without ever reaching the cap).
   */
  async function liveStats(
    tx: Transaction,
    schoolId: string,
    ownerKind: AttachmentOwnerKind,
    ownerId: string,
  ): Promise<{ forOwner: number; schoolBytes: number }> {
    const ownerRows = await tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          eq(attachments.schoolId, schoolId),
          eq(attachments.ownerKind, ownerKind),
          eq(attachments.ownerId, ownerId),
          isNull(attachments.deletedAt),
        ),
      );
    const totalRows = await tx
      .select({ total: sql<string>`coalesce(sum(${attachments.sizeBytes}), 0)` })
      .from(attachments)
      .where(eq(attachments.schoolId, schoolId));
    return {
      forOwner: ownerRows.length,
      schoolBytes: Number(totalRows[0]?.total ?? 0),
    };
  }

  /** Serializes one school's limit-bearing writes (the uploads
   *  already did; the restore and the move now do the same, so
   *  none of them can race another past a limit). */
  async function lockSchool(tx: Transaction, schoolId: string): Promise<void> {
    await tx
      .select({ schoolId: schools.schoolId })
      .from(schools)
      .where(eq(schools.schoolId, schoolId))
      .for("update");
  }

  /** Rows deleted long ago leave the undo window and are
   *  dropped for good. `keepId` spares one row — the restore's
   *  own target, however old its removal is. */
  async function purgeExpired(tx: Transaction, schoolId: string, keepId?: string): Promise<void> {
    await tx
      .delete(attachments)
      .where(
        and(
          eq(attachments.schoolId, schoolId),
          sql`${attachments.deletedAt} is not null`,
          lt(attachments.deletedAt, sql`now() - (${PURGE_AFTER_DAYS} * interval '1 day')`),
          ...(keepId ? [ne(attachments.id, keepId)] : []),
        ),
      );
  }

  function assertRoom(stats: { forOwner: number; schoolBytes: number }, sizeBytes: number): void {
    if (stats.forOwner >= MAX_ATTACHMENTS_PER_ENTRY) {
      throw new AttachmentRejectedError(
        "too_many",
        `添付は1件に${MAX_ATTACHMENTS_PER_ENTRY}つまでです`,
      );
    }
    if (stats.schoolBytes + sizeBytes > maxBytesPerSchool) {
      throw new AttachmentRejectedError(
        "school_full",
        "学校全体の添付ファイルの上限に達しています",
      );
    }
  }

  return {
    async listForOwner(schoolId, ownerKind, ownerId) {
      const rows = await db
        .select(metaColumns)
        .from(attachments)
        .where(
          and(
            eq(attachments.schoolId, schoolId),
            eq(attachments.ownerKind, ownerKind),
            eq(attachments.ownerId, ownerId),
            isNull(attachments.deletedAt),
          ),
        )
        .orderBy(attachments.createdAt, attachments.id);
      return rows.map(toMeta);
    },

    async countsForOwners(schoolId, ownerKind, ownerIds) {
      const counts = new Map<string, number>();
      if (ownerIds.length === 0) return counts;
      const rows = await db
        .select({
          ownerId: attachments.ownerId,
          count: sql<string>`count(*)`,
        })
        .from(attachments)
        .where(
          and(
            eq(attachments.schoolId, schoolId),
            eq(attachments.ownerKind, ownerKind),
            inArray(attachments.ownerId, ownerIds),
            isNull(attachments.deletedAt),
          ),
        )
        .groupBy(attachments.ownerId);
      for (const row of rows) counts.set(row.ownerId, Number(row.count));
      return counts;
    },

    async getMeta(schoolId, id) {
      const rows = await db
        .select(metaColumns)
        .from(attachments)
        .where(
          and(
            eq(attachments.schoolId, schoolId),
            eq(attachments.id, id),
            isNull(attachments.deletedAt),
          ),
        );
      return rows[0] ? toMeta(rows[0]) : undefined;
    },

    async peek(schoolId, id) {
      const rows = await db
        .select({ ...metaColumns, deletedAt: attachments.deletedAt })
        .from(attachments)
        .where(and(eq(attachments.schoolId, schoolId), eq(attachments.id, id)));
      const row = rows[0];
      if (!row) return undefined;
      return { meta: toMeta(row), deleted: row.deletedAt !== null };
    },

    async getContent(schoolId, id) {
      const rows = await db
        .select()
        .from(attachments)
        .where(
          and(
            eq(attachments.schoolId, schoolId),
            eq(attachments.id, id),
            isNull(attachments.deletedAt),
          ),
        );
      const row = rows[0];
      if (!row) return undefined;
      return { meta: toMeta(row), data: Buffer.from(row.data as Uint8Array) };
    },

    async add(input) {
      if (input.data.length === 0) {
        throw new AttachmentRejectedError("empty", "ファイルが空です");
      }
      if (input.data.length > MAX_ATTACHMENT_BYTES) {
        throw new AttachmentRejectedError(
          "too_large",
          `ファイルは1つ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MBまでです`,
        );
      }
      const type: AttachmentType | null = detectAttachmentType(input.fileName, input.data);
      if (!type) {
        throw new AttachmentRejectedError(
          "bad_type",
          "添付できるのは PDF・画像（JPEG・PNG）・Word・Excel・PowerPoint のファイルだけです",
        );
      }
      return db.transaction(async (tx) => {
        // Serialize uploads per school so the count / total checks
        // below cannot race each other past a limit.
        await lockSchool(tx, input.schoolId);
        // Opportunistic purge: rows deleted long ago leave the
        // undo window and are dropped for good.
        await purgeExpired(tx, input.schoolId);
        const stats = await liveStats(tx, input.schoolId, input.ownerKind, input.ownerId);
        assertRoom(stats, input.data.length);
        const row: AttachmentRow = {
          schoolId: input.schoolId,
          id: randomUUID(),
          ownerKind: input.ownerKind,
          ownerId: input.ownerId,
          fileName: input.fileName,
          contentType: type.contentType,
          sizeBytes: input.data.length,
          data: input.data,
          createdBy: input.actorPersonId,
          createdAt: new Date(),
          deletedAt: null,
        };
        await tx.insert(attachments).values(row);
        return toMeta(row);
      });
    },

    async softRemove(schoolId, id) {
      const rows = await db
        .update(attachments)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(attachments.schoolId, schoolId),
            eq(attachments.id, id),
            isNull(attachments.deletedAt),
          ),
        )
        .returning(metaColumns);
      return rows[0] ? toMeta(rows[0]) : undefined;
    },

    async restore(schoolId, id) {
      return db.transaction(async (tx) => {
        // The same school lock the upload takes (review,
        // 直した方がよい点3): without it a restore racing an
        // upload could carry an entry past five files or the
        // school past its total.
        await lockSchool(tx, schoolId);
        const rows = await tx
          .select({ ...metaColumns, deletedAt: attachments.deletedAt })
          .from(attachments)
          .where(and(eq(attachments.schoolId, schoolId), eq(attachments.id, id)));
        const row = rows[0];
        if (!row || row.deletedAt === null) return undefined;
        await purgeExpired(tx, schoolId, id);
        const stats = await liveStats(
          tx,
          schoolId,
          row.ownerKind as AttachmentOwnerKind,
          row.ownerId,
        );
        // The file's bytes still occupy the database, so they
        // already stand inside the school's total: bringing the
        // file back adds nothing to it, and only the owner's
        // five slots bind here.
        if (stats.forOwner >= MAX_ATTACHMENTS_PER_ENTRY) {
          throw new AttachmentRejectedError(
            "too_many",
            `添付は1件に${MAX_ATTACHMENTS_PER_ENTRY}つまでです`,
          );
        }
        const updated = await tx
          .update(attachments)
          .set({ deletedAt: null })
          .where(and(eq(attachments.schoolId, schoolId), eq(attachments.id, id)))
          .returning(metaColumns);
        return updated[0] ? toMeta(updated[0]) : undefined;
      });
    },

    async moveAttachments(input) {
      if (input.ids.length === 0) return [];
      return db.transaction(async (tx) => {
        await lockSchool(tx, input.schoolId);
        const rows = await tx
          .select(metaColumns)
          .from(attachments)
          .where(
            and(
              eq(attachments.schoolId, input.schoolId),
              inArray(attachments.id, input.ids),
              isNull(attachments.deletedAt),
            ),
          );
        const standsOnSource = rows.every(
          (row) => row.ownerKind === input.from.ownerKind && row.ownerId === input.from.ownerId,
        );
        if (rows.length !== input.ids.length || !standsOnSource) {
          throw new AttachmentNotFoundError(input.ids[0] as string);
        }
        const stats = await liveStats(tx, input.schoolId, input.to.ownerKind, input.to.ownerId);
        if (stats.forOwner + input.ids.length > MAX_ATTACHMENTS_PER_ENTRY) {
          throw new AttachmentRejectedError(
            "too_many",
            `添付は1件に${MAX_ATTACHMENTS_PER_ENTRY}つまでです`,
          );
        }
        const updated = await tx
          .update(attachments)
          .set({ ownerKind: input.to.ownerKind, ownerId: input.to.ownerId })
          .where(
            and(
              eq(attachments.schoolId, input.schoolId),
              inArray(attachments.id, input.ids),
              isNull(attachments.deletedAt),
            ),
          )
          .returning(metaColumns);
        const byId = new Map(updated.map((row) => [row.id, toMeta(row)]));
        return input.ids
          .map((id) => byId.get(id))
          .filter((meta): meta is AttachmentMeta => meta !== undefined);
      });
    },
  };
}

/**
 * Soft-deletes every live attachment of an entry. The event and
 * absence stores call this inside their own delete transaction
 * (decision 論点2: deleting an entry deletes its attachments, and
 * undo brings both back).
 */
export async function softDeleteAttachmentsForOwner(
  tx: Transaction,
  schoolId: string,
  ownerKind: AttachmentOwnerKind,
  ownerId: string,
): Promise<void> {
  await tx
    .update(attachments)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(attachments.schoolId, schoolId),
        eq(attachments.ownerKind, ownerKind),
        eq(attachments.ownerId, ownerId),
        isNull(attachments.deletedAt),
      ),
    );
}
