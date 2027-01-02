import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  auditLog,
  memberships,
  persons,
  platformAdmins,
  productEntitlements,
  productRoles,
  schools,
  type Membership,
  type Person,
  type Product,
  type ProductEntitlement,
  type ProductRole,
  type School,
} from "./schema.js";

/**
 * Data access for the login flow (Issue #5). Persons and memberships are
 * platform-level records (a person is not owned by one school), so they
 * cannot go through tenantDb; like every other raw-client use, the queries
 * themselves stay inside src/db and the auth layer works against this
 * narrow store interface.
 */
export interface AuthStore {
  findPersonByEmail(email: string): Promise<Person | undefined>;
  findPersonByGoogleId(googleId: string): Promise<Person | undefined>;
  findPersonById(id: string): Promise<Person | undefined>;
  listMemberships(personId: string): Promise<Membership[]>;
  findSchool(schoolId: string): Promise<School | undefined>;
  findSchoolBySlug(slug: string): Promise<School | undefined>;
  findSchoolsByIds(schoolIds: string[]): Promise<School[]>;
  /** Every school on the platform, by name (Issue #417, operators only). */
  listSchools(): Promise<School[]>;
  isPlatformAdmin(personId: string): Promise<boolean>;
  findProductRole(membershipId: string, product: Product): Promise<ProductRole | undefined>;
  /**
   * The entitlement in force on `today` for a school and product, or
   * undefined. A school can hold several rows for one product over
   * time (a cancelled contract, then a new one), so validity is part
   * of the query itself; picking any single row with limit 1 and no
   * order would leave the answer to chance.
   */
  findValidEntitlement(
    schoolId: string,
    product: Product,
    today: string,
  ): Promise<ProductEntitlement | undefined>;
  linkGoogleId(personId: string, googleId: string): Promise<void>;
  /**
   * Replaces the person's password hash and its marks (Issue #140)
   * in one update, so they can never drift: the change-required
   * flag, and the school scope the password may open (restricted,
   * and the one school it still opens — null when an operator set
   * it, meaning no school at all). The service decides the whole
   * state for each way a password gets set; the store just writes
   * it atomically with the hash it belongs to.
   */
  setPasswordHash(
    personId: string,
    passwordHash: string,
    marks: {
      passwordChangeRequired: boolean;
      passwordScopeRestricted: boolean;
      passwordScopeSchoolId: string | null;
    },
  ): Promise<void>;
  appendAudit(entry: {
    schoolId?: string | null;
    personId?: string | null;
    action: string;
    target: string;
    summary: string;
  }): Promise<void>;
}

export function createAuthStore(db: Db): AuthStore {
  return {
    async findPersonByEmail(email) {
      const rows = await db
        .select()
        .from(persons)
        .where(sql`lower(${persons.email}) = ${email.toLowerCase()}`)
        .limit(1);
      return rows[0];
    },

    async findPersonByGoogleId(googleId) {
      const rows = await db.select().from(persons).where(eq(persons.googleId, googleId)).limit(1);
      return rows[0];
    },

    async findPersonById(id) {
      const rows = await db.select().from(persons).where(eq(persons.id, id)).limit(1);
      return rows[0];
    },

    async listMemberships(personId) {
      return db.select().from(memberships).where(eq(memberships.personId, personId));
    },

    async findSchool(schoolId) {
      const rows = await db.select().from(schools).where(eq(schools.schoolId, schoolId)).limit(1);
      return rows[0];
    },

    async findSchoolBySlug(slug) {
      const rows = await db.select().from(schools).where(eq(schools.slug, slug)).limit(1);
      return rows[0];
    },

    async findSchoolsByIds(schoolIds) {
      if (schoolIds.length === 0) return [];
      return db.select().from(schools).where(inArray(schools.schoolId, schoolIds));
    },

    async listSchools() {
      return db.select().from(schools).orderBy(asc(schools.name), asc(schools.schoolId));
    },

    async isPlatformAdmin(personId) {
      const rows = await db
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.personId, personId))
        .limit(1);
      return rows.length > 0;
    },

    async findProductRole(membershipId, product) {
      const rows = await db
        .select()
        .from(productRoles)
        .where(and(eq(productRoles.membershipId, membershipId), eq(productRoles.product, product)))
        .limit(1);
      return rows[0];
    },

    async findValidEntitlement(schoolId, product, today) {
      const rows = await db
        .select()
        .from(productEntitlements)
        .where(
          and(
            eq(productEntitlements.schoolId, schoolId),
            eq(productEntitlements.product, product),
            eq(productEntitlements.status, "active"),
            lte(productEntitlements.startsOn, today),
            or(isNull(productEntitlements.endsOn), gte(productEntitlements.endsOn, today)),
          ),
        )
        .orderBy(desc(productEntitlements.startsOn))
        .limit(1);
      return rows[0];
    },

    async linkGoogleId(personId, googleId) {
      await db.update(persons).set({ googleId }).where(eq(persons.id, personId));
    },

    async setPasswordHash(personId, passwordHash, marks) {
      await db
        .update(persons)
        .set({
          passwordHash,
          passwordChangeRequired: marks.passwordChangeRequired,
          passwordScopeRestricted: marks.passwordScopeRestricted,
          passwordScopeSchoolId: marks.passwordScopeSchoolId,
        })
        .where(eq(persons.id, personId));
    },

    async appendAudit(entry) {
      await db.insert(auditLog).values({
        id: randomUUID(),
        schoolId: entry.schoolId ?? null,
        personId: entry.personId ?? null,
        action: entry.action,
        target: entry.target,
        summary: entry.summary,
      });
    },
  };
}
