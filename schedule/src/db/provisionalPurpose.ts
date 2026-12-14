import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import type { Db } from "./client.js";

export { createDb } from "./client.js";
import { getKindTemplates } from "./kindTemplates.js";

/**
 * The data work of the setup:provisional-purpose operator command
 * (Issue #200). Before Issue #200, a provisional entry — a name
 * typed into a trip column that matched nobody on the roster —
 * held its 件名 only inside its title, in whatever shape the
 * person typed it. The platform events gained a purpose field of
 * their own in that Issue; this command moves the 件名 out of
 * the titles of the provisional entries that already exist into
 * that field, school by school. The title itself is never
 * changed: older screens and the timetable product read titles,
 * and their display must not move.
 *
 * Which entries are candidates is decided by the schedule side's
 * own data: the school's absence kind templates whose steps carry
 * a purpose step (today only 出張）. The events themselves live
 * in the platform database, so the command takes both database
 * handles; the platform update follows the platform's own write
 * discipline — revision-guarded, and a change event appended to
 * the outbox in the same transaction, under the advisory lock
 * the platform's appendChange takes — with the school's Admin
 * (for the schedule product) as the actor, the way the platform
 * setup commands attribute their writes.
 */

/** The platform tables this command touches, in the platform's
 *  own column names. Only the columns read or written are here;
 *  the platform schema stays the source of truth for the rest. */
const platformEvents = pgTable("events", {
  schoolId: text("school_id").notNull(),
  id: text("id").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  kindLabel: text("kind_label"),
  purpose: text("purpose"),
  revision: integer("revision").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedVia: text("updated_via").notNull(),
});

const platformEventAssignees = pgTable("event_assignees", {
  schoolId: text("school_id").notNull(),
  id: text("id").notNull(),
  eventId: text("event_id").notNull(),
  position: integer("position").notNull(),
  freeTextName: text("free_text_name"),
});

const platformOutbox = pgTable("outbox", {
  schoolId: text("school_id").notNull(),
  kind: text("kind").notNull(),
  entityId: text("entity_id").notNull(),
  revision: integer("revision").notNull(),
  op: text("op").notNull(),
  actorUserId: text("actor_user_id").notNull(),
  actorVia: text("actor_via").notNull(),
});

const platformMemberships = pgTable("memberships", {
  id: text("id").notNull(),
  schoolId: text("school_id").notNull(),
  personId: text("person_id").notNull(),
  status: text("status").notNull(),
});

const platformProductRoles = pgTable("product_roles", {
  id: text("id").notNull(),
  schoolId: text("school_id").notNull(),
  membershipId: text("membership_id").notNull(),
  product: text("product").notNull(),
  role: text("role").notNull(),
});

export class ProvisionalPurposeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProvisionalPurposeError";
  }
}

/** The characters that can stand between the typed name and the
 *  rest of a title: whitespace and the punctuation a person
 *  separates a name from a subject with. */
const SEPARATORS = new Set([
  " ",
  "　",
  "\t",
  "：",
  ":",
  "／",
  "/",
  "、",
  "・",
  "｜",
  "|",
  "―",
  "—",
  "-",
  "–",
]);

/**
 * The 件名 a provisional entry's title carries, or null when the
 * title holds none (Issue #200, 直す内容 8). N is the typed name,
 * K the kind label, T the title; all three are compared trimmed.
 *
 * - T is the automatic title "N（K）" → none.
 * - T is "N" alone → none.
 * - T starts with N and a separator follows → the rest after the
 *   separators; a rest that is only "（K）" is none.
 * - T does not start with N → the whole of T.
 *
 * A title that starts with N but has no separator after it is
 * none of these: the text after the name reads as part of a
 * longer name, so it is left alone (null).
 */
export function extractProvisionalPurpose(
  title: string,
  name: string,
  kindLabel: string,
): string | null {
  const t = title.trim();
  const n = name.trim();
  const k = kindLabel.trim();
  if (t === "" || n === "") return null;
  if (t === n) return null;
  if (t === `${n}（${k}）`) return null;
  if (t.startsWith(n)) {
    const rest = t.slice(n.length);
    const first = rest.charAt(0);
    if (first === "" || !SEPARATORS.has(first)) return null;
    let i = 0;
    while (i < rest.length && SEPARATORS.has(rest.charAt(i))) i += 1;
    const remainder = rest.slice(i).trim();
    if (remainder === "" || remainder === `（${k}）`) return null;
    return remainder;
  }
  return t;
}

export interface ProvisionalPurposeItem {
  eventId: string;
  title: string;
  name: string;
  kindLabel: string;
  purpose: string;
}

export interface ProvisionalPurposeResult {
  schoolId: string;
  dryRun: boolean;
  /** The entries whose purpose the command set (or, on a dry
   *  run, would set). */
  items: ProvisionalPurposeItem[];
  /** Candidate entries examined (kind / label / name matched,
   *  purpose still empty), including the ones whose title held
   *  no 件名 and were left untouched. */
  examined: number;
}

export async function runProvisionalPurpose(
  scheduleDb: Db,
  platformDb: Db,
  schoolId: string,
  options: { dryRun?: boolean } = {},
): Promise<ProvisionalPurposeResult> {
  const dryRun = options.dryRun ?? false;
  const templates = await getKindTemplates(scheduleDb, schoolId);
  const labels = templates
    .filter((t) => t.subjectKind === "absence" && t.steps.some((s) => s.kind === "purpose"))
    .map((t) => t.name);
  if (labels.length === 0) {
    return { schoolId, dryRun, items: [], examined: 0 };
  }

  const candidates = await platformDb
    .select({
      id: platformEvents.id,
      title: platformEvents.title,
      kindLabel: platformEvents.kindLabel,
      revision: platformEvents.revision,
    })
    .from(platformEvents)
    .where(
      and(
        eq(platformEvents.schoolId, schoolId),
        eq(platformEvents.kind, "other"),
        inArray(platformEvents.kindLabel, labels),
        isNull(platformEvents.purpose),
      ),
    )
    .orderBy(asc(platformEvents.id));

  const items: ProvisionalPurposeItem[] = [];
  let examined = 0;
  for (const candidate of candidates) {
    if (candidate.kindLabel === null) continue;
    const assignees = await platformDb
      .select({ freeTextName: platformEventAssignees.freeTextName })
      .from(platformEventAssignees)
      .where(
        and(
          eq(platformEventAssignees.schoolId, schoolId),
          eq(platformEventAssignees.eventId, candidate.id),
          isNotNull(platformEventAssignees.freeTextName),
        ),
      )
      .orderBy(asc(platformEventAssignees.position))
      .limit(1);
    const name = assignees[0]?.freeTextName;
    if (!name) continue; // A title-only entry is out of scope.
    examined += 1;
    const purpose = extractProvisionalPurpose(candidate.title, name, candidate.kindLabel);
    if (purpose === null) continue;
    items.push({
      eventId: candidate.id,
      title: candidate.title,
      name,
      kindLabel: candidate.kindLabel,
      purpose,
    });
  }
  if (!dryRun && items.length > 0) {
    const actor = await resolveActor(platformDb, schoolId);
    const revisions = new Map(candidates.map((c) => [c.id, c.revision]));
    const applied: ProvisionalPurposeItem[] = [];
    for (const item of items) {
      const done = await applyPurpose(
        platformDb,
        schoolId,
        item.eventId,
        revisions.get(item.eventId) ?? 0,
        item.purpose,
        actor,
      );
      if (done) applied.push(item);
    }
    return { schoolId, dryRun, items: applied, examined };
  }
  return { schoolId, dryRun, items, examined };
}

/** The school's Admin (schedule product) among its approved
 *  members, else its first approved member — the actor the
 *  platform setup commands attribute their writes to. */
async function resolveActor(platformDb: Db, schoolId: string): Promise<string> {
  const rows = await platformDb
    .select({ personId: platformMemberships.personId, role: platformProductRoles.role })
    .from(platformMemberships)
    .leftJoin(
      platformProductRoles,
      and(
        eq(platformProductRoles.membershipId, platformMemberships.id),
        eq(platformProductRoles.product, "schedule"),
      ),
    )
    .where(
      and(eq(platformMemberships.schoolId, schoolId), eq(platformMemberships.status, "approved")),
    );
  const actor = (rows.find((row) => row.role === "Admin") ?? rows[0])?.personId;
  if (!actor) {
    throw new ProvisionalPurposeError(
      "学校に承認済みのメンバーがいないため、移行の担当者を決められません",
    );
  }
  return actor;
}

/** One event's purpose write, revision-guarded, with its change
 *  event — the platform's saveWithChange shape, in one
 *  transaction. A row whose revision has moved, or whose purpose
 *  was filled meanwhile, is left alone (the command stays
 *  idempotent). */
async function applyPurpose(
  platformDb: Db,
  schoolId: string,
  eventId: string,
  expectedRevision: number,
  purpose: string,
  actor: string,
): Promise<boolean> {
  return platformDb.transaction(async (tx) => {
    // The outbox's serialization lock, as in the platform's
    // appendChange: insert order and commit order must agree.
    await tx.execute(sql`select pg_advisory_xact_lock(727001)`);
    const updated = await tx
      .update(platformEvents)
      .set({
        purpose,
        revision: expectedRevision + 1,
        updatedBy: actor,
        updatedVia: "schedule",
      })
      .where(
        and(
          eq(platformEvents.schoolId, schoolId),
          eq(platformEvents.id, eventId),
          eq(platformEvents.revision, expectedRevision),
          isNull(platformEvents.purpose),
        ),
      )
      .returning({ id: platformEvents.id });
    if (updated.length === 0) return false;
    await tx.insert(platformOutbox).values({
      schoolId,
      kind: "event",
      entityId: eventId,
      revision: expectedRevision + 1,
      op: "upsert",
      actorUserId: actor,
      actorVia: "schedule",
    });
    return true;
  });
}
