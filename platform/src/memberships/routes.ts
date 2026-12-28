import { todayString } from "../auth/membership.js";
import { Router, type Response } from "express";
import { z } from "zod";
import type { AuthConfig } from "../auth/config.js";
import { AuthError } from "../auth/errors.js";
import { requireMember, requireSchoolAdmin } from "../auth/guards.js";
import type { AuthStore } from "../db/authStore.js";
import {
  MembershipConflictError,
  MembershipNotFoundError,
  MembershipReferenceError,
  MembershipValidationError,
  type MembershipAdminStore,
} from "../db/membershipAdmin.js";
import type { Product, Role } from "../db/schema.js";

/**
 * The membership administration API (Issue #128):
 * /platform/api/v1/members*. Only an administrator of the session's
 * school (Admin in either product, D-4) may use it, and the school
 * is always the session's own — there is no school parameter, so a
 * request can only ever reach the caller's school's memberships
 * (tenant isolation). Invitations carry no email sending: the
 * administrator passes the login URL to the invitee themselves.
 *
 * The one exception is GET /members/roster (Issue #380), open to
 * every current member: who can use a product at the school, by
 * person id and name alone — no address, role or status. Schedule
 * needs it to tell a shared task's registrant who has not finished.
 */
export interface MembersRouterDeps {
  config: AuthConfig;
  authStore: AuthStore;
  membershipStore: MembershipAdminStore;
}

function handleError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof MembershipNotFoundError) {
    res.status(404).json({ error: "見つかりません" });
    return;
  }
  if (error instanceof MembershipConflictError) {
    res.status(409).json({ error: error.message });
    return;
  }
  if (error instanceof MembershipReferenceError || error instanceof MembershipValidationError) {
    res.status(400).json({ error: error.message });
    return;
  }
  res.status(500).json({ error: "サーバーエラーが発生しました" });
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new AuthError(400, "入力が正しくありません");
  }
  return parsed.data;
}

const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const roleEntrySchema = z.object({
  product: z.enum(["schedule", "timetable"]),
  role: z.enum(["Admin", "Editor", "Viewer"]),
});

const inviteSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).optional(),
  roles: z.array(roleEntrySchema).optional(),
  startsOn: dateStringSchema.optional(),
});

const bulkSchema = z.strictObject({
  preview: z.boolean(),
  approve: z.boolean(),
  startsOn: z.iso
    .date()
    .min(10)
    .refine((d) => !d.startsWith("0000"))
    .optional(),
  rows: z
    .array(
      z.strictObject({
        email: z.string().trim(),
        name: z.string().trim(),
        extraColumns: z.boolean().optional(),
        roles: z
          .array(roleEntrySchema.strict())
          .max(2)
          .refine((rs) => new Set(rs.map((r) => r.product)).size === rs.length),
        teacherId: z.string().min(1).optional(),
      }),
    )
    .min(1),
});

const endSchema = z.object({
  endsOn: dateStringSchema,
});

const setRoleSchema = z.object({
  product: z.enum(["schedule", "timetable"]),
  role: z.enum(["Admin", "Editor", "Viewer"]).nullable(),
});

const rosterQuerySchema = z.object({ product: z.enum(["schedule", "timetable"]) });

const setTeacherSchema = z.object({
  teacherId: z.string().min(1).nullable(),
});

export function createMembersRouter(deps: MembersRouterDeps): Router {
  const router = Router();
  const store = deps.membershipStore;

  router.get("/members", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const items = await store.listMembers(claims.schoolId);
      res.json({ items });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.get("/members/roster", async (req, res) => {
    try {
      const { claims } = await requireMember(deps, req);
      const { product } = parseBody(rosterQuerySchema, req.query);
      res.json({ items: await store.listRoster(claims.schoolId, product) });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/members/bulk", async (req, res) => {
    try {
      const {
        claims: { schoolId, personId },
      } = await requireSchoolAdmin(deps, req);
      const { preview, approve, rows, startsOn = todayString() } = parseBody(bulkSchema, req.body);
      // Open-ended enrolments overlap any period ending on or after the start.
      const existing = new Set(
        (await store.listMembers(schoolId))
          .filter((m) => !m.endsOn || m.endsOn >= startsOn)
          .map((m) => m.email.toLowerCase()),
      );
      const staff = preview
        ? await store.staffCandidates(
            schoolId,
            rows.map((r) => r.name),
          )
        : [];
      const seen = new Set<string>();
      const items = [];
      for (const row of rows) {
        const key = row.email.toLowerCase();
        const reason = row.extraColumns
          ? "列が多すぎます（メールアドレスと名前の2列）"
          : !inviteSchema.shape.email.safeParse(row.email).success
            ? "メールアドレスの形式が正しくありません"
            : !row.name
              ? "名前がありません"
              : existing.has(key)
                ? "所属済み"
                : seen.has(key)
                  ? "名簿内でメールアドレスが重複しています"
                  : null;
        if (reason) {
          items.push({ reason });
          continue;
        }
        seen.add(key);
        if (preview) {
          items.push({ candidates: staff.filter((s) => s.name === row.name) });
          continue;
        }
        try {
          const member = await store.inviteMember(personId, schoolId, {
            email: row.email,
            name: row.name,
            roles: row.roles,
            startsOn,
            approve,
            ...(row.teacherId ? { teacherId: row.teacherId } : {}),
          });
          items.push({ member });
        } catch (error) {
          if (!(
            error instanceof MembershipConflictError || error instanceof MembershipReferenceError
          ))
            throw error;
          items.push({ reason: error.message });
        }
      }
      res.json({ items, startsOn });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/members/invite", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const input = parseBody(inviteSchema, req.body);
      const roles = (input.roles ?? []).map((r) => ({
        product: r.product as Product,
        role: r.role as Role,
      }));
      if (new Set(roles.map((r) => r.product)).size !== roles.length) {
        throw new AuthError(400, "入力が正しくありません");
      }
      const view = await store.inviteMember(claims.personId, claims.schoolId, {
        email: input.email,
        ...(input.name !== undefined ? { name: input.name } : {}),
        roles,
        ...(input.startsOn !== undefined ? { startsOn: input.startsOn } : {}),
      });
      res.status(201).json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/members/:membershipId/approve", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const view = await store.approveMember(
        claims.personId,
        claims.schoolId,
        req.params.membershipId as string,
      );
      res.json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/members/:membershipId/suspend", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const view = await store.suspendMember(
        claims.personId,
        claims.schoolId,
        req.params.membershipId as string,
      );
      res.json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/members/:membershipId/unsuspend", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const view = await store.unsuspendMember(
        claims.personId,
        claims.schoolId,
        req.params.membershipId as string,
      );
      res.json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/members/:membershipId/end", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const input = parseBody(endSchema, req.body);
      const view = await store.endMember(
        claims.personId,
        claims.schoolId,
        req.params.membershipId as string,
        input.endsOn,
      );
      res.json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.put("/members/:membershipId/roles", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const input = parseBody(setRoleSchema, req.body);
      const view = await store.setMemberRole(
        claims.personId,
        claims.schoolId,
        req.params.membershipId as string,
        input.product as Product,
        input.role as Role | null,
      );
      res.json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.put("/members/:membershipId/teacher", async (req, res) => {
    try {
      const { claims } = await requireSchoolAdmin(deps, req);
      const input = parseBody(setTeacherSchema, req.body);
      const view = await store.setMemberTeacher(
        claims.personId,
        claims.schoolId,
        req.params.membershipId as string,
        input.teacherId,
      );
      res.json(view);
    } catch (error) {
      handleError(res, error);
    }
  });

  return router;
}
