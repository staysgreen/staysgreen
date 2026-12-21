import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import type { Mailer } from "@staysgreen/mailer";
import { sendEmail, inviteEmailMessage } from "@staysgreen/mailer";
import type { Repos } from "./repositories";
import type { AppEnv } from "./app";
import type { RetentionPolicy } from "./retention-policy";
import { canManage } from "./roles";
import { audit } from "./audit";
import { notify } from "./notify";
import { z } from "zod";

const createWorkspaceSchema = z.object({ name: z.string().min(1).max(100) });
const createInviteSchema = z.object({
  email: z.string().email().max(255),
  role: z.enum(["admin", "member", "viewer"]).default("member"),
});
const updateMemberSchema = z.object({ role: z.enum(["owner", "admin", "member", "viewer"]) });
const acceptInviteSchema = z.object({ token: z.string().min(10).max(200) });
const deleteWorkspaceSchema = z.object({ name: z.string().trim().min(1).max(100) });
const transferOwnershipSchema = z.object({ userId: z.guid() });
// Weekly digest settings; 0–6 follows getUTCDay() (0 = Sunday … 6 = Saturday).
// `retentionDays: null` means "fall back to the instance default".
const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    digestEnabled: z.boolean(),
    digestDay: z.number().int().min(0).max(6),
    retentionDays: z.number().int().min(1).max(3650).nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: "empty_body" });

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

export interface WorkspaceRouteOptions {
  /** Deployment-managed retention policy; absent = workspaces may edit. */
  retentionPolicy?: RetentionPolicy | null;
  /** Fallback when a workspace has no explicit retention override. */
  retentionDefaultDays?: number;
}

export function createWorkspaceRoutes(
  repos: Repos,
  mailer: Mailer | null,
  options: WorkspaceRouteOptions = {},
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const retentionDefaultDays = options.retentionDefaultDays ?? 14;

  /** Effective retention plus the deployment's editability decision. */
  function retentionView(
    workspaceDays: number | null,
    policy: { editable: boolean; hint?: string | null } | null,
  ) {
    return {
      days: workspaceDays ?? retentionDefaultDays,
      editable: policy?.editable ?? true,
      hint: policy?.hint ?? null,
    };
  }

  async function getRetentionPolicy(workspaceId: string) {
    return options.retentionPolicy ? options.retentionPolicy.get(workspaceId) : null;
  }

  app.get("/", async (c) => {
    const memberships = await repos.listWorkspacesForUser(c.get("userId"));
    // A workspace-pinned API token only sees its pinned workspace.
    const pinnedWorkspace = c.get("tokenWorkspaceId");
    if (pinnedWorkspace) {
      return c.json(memberships.filter((m) => m.workspace.id === pinnedWorkspace));
    }
    return c.json(memberships);
  });

  app.post("/", async (c) => {
    if (c.get("tokenWorkspaceId")) {
      return c.json(
        { error: "workspace_forbidden", message: "A workspace-pinned API token cannot create workspaces." },
        403,
      );
    }
    const body = createWorkspaceSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    const workspace = await repos.createWorkspace({ name: body.data.name });
    const member = await repos.addMember({ workspaceId: workspace.id, userId: c.get("userId"), role: "owner" });
    return c.json({ ...workspace, role: member.role }, 201);
  });

  // ---- workspace settings ----

  // Single workspace (any member): name, digest and retention settings.
  app.get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    const workspace = await repos.getWorkspace(id);
    if (!workspace) return c.json({ error: "not_found" }, 404);
    const policy = await getRetentionPolicy(id);
    return c.json({
      ...workspace,
      role: me.role,
      retention: retentionView(workspace.retentionDays, policy),
    });
  });

  // Workspace settings. Owner/admin only — viewers cannot change mail or retention.
  app.patch("/:id", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);

    const body = updateWorkspaceSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);

    const policy = await getRetentionPolicy(id);
    if (body.data.retentionDays !== undefined && policy && !policy.editable) {
      return c.json(
        {
          error: "setting_locked",
          message: policy.hint ?? "This setting is managed by your deployment.",
        },
        409,
      );
    }

    const previous = await repos.getWorkspace(id);
    if (!previous) return c.json({ error: "not_found" }, 404);
    const updated = await repos.updateWorkspace(id, body.data);
    if (!updated) return c.json({ error: "not_found" }, 404);

    if (
      body.data.retentionDays !== undefined &&
      updated.retentionDays !== previous.retentionDays
    ) {
      await audit(
        c,
        repos,
        "workspace.retention_updated",
        { type: "workspace", id },
        { from: previous.retentionDays, to: updated.retentionDays },
        { workspaceId: id },
      );
    }

    return c.json({
      ...updated,
      role: me.role,
      retention: retentionView(updated.retentionDays, policy),
    });
  });

  /**
   * Permanently deletes the workspace and every monitor, status page, channel,
   * maintenance window and member inside it (database-level cascades). The
   * caller must be an owner and type the workspace name to confirm.
   */
  app.delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (me.role !== "owner") return c.json({ error: "forbidden" }, 403);

    const workspace = await repos.getWorkspace(id);
    if (!workspace) return c.json({ error: "not_found" }, 404);

    const body = deleteWorkspaceSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    if (body.data.name.trim() !== workspace.name.trim()) {
      return c.json({ error: "name_mismatch" }, 400);
    }

    const deleted = await repos.deleteWorkspace(id);
    if (!deleted) return c.json({ error: "not_found" }, 404);
    return c.json({ deleted: true });
  });

  /**
   * Moves ownership to another member: the target becomes owner and the
   * current owner is demoted to admin in the same transaction.
   */
  app.post("/:id/transfer-ownership", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (me.role !== "owner") return c.json({ error: "forbidden" }, 403);

    const body = transferOwnershipSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    if (body.data.userId === c.get("userId")) return c.json({ error: "cannot_transfer_to_self" }, 400);

    const target = await repos.getMember(id, body.data.userId);
    if (!target) return c.json({ error: "not_found" }, 404);
    if (target.role === "owner") return c.json({ error: "already_owner" }, 409);

    const result = await repos.transferOwnership(id, c.get("userId"), body.data.userId);
    if (!result.target || !result.previous) return c.json({ error: "transfer_failed" }, 500);

    await audit(c, repos, "workspace.ownership_transferred", { type: "member", id: target.userId }, {
      fromUserId: c.get("userId"),
      toUserId: target.userId,
    });
    return c.json({ transferred: true, ownerId: target.userId, previousRole: result.previous.role });
  });

  // ---- members ----

  app.get("/:id/members", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const member = await repos.getMember(id, c.get("userId"));
    if (!member) return c.json({ error: "not_found" }, 404);
    return c.json(
      (await repos.listMembers(id)).map(({ member: m, user }) => ({
        userId: user.id,
        email: user.email,
        name: user.name,
        role: m.role,
        joinedAt: m.createdAt,
      })),
    );
  });

  app.delete("/:id/members/:memberUserId", async (c) => {
    const id = c.req.param("id");
    const memberUserId = c.req.param("memberUserId");
    if (!id || !memberUserId) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);
    if (memberUserId === c.get("userId")) return c.json({ error: "cannot_remove_yourself" }, 400);

    const target = await repos.getMember(id, memberUserId);
    if (!target) return c.json({ error: "not_found" }, 404);
    if (target.role === "owner") return c.json({ error: "cannot_remove_owner" }, 403);

    // e-mail is stored in metadata: it must survive the user row being deleted
    const targetUser = await repos.getUserById(memberUserId);
    const removed = await repos.removeMember(id, memberUserId);
    if (!removed) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "member.removed", { type: "member", id: memberUserId }, {
      email: targetUser?.email ?? null,
      role: target.role,
    });
    return c.json({ removed: true });
  });

  // Changes a member's role. Owner/admin only; admins cannot touch owners or
  // grant the owner role; the last owner cannot demote themselves.
  app.patch("/:id/members/:memberUserId", async (c) => {
    const id = c.req.param("id");
    const memberUserId = c.req.param("memberUserId");
    if (!id || !memberUserId) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);

    const body = updateMemberSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);

    const target = await repos.getMember(id, memberUserId);
    if (!target) return c.json({ error: "not_found" }, 404);

    // non-owners cannot modify an owner's role (incl. promoting themselves)
    if (target.role === "owner" && me.role !== "owner") {
      return c.json({ error: "cannot_change_owner" }, 403);
    }
    // only owners can grant the owner role
    if (body.data.role === "owner" && me.role !== "owner") {
      return c.json({ error: "cannot_grant_owner" }, 403);
    }
    // last-owner protection: demoting yourself must leave another owner behind
    if (memberUserId === c.get("userId") && me.role === "owner" && body.data.role !== "owner") {
      const owners = await repos.countOwners(id);
      if (owners <= 1) return c.json({ error: "last_owner" }, 409);
    }

    const updated = await repos.updateMemberRole(id, memberUserId, body.data.role);
    if (!updated) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "member.role_changed", { type: "member", id: memberUserId }, {
      previousRole: target.role,
      role: updated.role,
    });
    const targetUser = await repos.getUserById(memberUserId);
    await notify(c, repos, {
      type: "member.role_changed",
      title: `${targetUser?.name ?? targetUser?.email ?? "A member"}'s role changed`,
      body: `Changed from ${target.role} to ${updated.role}.`,
      link: "/workspaces",
    });
    return c.json({
      userId: updated.userId,
      role: updated.role,
      joinedAt: updated.createdAt,
    });
  });

  // ---- invites ----

  app.get("/:id/invites", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);

    const now = Date.now();
    return c.json(
      (await repos.listInvites(id)).map(({ invite, inviterEmail, inviterName }) => {
        // UI-facing state: pending invites are active until they expire;
        // accepted ones count as used.
        const state =
          invite.status === "accepted" ? "used" : invite.expiresAt.getTime() < now ? "expired" : "active";
        return {
          id: invite.id,
          email: invite.email,
          role: invite.role,
          status: invite.status,
          state,
          invitedByEmail: inviterEmail,
          invitedByName: inviterName,
          expiresAt: invite.expiresAt,
          createdAt: invite.createdAt,
          // the token is only meaningful while the invite can still be accepted
          ...(state === "active" ? { inviteUrl: `/invite?token=${invite.token}` } : {}),
        };
      }),
    );
  });

  app.post("/:id/invites", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);

    const body = createInviteSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);

    const existingMember = await repos.getUserByEmail(body.data.email);
    if (existingMember && (await repos.getMember(id, existingMember.id))) {
      return c.json({ error: "already_a_member" }, 409);
    }

    const token = randomBytes(24).toString("hex");
    const invite = await repos.createInvite({
      workspaceId: id,
      email: body.data.email.toLowerCase(),
      role: body.data.role,
      token,
      invitedBy: c.get("userId"),
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    });

    const workspace = await repos.getWorkspace(id);
    const workspaceName = workspace?.name ?? "a workspace";
    const inviteUrl = `/invite?token=${token}`;

    let emailed = false;
    if (mailer) {
      const message = inviteEmailMessage(workspaceName, body.data.role, inviteUrl);
      emailed = (await sendEmail(mailer, body.data.email, message)).ok;
    }

    await audit(c, repos, "invite.created", { type: "invite", id: invite.id }, {
      email: invite.email,
      role: invite.role,
    });
    return c.json({ ...invite, inviteUrl, emailed }, 201);
  });

  app.delete("/:id/invites/:inviteId", async (c) => {
    const id = c.req.param("id");
    const inviteId = c.req.param("inviteId");
    if (!id || !inviteId) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);

    const row = (await repos.listInvites(id)).find((i) => i.invite.id === inviteId);
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.invite.status !== "pending") return c.json({ error: "invite_already_used" }, 409);
    await repos.setInviteStatus(inviteId, "revoked");
    await audit(c, repos, "invite.revoked", { type: "invite", id: inviteId }, {
      email: row.invite.email,
      role: row.invite.role,
    });
    return c.json({ revoked: true });
  });

  // Admin+ only: the workspace activity feed (newest first, created_at cursor).
  // member/viewer get 403 — the dashboard never renders the section for them.
  app.get("/:id/audit-logs", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const me = await repos.getMember(id, c.get("userId"));
    if (!me) return c.json({ error: "not_found" }, 404);
    if (!canManage(me.role)) return c.json({ error: "forbidden" }, 403);

    const limitParam = Number(c.req.query("limit") ?? "50");
    const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 50;
    const beforeParam = c.req.query("before");
    let before: Date | undefined;
    if (beforeParam !== undefined) {
      const ts = Date.parse(beforeParam);
      if (Number.isNaN(ts)) return c.json({ error: "invalid_before" }, 400);
      before = new Date(ts);
    }
    return c.json(await repos.listAuditLogs(id, { limit, before }));
  });

  return app;
}
