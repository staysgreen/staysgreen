/**
 * Data access layer. All drizzle calls live here so route handlers can be
 * unit-tested with fake repositories, and repositories can be integration
 * tested against real PostgreSQL (CI).
 *
 * Ownership is workspace-based: monitors and status pages belong to a
 * workspace; access is granted via workspace_members roles.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Database } from "@staysgreen/db";
import {
  apiTokens,
  auditLogs,
  authEvents,
  checks,
  incidentTemplates,
  incidents,
  maintenanceWindows,
  monitorNotificationChannels,
  monitors,
  notificationChannels,
  notificationDeliveries,
  statusPageDomains,
  statusPageGroups,
  statusPageMonitors,
  statusPages,
  mcpAuthCodes,
  mcpClients,
  mcpTokens,
  mcpToolCalls,
  type ApiToken,
  type NewApiToken,
  type McpAuthCode,
  type McpClient,
  type McpToken,
  type McpToolCall,
  type NewMcpAuthCode,
  type NewMcpClient,
  type NewMcpToken,
  type NewMcpToolCall,
  emailVerificationTokens,
  passwordResetTokens,
  userEvents,
  userRecoveryCodes,
  userSessions,
  twoFactorChallenges,
  users,
  workspaceInvites,
  workspaceMembers,
  workspaces,
  type HttpAssertion,
  type MaintenanceWindow,
  type Monitor,
  type Incident,
  type IncidentTemplate,
  type NotificationChannel,
  type NotificationDelivery,
  type StatusPage,
  type StatusPageDomain,
  type StatusPageSubscriber,
  type StatusPageGroup,
  type EmailVerificationToken,
  type PasswordResetToken,
  type TwoFactorChallenge,
  type User,
  type UserEvent,
  type UserSession,
  type Workspace,
  type WorkspaceInvite,
  type WorkspaceMember,
  type NewAuthEvent,
  type NewUserEvent,
} from "@staysgreen/db";
import type { z } from "zod";
import type {
  AnalyticsRange,
  DailyUptimeBucket,
  MonitorAnalytics,
  PublicIncident,
  PublicPostmortemIncident,
  UptimeBucket,
  UptimeWindow,
  UptimeWindows,
} from "@staysgreen/db";
import type { IncidentUpdateItem, IncidentUpdateStatus } from "@staysgreen/db";
import {
  decrementRateLimitBucket,
  incrementRateLimitBucket,
  getMonitorAnalytics as getMonitorAnalyticsOp,
  resetRateLimitBuckets,
  getMonitorDailyUptime,
  getMonitorUptimeWindows,
  getPublicPostmortem as getPublicPostmortemOp,
  getUptimeBuckets,
  listMonitorRegionStates,
  listPublicIncidents,
  type RegionStateSnapshot,
} from "@staysgreen/db";
import {
  listPublicMaintenanceNotices as listPublicMaintenanceNoticesOp,
  listUpcomingMaintenance as listUpcomingMaintenanceOp,
  type PublicMaintenanceNotice,
  type UpcomingMaintenance,
} from "@staysgreen/db";
import { recordPushEvent as recordPushEventOp } from "@staysgreen/db";
import { applyPushEvent, type PushEvent, type PushEventPatch } from "@staysgreen/schedule";
import {
  listIncidentUpdates as listIncidentUpdatesOp,
  insertIncidentUpdate as insertIncidentUpdateOp,
  confirmSubscriberByToken,
  findSubscriberByEmail,
  unsubscribeSubscriberByToken,
  upsertSubscriber,
  type SubscriberConfirmState,
  countStatusPageSubscribers,
  countStatusPageSubscribersFiltered,
  deleteStatusPageSubscriber,
  getStatusPageSubscriber,
  listStatusPageSubscribers,
  listStatusPageSubscribersForExport,
  unsubscribeStatusPageSubscriber,
  type StatusPageSubscriberAdminRow,
  type StatusPageSubscriberStatusFilter,
  type SubscriberCounts,
  addEmailSuppression,
  deleteEmailSuppression,
  findSuppressedEmails,
  getEmailSuppression,
  isEmailSuppressed,
  listEmailSuppressions,
  type EmailSuppression,
  type EmailSuppressionView,
} from "@staysgreen/db";
import {
  WORKER_LIVENESS_ALERT_KEY,
  ensureSystemAlertState as ensureSystemAlertStateOp,
  getSystemAlertState as getSystemAlertStateOp,
  getSystemMonitorStats as getSystemMonitorStatsOp,
  listWorkerHeartbeats as listWorkerHeartbeatsOp,
  markSystemAlertNotified as markSystemAlertNotifiedOp,
  transitionSystemAlertStatus as transitionSystemAlertStatusOp,
  type SystemAlertStateRecord,
  type SystemAlertStatus,
  type SystemMonitorStats,
  type WorkerHeartbeatRecord,
} from "@staysgreen/db";
import type { createMonitorSchema, updateMonitorSchema } from "./validation";
import type { WorkspaceConfigApplyPlan } from "./config-transfer";
import type { NotificationDeliveryRecordInput } from "@staysgreen/notifications";

/** Input subset shared by the regular create route and workspace-config import. */
interface MonitorInsertInput {
  name: string;
  type: Monitor["type"];
  target?: string;
  port?: number | null;
  intervalSeconds: number;
  timeoutSeconds: number;
  failureThreshold: number;
  /** Distinct failed regions required before down (default 1; push stays 1). */
  minFailedRegions?: number;
  responseTimeThresholdMs?: number | null;
  responseTimeThresholdConsecutive?: number;
  notifyEmail?: string | null;
  slackWebhookUrl?: string | null;
  telegramChatId?: string | null;
  expiryReminderDays?: number | null;
  ignoreTlsErrors?: boolean | null;
  graceSeconds?: number | null;
  cronExpression?: string | null;
  cronTimezone?: string | null;
  maxRunSeconds?: number | null;
  keyword?: string | null;
  invertKeyword?: boolean | null;
  dnsRecordType?: string | null;
  dnsExpectedValue?: string | null;
  grpcService?: string | null;
  grpcTls?: boolean | null;
  whoisServer?: string | null;
  smtpStartTls?: boolean | null;
  httpMethod?: string | null;
  httpHeaders?: Record<string, string> | null;
  httpBody?: string | null;
  httpExpectedStatus?: string | null;
  httpAssertions?: HttpAssertion[] | null;
  alertReminderMinutes?: number | null;
  maxReminders?: number;
  escalationChannelId?: string | null;
}

/**
 * Shared insert-value mapping for monitors (create route + config import).
 * Keeps the type-specific column invariants in one place.
 */
function monitorInsertValues(
  workspaceId: string,
  createdBy: string | null,
  body: MonitorInsertInput,
  options: {
    status?: Monitor["status"];
    pushToken?: string | null;
    escalationChannelId?: string | null;
  } = {},
) {
  return {
    userId: createdBy,
    workspaceId,
    name: body.name,
    type: body.type,
    // push monitors have no target; the row keeps a fixed placeholder
    target: body.type === "push" ? "push" : (body.target ?? ""),
    port: body.port ?? null,
    intervalSeconds: body.intervalSeconds,
    timeoutSeconds: body.timeoutSeconds,
    failureThreshold: body.failureThreshold,
    minFailedRegions: body.minFailedRegions ?? 1,
    responseTimeThresholdMs: body.responseTimeThresholdMs ?? null,
    responseTimeThresholdConsecutive: body.responseTimeThresholdConsecutive ?? 3,
    ...(options.status ? { status: options.status } : {}),
    notifyEmail: body.notifyEmail ?? null,
    slackWebhookUrl: body.slackWebhookUrl ?? null,
    telegramChatId: body.telegramChatId ?? null,
    expiryReminderDays: body.expiryReminderDays ?? null,
    ignoreTlsErrors: body.ignoreTlsErrors ?? false,
    keyword: body.keyword ?? null,
    invertKeyword: body.invertKeyword ?? false,
    // push-only: token generated on create unless an import restores one
    pushToken: body.type === "push" ? (options.pushToken ?? crypto.randomUUID()) : null,
    graceSeconds: body.type === "push" ? (body.graceSeconds ?? null) : null,
    cronExpression: body.type === "push" ? (body.cronExpression ?? null) : null,
    cronTimezone:
      body.type === "push" && body.cronExpression
        ? (body.cronTimezone ?? "UTC")
        : null,
    maxRunSeconds: body.type === "push" ? (body.maxRunSeconds ?? null) : null,
    dnsRecordType: body.dnsRecordType ?? null,
    dnsExpectedValue: body.dnsExpectedValue ?? null,
    // type-specific new-check fields (grpc/whois/smtp); non-matching types
    // keep defaults/null
    grpcService: body.type === "grpc" ? (body.grpcService ?? null) : null,
    grpcTls: body.type === "grpc" ? (body.grpcTls ?? false) : false,
    whoisServer: body.type === "whois" ? (body.whoisServer ?? null) : null,
    smtpStartTls: body.type === "smtp" ? (body.smtpStartTls ?? false) : false,
    // http + websocket advanced request fields; non-http/websocket rows stay
    // null and httpMethod defaults to an explicit "GET" (schema default null)
    httpMethod: body.type === "http" ? (body.httpMethod ?? "GET") : null,
    httpHeaders:
      body.type === "http" || body.type === "websocket" ? (body.httpHeaders ?? null) : null,
    httpBody: body.type === "http" ? (body.httpBody ?? null) : null,
    httpExpectedStatus: body.type === "http" ? (body.httpExpectedStatus ?? null) : null,
    httpAssertions: body.type === "http" ? (body.httpAssertions ?? null) : null,
    alertReminderMinutes: body.alertReminderMinutes ?? null,
    maxReminders: body.maxReminders ?? 3,
    escalationChannelId:
      options.escalationChannelId !== undefined
        ? options.escalationChannelId
        : (body.escalationChannelId ?? null),
  };
}

export type Repos = ReturnType<typeof createRepositories>;

/** One audit-trail entry as served to the dashboard. */
export interface AuditLogEntry {
  id: string;
  userId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
  /** Actor's current identity — null once the user row is deleted. */
  actorEmail: string | null;
  actorName: string | null;
}

/** Workspace owner/admin recipient for system health notifications. */
export interface WorkspaceAdminContact {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  email: string;
  name: string | null;
  role: string;
}

/** One in-app notification event as served to the dashboard bell. */
export interface UserEventEntry {
  id: string;
  workspaceId: string;
  /** Dotted event name, e.g. "incident.opened", "invite.accepted". */
  type: string;
  title: string;
  body: string | null;
  /** Dashboard-relative path to act on (null = no link). */
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export function createRepositories(db: Database["db"]) {
  return {
    async getUserByEmail(email: string): Promise<User | null> {
      const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      return rows[0] ?? null;
    },

    async getUserById(id: string): Promise<User | null> {
      const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      return rows[0] ?? null;
    },

    async insertUser(values: {
      email: string;
      passwordHash: string | null;
      name?: string | null;
      emailVerifiedAt?: Date | null;
    }): Promise<User> {
      const rows = await db.insert(users).values(values).returning();
      return rows[0]!;
    },

    async updateUser(id: string, patch: { name?: string | null }): Promise<User | null> {
      const rows = await db.update(users).set(patch).where(eq(users.id, id)).returning();
      return rows[0] ?? null;
    },

    async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
      const rows = await db.update(users).set({ passwordHash }).where(eq(users.id, id)).returning();
      return rows.length > 0;
    },

    /** Stamps email_verified_at once; idempotent (already verified stays unchanged). */
    async markEmailVerified(id: string): Promise<boolean> {
      const rows = await db
        .update(users)
        .set({ emailVerifiedAt: new Date() })
        .where(and(eq(users.id, id), isNull(users.emailVerifiedAt)))
        .returning({ id: users.id });
      return rows.length > 0;
    },

    // ---- account security tokens (password reset / e-mail verification) ----

    /**
     * Issues a password-reset token, replacing any previous token for the
     * user and pruning expired rows opportunistically.
     */
    async createPasswordResetToken(values: {
      userId: string;
      tokenHash: string;
      expiresAt: Date;
    }): Promise<void> {
      await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, values.userId));
      await db.delete(passwordResetTokens).where(lt(passwordResetTokens.expiresAt, new Date()));
      await db.insert(passwordResetTokens).values(values);
    },

    async getPasswordResetTokenByHash(tokenHash: string): Promise<PasswordResetToken | null> {
      const rows = await db
        .select()
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.tokenHash, tokenHash))
        .limit(1);
      return rows[0] ?? null;
    },

    /** Atomically marks a reset token used; false when already used or missing. */
    async consumePasswordResetToken(id: string): Promise<boolean> {
      const rows = await db
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResetTokens.id, id), isNull(passwordResetTokens.usedAt)))
        .returning({ id: passwordResetTokens.id });
      return rows.length > 0;
    },

    async deletePasswordResetTokensForUser(userId: string): Promise<void> {
      await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
    },

    /**
     * Issues an e-mail-verification token, replacing any previous token for
     * the user and pruning expired rows opportunistically.
     */
    async createEmailVerificationToken(values: {
      userId: string;
      tokenHash: string;
      expiresAt: Date;
    }): Promise<void> {
      await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, values.userId));
      await db.delete(emailVerificationTokens).where(lt(emailVerificationTokens.expiresAt, new Date()));
      await db.insert(emailVerificationTokens).values(values);
    },

    async getEmailVerificationTokenByHash(tokenHash: string): Promise<EmailVerificationToken | null> {
      const rows = await db
        .select()
        .from(emailVerificationTokens)
        .where(eq(emailVerificationTokens.tokenHash, tokenHash))
        .limit(1);
      return rows[0] ?? null;
    },

    /** Atomically marks a verification token used; false when already used or missing. */
    async consumeEmailVerificationToken(id: string): Promise<boolean> {
      const rows = await db
        .update(emailVerificationTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(emailVerificationTokens.id, id), isNull(emailVerificationTokens.usedAt)))
        .returning({ id: emailVerificationTokens.id });
      return rows.length > 0;
    },

    async deleteEmailVerificationTokensForUser(userId: string): Promise<void> {
      await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, userId));
    },


    // ---- two-factor authentication ----

    /** Stores a fresh pending enrollment secret (not yet active). */
    async setTwoFactorPending(id: string, secret: string, expiresAt: Date): Promise<boolean> {
      const rows = await db
        .update(users)
        .set({
          twoFactorPendingSecret: secret,
          twoFactorPendingExpiresAt: expiresAt,
        })
        .where(eq(users.id, id))
        .returning();
      return rows.length > 0;
    },

    /** Promotes the verified pending secret to active 2FA. */
    async activateTwoFactor(id: string, secret: string): Promise<boolean> {
      const rows = await db
        .update(users)
        .set({
          twoFactorSecret: secret,
          twoFactorEnabledAt: new Date(),
          twoFactorPendingSecret: null,
          twoFactorPendingExpiresAt: null,
        })
        .where(eq(users.id, id))
        .returning();
      return rows.length > 0;
    },

    /** Disables 2FA and clears any pending enrollment. */
    async clearTwoFactor(id: string): Promise<boolean> {
      const rows = await db
        .update(users)
        .set({
          twoFactorSecret: null,
          twoFactorEnabledAt: null,
          twoFactorPendingSecret: null,
          twoFactorPendingExpiresAt: null,
        })
        .where(eq(users.id, id))
        .returning();
      return rows.length > 0;
    },

    /** Replaces all recovery codes for a user (stores hashes only). */
    async replaceRecoveryCodes(userId: string, codeHashes: string[]): Promise<void> {
      await db.transaction(async (tx) => {
        await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId));
        if (codeHashes.length > 0) {
          await tx
            .insert(userRecoveryCodes)
            .values(codeHashes.map((codeHash) => ({ userId, codeHash })));
        }
      });
    },

    /** Atomically marks one unused recovery code as used; false if already used/unknown. */
    async consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
      const rows = await db
        .update(userRecoveryCodes)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(userRecoveryCodes.userId, userId),
            eq(userRecoveryCodes.codeHash, codeHash),
            isNull(userRecoveryCodes.usedAt),
          ),
        )
        .returning();
      return rows.length > 0;
    },

    async countUnusedRecoveryCodes(userId: string): Promise<number> {
      const rows = await db
        .select({ id: userRecoveryCodes.id })
        .from(userRecoveryCodes)
        .where(and(eq(userRecoveryCodes.userId, userId), isNull(userRecoveryCodes.usedAt)));
      return rows.length;
    },

    async deleteRecoveryCodes(userId: string): Promise<void> {
      await db.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId));
    },

    // ---- pending two-factor login challenges ----

    async createTwoFactorChallenge(values: {
      userId: string;
      tokenHash: string;
      source: string;
      expiresAt: Date;
      userAgent: string | null;
      ip: string | null;
    }): Promise<TwoFactorChallenge> {
      const rows = await db.insert(twoFactorChallenges).values(values).returning();
      return rows[0]!;
    },

    async getTwoFactorChallengeByTokenHash(tokenHash: string): Promise<TwoFactorChallenge | null> {
      const rows = await db
        .select()
        .from(twoFactorChallenges)
        .where(eq(twoFactorChallenges.tokenHash, tokenHash))
        .limit(1);
      return rows[0] ?? null;
    },

    /** Increments the failure counter and returns the new value. */
    async incrementTwoFactorChallengeFailures(id: string): Promise<number> {
      const rows = await db
        .update(twoFactorChallenges)
        .set({ failedAttempts: sql`${twoFactorChallenges.failedAttempts} + 1` })
        .where(eq(twoFactorChallenges.id, id))
        .returning();
      return rows[0]?.failedAttempts ?? 0;
    },

    /** Single-use claim: only succeeds while unused and unexpired. */
    async useTwoFactorChallenge(id: string): Promise<boolean> {
      const rows = await db
        .update(twoFactorChallenges)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(twoFactorChallenges.id, id),
            isNull(twoFactorChallenges.usedAt),
            gt(twoFactorChallenges.expiresAt, new Date()),
          ),
        )
        .returning();
      return rows.length > 0;
    },

    async deleteTwoFactorChallenges(userId: string): Promise<void> {
      await db.delete(twoFactorChallenges).where(eq(twoFactorChallenges.userId, userId));
    },

    /** Removes expired pending challenges for a user (keeps the table bounded). */
    async pruneExpiredTwoFactorChallenges(userId: string, now = new Date()): Promise<void> {
      await db
        .delete(twoFactorChallenges)
        .where(and(eq(twoFactorChallenges.userId, userId), lt(twoFactorChallenges.expiresAt, now)));
    },

    // ---- login sessions ----

    async createSession(values: {
      userId: string;
      expiresAt: Date;
      userAgent: string | null;
      ip: string | null;
    }): Promise<UserSession> {
      const rows = await db.insert(userSessions).values(values).returning();
      return rows[0]!;
    },

    async getSession(id: string): Promise<UserSession | null> {
      const rows = await db.select().from(userSessions).where(eq(userSessions.id, id)).limit(1);
      return rows[0] ?? null;
    },

    async listActiveSessions(userId: string): Promise<UserSession[]> {
      return db
        .select()
        .from(userSessions)
        .where(
          and(
            eq(userSessions.userId, userId),
            isNull(userSessions.revokedAt),
            gt(userSessions.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(userSessions.lastSeenAt));
    },

    async revokeSession(id: string, userId: string): Promise<boolean> {
      const rows = await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.id, id), eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
        .returning();
      return rows.length > 0;
    },

    /** Revokes every active session except `exceptId` (password change / sign out everywhere). */
    async revokeOtherSessions(userId: string, exceptId?: string | null): Promise<number> {
      const rows = await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(userSessions.userId, userId),
            isNull(userSessions.revokedAt),
            exceptId ? ne(userSessions.id, exceptId) : undefined,
          ),
        )
        .returning();
      return rows.length;
    },

    /** Revokes every active session for the user (password reset). */
    async revokeAllSessions(userId: string): Promise<number> {
      const rows = await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
        .returning({ id: userSessions.id });
      return rows.length;
    },

    async touchSession(id: string): Promise<void> {
      await db.update(userSessions).set({ lastSeenAt: new Date() }).where(eq(userSessions.id, id));
    },

    // ---- shared rate limits & auth security events ----

    /** Atomic fixed-window increment shared by all API instances (PostgreSQL). */
    async incrementRateLimitBucket(
      key: string,
      windowSeconds: number,
    ): Promise<{ count: number; windowStart: Date; retryAfterSeconds: number }> {
      return incrementRateLimitBucket(db, key, windowSeconds);
    },

    /** Gives back a reserved slot (successful login) without clearing prior failures. */
    async decrementRateLimitBucket(key: string, windowSeconds: number): Promise<void> {
      await decrementRateLimitBucket(db, key, windowSeconds);
    },

    /** Clears rate-limit counters for the given keys (e.g. after a successful login). */
    async resetRateLimitBuckets(keys: string[]): Promise<void> {
      await resetRateLimitBuckets(db, keys);
    },

    /** Appends one auth security event (failed/locked/rate-limited login, …). */
    async insertAuthEvent(values: NewAuthEvent): Promise<void> {
      await db.insert(authEvents).values(values);
    },

    // ---- workspaces ----

    async createWorkspace(values: { name: string }): Promise<Workspace> {
      const rows = await db.insert(workspaces).values(values).returning();
      return rows[0]!;
    },

    async getWorkspace(id: string): Promise<Workspace | null> {
      const rows = await db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
      return rows[0] ?? null;
    },

    /** Patches workspace settings (name, weekly digest and retention fields). */
    async updateWorkspace(
      id: string,
      patch: {
        name?: string;
        digestEnabled?: boolean;
        digestDay?: number;
        retentionDays?: number | null;
      },
    ): Promise<Workspace | null> {
      const rows = await db.update(workspaces).set(patch).where(eq(workspaces.id, id)).returning();
      return rows[0] ?? null;
    },

    /** Hard-deletes a workspace; members, invites and content cascade in PostgreSQL. */
    async deleteWorkspace(id: string): Promise<boolean> {
      const rows = await db.delete(workspaces).where(eq(workspaces.id, id)).returning();
      return rows.length > 0;
    },

    async listWorkspacesForUser(userId: string): Promise<Array<{ workspace: Workspace; role: string }>> {
      const rows = await db
        .select({ workspace: workspaces, role: workspaceMembers.role })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, userId))
        .orderBy(workspaceMembers.createdAt);
      return rows;
    },

    async getMember(workspaceId: string, userId: string): Promise<WorkspaceMember | null> {
      const rows = await db
        .select()
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async addMember(values: { workspaceId: string; userId: string; role: string }): Promise<WorkspaceMember> {
      const rows = await db.insert(workspaceMembers).values(values).returning();
      return rows[0]!;
    },

    async listMembers(workspaceId: string): Promise<Array<{ member: WorkspaceMember; user: User }>> {
      const rows = await db
        .select({ member: workspaceMembers, user: users })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(eq(workspaceMembers.workspaceId, workspaceId))
        .orderBy(workspaceMembers.createdAt);
      return rows;
    },

    async removeMember(workspaceId: string, userId: string): Promise<boolean> {
      const rows = await db
        .delete(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
        .returning();
      return rows.length > 0;
    },

    async updateMemberRole(workspaceId: string, userId: string, role: string): Promise<WorkspaceMember | null> {
      const rows = await db
        .update(workspaceMembers)
        .set({ role })
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
        .returning();
      return rows[0] ?? null;
    },

    /**
     * Moves ownership in one transaction: the target becomes owner and the
     * current owner is demoted to admin, so the workspace never loses its
     * owner even if the second update fails.
     */
    async transferOwnership(
      workspaceId: string,
      fromUserId: string,
      toUserId: string,
    ): Promise<{ target: WorkspaceMember | null; previous: WorkspaceMember | null }> {
      return db.transaction(async (tx) => {
        const targetRows = await tx
          .update(workspaceMembers)
          .set({ role: "owner" })
          .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, toUserId)))
          .returning();
        const previousRows = await tx
          .update(workspaceMembers)
          .set({ role: "admin" })
          .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, fromUserId)))
          .returning();
        return { target: targetRows[0] ?? null, previous: previousRows[0] ?? null };
      });
    },

    /** Number of members holding the owner role (last-owner protection). */
    async countOwners(workspaceId: string): Promise<number> {
      const rows = await db
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, "owner")));
      return rows.length;
    },

    // ---- invites ----

    async createInvite(values: {
      workspaceId: string;
      email: string;
      role: string;
      token: string;
      invitedBy: string;
      expiresAt: Date;
    }): Promise<WorkspaceInvite> {
      const rows = await db.insert(workspaceInvites).values(values).returning();
      return rows[0]!;
    },

    async getInviteByToken(token: string): Promise<WorkspaceInvite | null> {
      const rows = await db.select().from(workspaceInvites).where(eq(workspaceInvites.token, token)).limit(1);
      return rows[0] ?? null;
    },

    /**
     * Invite history (excluding revoked) with inviter info so the UI can show
     * status badges (active/expired/used). Pending invites keep their token;
     * accepted/expired ones are listed for transparency.
     */
    async listInvites(
      workspaceId: string,
    ): Promise<Array<{ invite: WorkspaceInvite; inviterEmail: string | null; inviterName: string | null }>> {
      return db
        .select({
          invite: workspaceInvites,
          inviterEmail: users.email,
          inviterName: users.name,
        })
        .from(workspaceInvites)
        .leftJoin(users, eq(workspaceInvites.invitedBy, users.id))
        .where(and(eq(workspaceInvites.workspaceId, workspaceId), ne(workspaceInvites.status, "revoked")))
        .orderBy(desc(workspaceInvites.createdAt))
        .limit(50);
    },

    async setInviteStatus(id: string, status: string): Promise<void> {
      await db.update(workspaceInvites).set({ status }).where(eq(workspaceInvites.id, id));
    },

    // ---- monitors ----

    async insertMonitor(
      workspaceId: string,
      createdBy: string | null,
      body: z.infer<typeof createMonitorSchema>,
    ): Promise<Monitor> {
      const rows = await db
        .insert(monitors)
        .values(monitorInsertValues(workspaceId, createdBy, body))
        .returning();
      return rows[0]!;
    },

    async listMonitors(workspaceId: string): Promise<Monitor[]> {
      return db.select().from(monitors).where(eq(monitors.workspaceId, workspaceId)).orderBy(desc(monitors.createdAt));
    },

    async getMonitor(id: string, workspaceId: string): Promise<Monitor | null> {
      const rows = await db
        .select()
        .from(monitors)
        .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async updateMonitor(
      id: string,
      workspaceId: string,
      patch: z.infer<typeof updateMonitorSchema>,
    ): Promise<Monitor | null> {
      const rows = await db
        .update(monitors)
        .set(patch)
        .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    async deleteMonitor(id: string, workspaceId: string): Promise<boolean> {
      const rows = await db
        .delete(monitors)
        .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId)))
        .returning();
      return rows.length > 0;
    },

    /** Starts (or replaces) a monitor's notification snooze. */
    async snoozeMonitor(
      id: string,
      workspaceId: string,
      values: {
        snoozedUntil: Date;
        snoozedAt: Date;
        snoozedBy: string;
        snoozeReason: string | null;
      },
    ): Promise<Monitor | null> {
      const rows = await db
        .update(monitors)
        .set({
          snoozedUntil: values.snoozedUntil,
          snoozedAt: values.snoozedAt,
          snoozedBy: values.snoozedBy,
          snoozeReason: values.snoozeReason,
        })
        .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    /** Clears a monitor's snooze immediately (notifications resume). */
    async unsnoozeMonitor(id: string, workspaceId: string): Promise<Monitor | null> {
      const rows = await db
        .update(monitors)
        .set({ snoozedUntil: null, snoozedAt: null, snoozedBy: null, snoozeReason: null })
        .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    /**
     * Re-syncs reminder schedules of a monitor's open, unacknowledged
     * incidents after reminder policy edits: disabled policy or reduced max
     * stops pending reminders; enabling/changing the interval recomputes
     * next_reminder_at from the last reminder (or now for the first one).
     */
    async rescheduleOpenIncidentReminders(
      monitorId: string,
      policy: { alertReminderMinutes: number | null; maxReminders: number },
    ): Promise<number> {
      const rows = await db
        .update(incidents)
        .set({
          remindersSent: sql`least(${incidents.remindersSent}, ${policy.maxReminders})`,
          nextReminderAt:
            policy.alertReminderMinutes == null
              ? null
              : sql`case
                  when ${incidents.remindersSent} >= ${policy.maxReminders} then null
                  when ${incidents.remindersSent} = 0
                    then now() + make_interval(mins => ${policy.alertReminderMinutes})
                  else coalesce(${incidents.lastRemindedAt}, ${incidents.startedAt})
                    + make_interval(mins => ${policy.alertReminderMinutes})
                end`,
        })
        .where(
          and(
            eq(incidents.monitorId, monitorId),
            isNull(incidents.resolvedAt),
            isNull(incidents.acknowledgedAt),
          ),
        )
        .returning({ id: incidents.id });
      return rows.length;
    },

    // ---- notification channels ----

    async listNotificationChannels(workspaceId: string): Promise<NotificationChannel[]> {
      return db
        .select()
        .from(notificationChannels)
        .where(eq(notificationChannels.workspaceId, workspaceId))
        .orderBy(desc(notificationChannels.createdAt));
    },

    async getNotificationChannel(id: string, workspaceId: string): Promise<NotificationChannel | null> {
      const rows = await db
        .select()
        .from(notificationChannels)
        .where(and(eq(notificationChannels.id, id), eq(notificationChannels.workspaceId, workspaceId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async insertNotificationChannel(values: {
      workspaceId: string;
      name: string;
      type: NotificationChannel["type"];
      slackWebhookUrl: string | null;
      telegramChatId: string | null;
      emailTo: string | null;
      webhookUrl: string | null;
      webhookSecret: string | null;
      discordWebhookUrl: string | null;
      ntfyServerUrl: string | null;
      ntfyTopic: string | null;
      ntfyToken: string | null;
      ntfyPriority: number | null;
      ntfyTags: string | null;
      gotifyServerUrl: string | null;
      gotifyAppToken: string | null;
      gotifyPriority: number | null;
      teamsWebhookUrl: string | null;
      pagerdutyRoutingKey: string | null;
      notifyOn: "all" | "down_only" | "recovery_only";
    }): Promise<NotificationChannel> {
      const rows = await db.insert(notificationChannels).values(values).returning();
      return rows[0]!;
    },

    async updateNotificationChannel(
      id: string,
      workspaceId: string,
      patch: {
        name?: string;
        slackWebhookUrl?: string | null;
        telegramChatId?: string | null;
        emailTo?: string | null;
        webhookUrl?: string | null;
        webhookSecret?: string | null;
        discordWebhookUrl?: string | null;
        ntfyServerUrl?: string | null;
        ntfyTopic?: string | null;
        ntfyToken?: string | null;
        ntfyPriority?: number | null;
        ntfyTags?: string | null;
        gotifyServerUrl?: string | null;
        gotifyAppToken?: string | null;
        gotifyPriority?: number | null;
        teamsWebhookUrl?: string | null;
        pagerdutyRoutingKey?: string | null;
        notifyOn?: "all" | "down_only" | "recovery_only";
      },
    ): Promise<NotificationChannel | null> {
      const rows = await db
        .update(notificationChannels)
        .set(patch)
        .where(and(eq(notificationChannels.id, id), eq(notificationChannels.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    /** Resolves a monitor by its public push token (push endpoint, no auth). */
    async getMonitorByPushToken(token: string): Promise<Monitor | null> {
      const rows = await db.select().from(monitors).where(eq(monitors.pushToken, token)).limit(1);
      return rows[0] ?? null;
    },

    /** Rotates the push token of a push monitor (regenerate-token route). */
    async rotatePushToken(id: string, workspaceId: string): Promise<Monitor | null> {
      const rows = await db
        .update(monitors)
        .set({ pushToken: crypto.randomUUID() })
        .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    async deleteNotificationChannel(id: string, workspaceId: string): Promise<boolean> {
      const rows = await db
        .delete(notificationChannels)
        .where(and(eq(notificationChannels.id, id), eq(notificationChannels.workspaceId, workspaceId)))
        .returning();
      return rows.length > 0;
    },

    /** How many monitors reference a channel (links or escalation; delete warning in the UI). */
    async countChannelMonitors(channelId: string): Promise<number> {
      const linked = await db
        .select({ monitorId: monitorNotificationChannels.monitorId })
        .from(monitorNotificationChannels)
        .where(eq(monitorNotificationChannels.channelId, channelId));
      const escalated = await db
        .select({ id: monitors.id })
        .from(monitors)
        .where(eq(monitors.escalationChannelId, channelId));
      return new Set([...linked.map((r) => r.monitorId), ...escalated.map((r) => r.id)]).size;
    },

    /** Verifies each channel belongs to the workspace before linking. */
    async ownsNotificationChannels(workspaceId: string, channelIds: string[]): Promise<boolean> {
      if (channelIds.length === 0) return true;
      const rows = await db
        .select({ id: notificationChannels.id })
        .from(notificationChannels)
        .where(eq(notificationChannels.workspaceId, workspaceId));
      const owned = new Set(rows.map((r) => r.id));
      return channelIds.every((id) => owned.has(id));
    },

    /** Replaces a monitor's channel selection (same pattern as status pages). */
    async setMonitorNotificationChannels(monitorId: string, channelIds: string[]): Promise<void> {
      await db.delete(monitorNotificationChannels).where(eq(monitorNotificationChannels.monitorId, monitorId));
      if (channelIds.length > 0) {
        await db
          .insert(monitorNotificationChannels)
          .values([...new Set(channelIds)].map((channelId) => ({ monitorId, channelId })));
      }
    },

    async listMonitorNotificationChannelIds(monitorId: string): Promise<string[]> {
      const rows = await db
        .select({ channelId: monitorNotificationChannels.channelId })
        .from(monitorNotificationChannels)
        .innerJoin(notificationChannels, eq(monitorNotificationChannels.channelId, notificationChannels.id))
        .where(eq(monitorNotificationChannels.monitorId, monitorId))
        .orderBy(asc(notificationChannels.name));
      return rows.map((r) => r.channelId);
    },

    /** One query for annotating a whole monitor list with channel ids. */
    async listMonitorNotificationChannelMap(
      workspaceId: string,
    ): Promise<Map<string, string[]>> {
      const rows = await db
        .select({ monitorId: monitorNotificationChannels.monitorId, channelId: monitorNotificationChannels.channelId })
        .from(monitorNotificationChannels)
        .innerJoin(monitors, eq(monitorNotificationChannels.monitorId, monitors.id))
        .where(eq(monitors.workspaceId, workspaceId));
      const map = new Map<string, string[]>();
      for (const row of rows) {
        const ids = map.get(row.monitorId) ?? [];
        ids.push(row.channelId);
        map.set(row.monitorId, ids);
      }
      return map;
    },

    // ---- notification deliveries (visibility + manual retry) ----

    async insertNotificationDelivery(
      values: NotificationDeliveryRecordInput,
    ): Promise<NotificationDelivery> {
      const rows = await db
        .insert(notificationDeliveries)
        .values({
          workspaceId: values.workspaceId,
          channelId: values.channelId,
          channelName: values.channelName,
          channelType: values.channelType,
          monitorId: values.monitorId,
          incidentId: values.incidentId,
          eventType: values.eventType,
          status: values.status,
          httpStatus: values.httpStatus,
          errorMessage: values.errorMessage,
          attemptCount: values.attemptCount,
          durationMs: values.durationMs,
          payload: values.payload,
          retriedFromId: values.retriedFromId ?? null,
        })
        .returning();
      return rows[0]!;
    },

    async getNotificationDelivery(
      id: string,
      workspaceId: string,
    ): Promise<NotificationDelivery | null> {
      const rows = await db
        .select()
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.id, id),
            eq(notificationDeliveries.workspaceId, workspaceId),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    },

    /**
     * Newest-first delivery history with optional channel/monitor/incident/
     * status/event filters. Offset pagination mirrors the dashboard lists.
     */
    async listNotificationDeliveries(
      workspaceId: string,
      options: {
        limit?: number;
        offset?: number;
        channelId?: string;
        monitorId?: string;
        incidentId?: string;
        status?: "success" | "failed";
        eventType?: NotificationDelivery["eventType"];
      } = {},
    ): Promise<{ deliveries: NotificationDelivery[]; hasMore: boolean }> {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
      const offset = Math.max(options.offset ?? 0, 0);
      const conditions = [eq(notificationDeliveries.workspaceId, workspaceId)];
      if (options.channelId) conditions.push(eq(notificationDeliveries.channelId, options.channelId));
      if (options.monitorId) conditions.push(eq(notificationDeliveries.monitorId, options.monitorId));
      if (options.incidentId) conditions.push(eq(notificationDeliveries.incidentId, options.incidentId));
      if (options.status) conditions.push(eq(notificationDeliveries.status, options.status));
      if (options.eventType) conditions.push(eq(notificationDeliveries.eventType, options.eventType));
      const rows = await db
        .select()
        .from(notificationDeliveries)
        .where(and(...conditions))
        .orderBy(desc(notificationDeliveries.createdAt), desc(notificationDeliveries.id))
        .limit(limit + 1)
        .offset(offset);
      return { deliveries: rows.slice(0, limit), hasMore: rows.length > limit };
    },

    /** True when a retry of `sourceId` happened at/after `since` (dedupe cooldown). */
    async hasRecentDeliveryRetry(
      workspaceId: string,
      sourceId: string,
      since: Date,
    ): Promise<boolean> {
      const rows = await db
        .select({ id: notificationDeliveries.id })
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.workspaceId, workspaceId),
            eq(notificationDeliveries.retriedFromId, sourceId),
            gte(notificationDeliveries.createdAt, since),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    /**
     * Records an accepted push event (start or finish; a legacy single ping is
     * a finish). Computes the timestamp/duration patch from the current monitor
     * row, then records an ok check row + the patch. No status/incident
     * transitions — those belong to the worker's expiry evaluation (see
     * claimLatePushMonitors in @staysgreen/db).
     */
    async recordPushEvent(
      monitor: Monitor,
      event: PushEvent,
      message: string | null,
    ): Promise<PushEventPatch> {
      const now = new Date();
      const patch = applyPushEvent(monitor, event, now);
      await recordPushEventOp(db, monitor.id, message, patch);
      return patch;
    },

    /**
     * Bulk status change (pause/resume). Scoped to the workspace so ids from
     * other workspaces are silently ignored; returns the ids actually updated.
     */
    async bulkUpdateStatus(
      ids: string[],
      workspaceId: string,
      status: Monitor["status"],
    ): Promise<string[]> {
      if (ids.length === 0) return [];
      const rows = await db
        .update(monitors)
        .set({ status })
        .where(and(eq(monitors.workspaceId, workspaceId), inArray(monitors.id, ids)))
        .returning({ id: monitors.id });
      return rows.map((r) => r.id);
    },

    /** Bulk delete, workspace-scoped like bulkUpdateStatus; returns deleted ids. */
    async bulkDelete(ids: string[], workspaceId: string): Promise<string[]> {
      if (ids.length === 0) return [];
      const rows = await db
        .delete(monitors)
        .where(and(eq(monitors.workspaceId, workspaceId), inArray(monitors.id, ids)))
        .returning({ id: monitors.id });
      return rows.map((r) => r.id);
    },

    async listChecks(monitorId: string, limit: number) {
      return db
        .select()
        .from(checks)
        .where(eq(checks.monitorId, monitorId))
        .orderBy(desc(checks.checkedAt))
        .limit(limit);
    },

    /** Checks newer than `since`, newest first (uses checks_monitor_checked_at_idx). */
    async listChecksSince(monitorId: string, since: Date, limit: number) {
      return db
        .select()
        .from(checks)
        .where(and(eq(checks.monitorId, monitorId), gte(checks.checkedAt, since)))
        .orderBy(desc(checks.checkedAt))
        .limit(limit);
    },

    /** Persistent per-region probe states for the monitor detail view. */
    async listMonitorRegions(monitorId: string): Promise<RegionStateSnapshot[]> {
      return listMonitorRegionStates(db, monitorId);
    },

    async listIncidents(monitorId: string, limit: number) {
      const rows = await db
        .select({ incident: incidents, acknowledgedByName: users.name })
        .from(incidents)
        .leftJoin(users, eq(incidents.acknowledgedBy, users.id))
        .where(eq(incidents.monitorId, monitorId))
        .orderBy(desc(incidents.startedAt))
        .limit(limit);
      return rows.map((r) => ({ ...r.incident, acknowledgedByName: r.acknowledgedByName }));
    },

    async getIncident(monitorId: string, incidentId: string): Promise<Incident | null> {
      const rows = await db
        .select()
        .from(incidents)
        .where(and(eq(incidents.id, incidentId), eq(incidents.monitorId, monitorId)))
        .limit(1);
      return rows[0] ?? null;
    },

    /**
     * Acknowledges an incident. Idempotent: the first acknowledgement wins —
     * re-acknowledging keeps the original acknowledgedAt/by (200, not 409).
     */
    async acknowledgeIncident(monitorId: string, incidentId: string, userId: string): Promise<Incident | null> {
      const rows = await db
        .update(incidents)
        .set({
          acknowledgedAt: sql`coalesce(${incidents.acknowledgedAt}, now())`,
          acknowledgedBy: sql`coalesce(${incidents.acknowledgedBy}, ${userId}::uuid)`,
          // Acknowledgement stops reminder/escalation delivery immediately.
          nextReminderAt: null,
        })
        .where(and(eq(incidents.id, incidentId), eq(incidents.monitorId, monitorId)))
        .returning();
      return rows[0] ?? null;
    },

    /**
     * Partial update of operator-editable incident fields (notes, root cause,
     * postmortem, publish timestamp). Returns the updated incident or null
     * when the incident does not belong to the monitor.
     */
    async updateIncident(
      monitorId: string,
      incidentId: string,
      patch: {
        notes?: string | null;
        rootCause?: string | null;
        postmortem?: string | null;
        postmortemPublishedAt?: Date | null;
      },
    ): Promise<Incident | null> {
      const rows = await db
        .update(incidents)
        .set(patch)
        .where(and(eq(incidents.id, incidentId), eq(incidents.monitorId, monitorId)))
        .returning();
      return rows[0] ?? null;
    },

    /**
     * Timeline updates of one incident, newest first (dashboard expands an
     * incident row to show this). Author names are resolved so the UI can
     * attribute updates; null = system update (e.g. auto-resolve).
     */
    async listIncidentUpdates(incidentId: string): Promise<IncidentUpdateItem[]> {
      return listIncidentUpdatesOp(db, incidentId, "desc");
    },

    /** Appends one timeline update (POST …/updates). */
    async insertIncidentUpdate(values: {
      incidentId: string;
      userId: string | null;
      status: IncidentUpdateStatus;
      message: string;
    }): Promise<IncidentUpdateItem> {
      return insertIncidentUpdateOp(db, values);
    },

    // ---- incident update templates ----

    async listIncidentTemplates(workspaceId: string): Promise<IncidentTemplate[]> {
      return db
        .select()
        .from(incidentTemplates)
        .where(eq(incidentTemplates.workspaceId, workspaceId))
        .orderBy(asc(incidentTemplates.name));
    },

    async getIncidentTemplate(id: string, workspaceId: string): Promise<IncidentTemplate | null> {
      const rows = await db
        .select()
        .from(incidentTemplates)
        .where(and(eq(incidentTemplates.id, id), eq(incidentTemplates.workspaceId, workspaceId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async getIncidentTemplateByName(workspaceId: string, name: string): Promise<IncidentTemplate | null> {
      const rows = await db
        .select()
        .from(incidentTemplates)
        .where(and(eq(incidentTemplates.workspaceId, workspaceId), eq(incidentTemplates.name, name)))
        .limit(1);
      return rows[0] ?? null;
    },

    async insertIncidentTemplate(values: {
      workspaceId: string;
      name: string;
      defaultStatus: IncidentTemplate["defaultStatus"];
      message: string;
    }): Promise<IncidentTemplate> {
      const rows = await db.insert(incidentTemplates).values(values).returning();
      return rows[0]!;
    },

    async updateIncidentTemplate(
      id: string,
      workspaceId: string,
      patch: {
        name?: string;
        defaultStatus?: IncidentTemplate["defaultStatus"];
        message?: string;
      },
    ): Promise<IncidentTemplate | null> {
      const rows = await db
        .update(incidentTemplates)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(incidentTemplates.id, id), eq(incidentTemplates.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    async deleteIncidentTemplate(id: string, workspaceId: string): Promise<boolean> {
      const rows = await db
        .delete(incidentTemplates)
        .where(and(eq(incidentTemplates.id, id), eq(incidentTemplates.workspaceId, workspaceId)))
        .returning({ id: incidentTemplates.id });
      return rows.length > 0;
    },

    // ---- maintenance windows ----

    async listMaintenanceWindows(workspaceId: string): Promise<MaintenanceWindow[]> {
      return db
        .select()
        .from(maintenanceWindows)
        .where(eq(maintenanceWindows.workspaceId, workspaceId))
        .orderBy(desc(maintenanceWindows.startsAt));
    },

    async getMaintenanceWindow(id: string, workspaceId: string): Promise<MaintenanceWindow | null> {
      const rows = await db
        .select()
        .from(maintenanceWindows)
        .where(and(eq(maintenanceWindows.id, id), eq(maintenanceWindows.workspaceId, workspaceId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async insertMaintenanceWindow(values: {
      workspaceId: string;
      name: string;
      startsAt: Date;
      endsAt: Date;
      recurrence: string;
      monitorIds: string[] | null;
    }): Promise<MaintenanceWindow> {
      const rows = await db
        .insert(maintenanceWindows)
        .values({
          workspaceId: values.workspaceId,
          name: values.name,
          startsAt: values.startsAt,
          endsAt: values.endsAt,
          recurrence: values.recurrence as MaintenanceWindow["recurrence"],
          monitorIds: values.monitorIds,
        })
        .returning();
      return rows[0]!;
    },

    async updateMaintenanceWindow(
      id: string,
      workspaceId: string,
      patch: {
        name: string;
        startsAt: Date;
        endsAt: Date;
        recurrence: string;
        monitorIds: string[] | null;
      },
    ): Promise<MaintenanceWindow | null> {
      const rows = await db
        .update(maintenanceWindows)
        .set({
          name: patch.name,
          startsAt: patch.startsAt,
          endsAt: patch.endsAt,
          recurrence: patch.recurrence as MaintenanceWindow["recurrence"],
          monitorIds: patch.monitorIds,
        })
        .where(and(eq(maintenanceWindows.id, id), eq(maintenanceWindows.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    async deleteMaintenanceWindow(id: string, workspaceId: string): Promise<boolean> {
      const rows = await db
        .delete(maintenanceWindows)
        .where(and(eq(maintenanceWindows.id, id), eq(maintenanceWindows.workspaceId, workspaceId)))
        .returning();
      return rows.length > 0;
    },

    // ---- status pages ----

    async getStatusPageBySlug(slug: string): Promise<StatusPage | null> {
      const rows = await db.select().from(statusPages).where(eq(statusPages.slug, slug)).limit(1);
      return rows[0] ?? null;
    },

    async getStatusPageById(id: string): Promise<StatusPage | null> {
      const rows = await db.select().from(statusPages).where(eq(statusPages.id, id)).limit(1);
      return rows[0] ?? null;
    },

    async listStatusPages(workspaceId: string): Promise<StatusPage[]> {
      return db
        .select()
        .from(statusPages)
        .where(eq(statusPages.workspaceId, workspaceId))
        .orderBy(desc(statusPages.createdAt));
    },

    async insertStatusPage(values: {
      workspaceId: string;
      createdBy: string | null;
      slug: string;
      name: string;
      autoAnnounceMaintenance?: boolean;
      theme?: string;
      themeMode?: string;
    }): Promise<StatusPage> {
      const rows = await db.insert(statusPages).values(values).returning();
      return rows[0]!;
    },

    async deleteStatusPage(id: string, workspaceId: string): Promise<boolean> {
      const rows = await db
        .delete(statusPages)
        .where(and(eq(statusPages.id, id), eq(statusPages.workspaceId, workspaceId)))
        .returning();
      return rows.length > 0;
    },

    /** Patches branding fields (name, colors, logoUrl, announcement, upcoming toggle, theme). Null clears a color/logo/announcement. */
    async updateStatusPage(
      id: string,
      workspaceId: string,
      patch: {
        name?: string;
        accentColor?: string | null;
        backgroundColor?: string | null;
        logoUrl?: string | null;
        announcement?: string | null;
        showUpcomingMaintenance?: boolean;
        autoAnnounceMaintenance?: boolean;
        theme?: string;
        themeMode?: string;
      },
    ): Promise<StatusPage | null> {
      const rows = await db
        .update(statusPages)
        .set(patch)
        .where(and(eq(statusPages.id, id), eq(statusPages.workspaceId, workspaceId)))
        .returning();
      return rows[0] ?? null;
    },

    /**
     * Replaces the page's monitors (full save). Positions follow the array
     * order; when assignments ride the same save, join rows are inserted
     * with their component group in one write.
     */
    async setStatusPageMonitors(
      statusPageId: string,
      monitorIds: string[],
      assignments?: Array<{ monitorId: string; groupId: string | null }>,
      overrides?: Array<{ monitorId: string; displayName?: string | null; description?: string | null }>,
    ): Promise<void> {
      await db.delete(statusPageMonitors).where(eq(statusPageMonitors.statusPageId, statusPageId));
      if (monitorIds.length > 0) {
        const groupByMonitor = new Map((assignments ?? []).map((a) => [a.monitorId, a.groupId]));
        const overrideByMonitor = new Map((overrides ?? []).map((o) => [o.monitorId, o]));
        await db.insert(statusPageMonitors).values(
          monitorIds.map((monitorId, position) => {
            const override = overrideByMonitor.get(monitorId);
            return {
              statusPageId,
              monitorId,
              position,
              groupId: groupByMonitor.get(monitorId) ?? null,
              displayName: override?.displayName ?? null,
              description: override?.description ?? null,
            };
          }),
        );
      }
    },

    /** Monitor ids in public display order, with group + optional public overrides. */
    async listStatusPageMonitors(
      statusPageId: string,
    ): Promise<
      Array<{
        monitorId: string;
        groupId: string | null;
        position: number;
        displayName: string | null;
        description: string | null;
      }>
    > {
      const rows = await db
        .select({
          monitorId: statusPageMonitors.monitorId,
          groupId: statusPageMonitors.groupId,
          position: statusPageMonitors.position,
          displayName: statusPageMonitors.displayName,
          description: statusPageMonitors.description,
        })
        .from(statusPageMonitors)
        .where(eq(statusPageMonitors.statusPageId, statusPageId))
        .orderBy(asc(statusPageMonitors.position));
      return rows;
    },

    /**
     * Patches per-monitor display overrides without rewriting the join rows.
     * Omitted fields stay untouched; null/blank clears an override.
     */
    async updateStatusPageMonitorOverrides(
      statusPageId: string,
      overrides: Array<{ monitorId: string; displayName?: string | null; description?: string | null }>,
    ): Promise<void> {
      for (const override of overrides) {
        const patch: { displayName?: string | null; description?: string | null } = {};
        if ("displayName" in override) patch.displayName = override.displayName ?? null;
        if ("description" in override) patch.description = override.description ?? null;
        if (Object.keys(patch).length === 0) continue;
        await db
          .update(statusPageMonitors)
          .set(patch)
          .where(
            and(
              eq(statusPageMonitors.statusPageId, statusPageId),
              eq(statusPageMonitors.monitorId, override.monitorId),
            ),
          );
      }
    },

    /**
     * Writes the page's shared ordering. Monitors and groups each get a
     * position from one 0-based sequence, which the public layout uses to
     * interleave group sections and loose monitors.
     */
    async setStatusPageItemPositions(
      statusPageId: string,
      monitorPositions: Map<string, number>,
      groupPositions: Map<string, number>,
    ): Promise<void> {
      for (const [monitorId, position] of monitorPositions) {
        await db
          .update(statusPageMonitors)
          .set({ position })
          .where(
            and(eq(statusPageMonitors.statusPageId, statusPageId), eq(statusPageMonitors.monitorId, monitorId)),
          );
      }
      for (const [groupId, position] of groupPositions) {
        await db
          .update(statusPageGroups)
          .set({ position })
          .where(and(eq(statusPageGroups.id, groupId), eq(statusPageGroups.statusPageId, statusPageId)));
      }
    },

    /**
     * Applies component-group assignments for monitors already on the page
     * (null groupId = ungroup). Rows must exist — the route validates first.
     */
    async assignStatusPageMonitors(
      statusPageId: string,
      assignments: Array<{ monitorId: string; groupId: string | null }>,
    ): Promise<void> {
      for (const a of assignments) {
        await db
          .update(statusPageMonitors)
          .set({ groupId: a.groupId })
          .where(
            and(eq(statusPageMonitors.statusPageId, statusPageId), eq(statusPageMonitors.monitorId, a.monitorId)),
          );
      }
    },

    /** Component groups of a page, in display order. */
    async listStatusPageGroups(statusPageId: string): Promise<StatusPageGroup[]> {
      return db
        .select()
        .from(statusPageGroups)
        .where(eq(statusPageGroups.statusPageId, statusPageId))
        .orderBy(asc(statusPageGroups.position), asc(statusPageGroups.createdAt));
    },

    async insertStatusPageGroup(values: {
      statusPageId: string;
      name: string;
      position: number;
    }): Promise<StatusPageGroup> {
      const rows = await db.insert(statusPageGroups).values(values).returning();
      return rows[0]!;
    },

    async updateStatusPageGroup(
      statusPageId: string,
      groupId: string,
      patch: { name: string },
    ): Promise<StatusPageGroup | null> {
      const rows = await db
        .update(statusPageGroups)
        .set(patch)
        .where(and(eq(statusPageGroups.id, groupId), eq(statusPageGroups.statusPageId, statusPageId)))
        .returning();
      return rows[0] ?? null;
    },

    /**
     * Deletes a group; member monitors detach automatically via the FK's
     * ON DELETE SET NULL (they stay on the page, ungrouped).
     */
    async deleteStatusPageGroup(statusPageId: string, groupId: string): Promise<boolean> {
      const rows = await db
        .delete(statusPageGroups)
        .where(and(eq(statusPageGroups.id, groupId), eq(statusPageGroups.statusPageId, statusPageId)))
        .returning();
      return rows.length > 0;
    },

    /**
     * Writes display positions for a full permutation of the page's groups.
     * Groups keep the slots they already occupy in the shared group/monitor
     * ordering; only their relative order changes, so a group reorder never
     * moves monitors around.
     */
    async reorderStatusPageGroups(statusPageId: string, groupIds: string[]): Promise<void> {
      const rows = await db
        .select({ position: statusPageGroups.position })
        .from(statusPageGroups)
        .where(eq(statusPageGroups.statusPageId, statusPageId))
        .orderBy(asc(statusPageGroups.position), asc(statusPageGroups.createdAt));
      const slots = rows.map((r) => r.position).sort((a, b) => a - b);
      for (const [index, groupId] of groupIds.entries()) {
        await db
          .update(statusPageGroups)
          .set({ position: slots[index] ?? index })
          .where(and(eq(statusPageGroups.id, groupId), eq(statusPageGroups.statusPageId, statusPageId)));
      }
    },

    async listStatusPageMonitorIds(statusPageId: string): Promise<string[]> {
      const rows = await db
        .select({ monitorId: statusPageMonitors.monitorId })
        .from(statusPageMonitors)
        .where(eq(statusPageMonitors.statusPageId, statusPageId))
        .orderBy(asc(statusPageMonitors.position));
      return rows.map((r) => r.monitorId);
    },

    /** Verifies each monitor belongs to the workspace before linking. */
    async ownsMonitors(workspaceId: string, monitorIds: string[]): Promise<boolean> {
      if (monitorIds.length === 0) return true;
      const rows = await db
        .select({ id: monitors.id })
        .from(monitors)
        .where(eq(monitors.workspaceId, workspaceId));
      const owned = new Set(rows.map((r) => r.id));
      return monitorIds.every((id) => owned.has(id));
    },

    async getMonitorUptimeWindows(monitorId: string, now?: Date): Promise<UptimeWindows> {
      return getMonitorUptimeWindows(db, monitorId, now);
    },

    async getUptimeBuckets(monitorId: string, window: UptimeWindow, now?: Date): Promise<UptimeBucket[]> {
      return getUptimeBuckets(db, monitorId, window, now);
    },

    /** Daily uptime buckets (+ monitor name) for the public status page bar strip. */
    async getMonitorDailyUptime(
      monitorId: string,
      days: number,
      now?: Date,
    ): Promise<{ name: string; daily: DailyUptimeBucket[] }> {
      return getMonitorDailyUptime(db, monitorId, days, now);
    },

    /** Combined monitor analytics: response trend + p95, 90d uptime, incident summary. */
    async getMonitorAnalytics(
      monitorId: string,
      range: AnalyticsRange,
      rawRetentionDays: number,
      now?: Date,
    ): Promise<MonitorAnalytics> {
      return getMonitorAnalyticsOp(db, monitorId, range, { rawRetentionDays, now });
    },

    /** Resolved (and ongoing) incidents across a status page's monitors. */
    async listPublicIncidents(
      monitorIds: string[],
      limit: number,
      offset: number,
    ): Promise<{ incidents: PublicIncident[]; hasMore: boolean }> {
      return listPublicIncidents(db, monitorIds, limit, offset);
    },

    /** One public postmortem scoped to the page's monitors (private → null). */
    async getPublicPostmortem(
      monitorIds: string[],
      incidentId: string,
    ): Promise<PublicPostmortemIncident | null> {
      return getPublicPostmortemOp(db, monitorIds, incidentId);
    },

    /** Future maintenance occurrences for a status page's monitors (public display). */
    async listUpcomingMaintenance(
      workspaceId: string,
      monitorIds: string[],
      now?: Date,
    ): Promise<UpcomingMaintenance[]> {
      return listUpcomingMaintenanceOp(db, workspaceId, monitorIds, now);
    },

    /** Published maintenance start/end notices for a status page's monitors. */
    async listPublicMaintenanceNotices(
      workspaceId: string,
      monitorIds: string[],
      limit?: number,
    ): Promise<PublicMaintenanceNotice[]> {
      return listPublicMaintenanceNoticesOp(db, workspaceId, monitorIds, limit);
    },

    // ---- custom domains ----

    async getDomainByHost(host: string): Promise<StatusPageDomain | null> {
      const rows = await db
        .select()
        .from(statusPageDomains)
        .where(and(eq(statusPageDomains.domain, host), eq(statusPageDomains.status, "verified")))
        .limit(1);
      return rows[0] ?? null;
    },

    async getDomainById(domainId: string): Promise<StatusPageDomain | null> {
      const rows = await db.select().from(statusPageDomains).where(eq(statusPageDomains.id, domainId)).limit(1);
      return rows[0] ?? null;
    },

    async listDomains(statusPageId: string): Promise<StatusPageDomain[]> {
      return db
        .select()
        .from(statusPageDomains)
        .where(eq(statusPageDomains.statusPageId, statusPageId))
        .orderBy(desc(statusPageDomains.createdAt));
    },

    async insertDomain(values: {
      statusPageId: string;
      domain: string;
      verificationToken: string;
    }): Promise<StatusPageDomain> {
      const rows = await db.insert(statusPageDomains).values(values).returning();
      return rows[0]!;
    },

    async deleteDomain(domainId: string, statusPageId: string): Promise<boolean> {
      const rows = await db
        .delete(statusPageDomains)
        .where(and(eq(statusPageDomains.id, domainId), eq(statusPageDomains.statusPageId, statusPageId)))
        .returning();
      return rows.length > 0;
    },

    async updateDomainVerification(
      domainId: string,
      patch: { status: string; lastError: string | null; verifiedAt?: Date | null },
    ): Promise<void> {
      await db
        .update(statusPageDomains)
        .set({
          status: patch.status,
          lastError: patch.lastError,
          lastCheckedAt: new Date(),
          verifiedAt: patch.verifiedAt,
        })
        .where(eq(statusPageDomains.id, domainId));
    },

    // ---- status page subscribers (public, double opt-in) ----

    async findSubscriberByEmail(
      statusPageId: string,
      email: string,
    ): Promise<StatusPageSubscriber | null> {
      return findSubscriberByEmail(db, statusPageId, email);
    },

    async upsertSubscriber(values: {
      statusPageId: string;
      email: string;
      token: string;
    }): Promise<StatusPageSubscriber> {
      return upsertSubscriber(db, values);
    },

    async confirmSubscriberByToken(
      token: string,
    ): Promise<{ subscriber: StatusPageSubscriber | null; state: SubscriberConfirmState }> {
      return confirmSubscriberByToken(db, token);
    },

    async unsubscribeSubscriberByToken(token: string): Promise<StatusPageSubscriber | null> {
      return unsubscribeSubscriberByToken(db, token);
    },

    // ---- status page subscriber administration (dashboard) ----

    async listStatusPageSubscribers(
      statusPageId: string,
      options: {
        status?: StatusPageSubscriberStatusFilter;
        q?: string;
        limit?: number;
        offset?: number;
      } = {},
    ): Promise<StatusPageSubscriberAdminRow[]> {
      return listStatusPageSubscribers(db, statusPageId, options);
    },

    async listStatusPageSubscribersForExport(
      statusPageId: string,
      options: { status?: StatusPageSubscriberStatusFilter; q?: string } = {},
    ): Promise<StatusPageSubscriberAdminRow[]> {
      return listStatusPageSubscribersForExport(db, statusPageId, options);
    },

    async countStatusPageSubscribersFiltered(
      statusPageId: string,
      options: { status?: StatusPageSubscriberStatusFilter; q?: string } = {},
    ): Promise<number> {
      return countStatusPageSubscribersFiltered(db, statusPageId, options);
    },

    async countStatusPageSubscribers(statusPageId: string): Promise<SubscriberCounts> {
      return countStatusPageSubscribers(db, statusPageId);
    },

    async getStatusPageSubscriber(statusPageId: string, id: string): Promise<StatusPageSubscriber | null> {
      return getStatusPageSubscriber(db, statusPageId, id);
    },

    async unsubscribeStatusPageSubscriber(
      statusPageId: string,
      id: string,
    ): Promise<StatusPageSubscriberAdminRow | null> {
      return unsubscribeStatusPageSubscriber(db, statusPageId, id);
    },

    async deleteStatusPageSubscriber(statusPageId: string, id: string): Promise<boolean> {
      return deleteStatusPageSubscriber(db, statusPageId, id);
    },

    // ---- workspace e-mail suppression list ----

    async isEmailSuppressed(workspaceId: string, email: string): Promise<boolean> {
      return isEmailSuppressed(db, workspaceId, email);
    },

    async findSuppressedEmails(workspaceId: string, emails: string[]): Promise<string[]> {
      return [...(await findSuppressedEmails(db, workspaceId, emails))];
    },

    async listEmailSuppressions(
      workspaceId: string,
      options: { q?: string; limit?: number; offset?: number } = {},
    ): Promise<{ items: EmailSuppressionView[]; total: number }> {
      return listEmailSuppressions(db, workspaceId, options);
    },

    async getEmailSuppression(workspaceId: string, id: string): Promise<EmailSuppressionView | null> {
      return getEmailSuppression(db, workspaceId, id);
    },

    async addEmailSuppression(values: {
      workspaceId: string;
      email: string;
      reason?: string;
      createdBy?: string | null;
    }): Promise<{ suppression: EmailSuppression; created: boolean }> {
      return addEmailSuppression(db, values);
    },

    async deleteEmailSuppression(workspaceId: string, id: string): Promise<boolean> {
      return deleteEmailSuppression(db, workspaceId, id);
    },

    // ---- audit logs ----

    /** Appends one audit entry; failures are caught by the `audit()` helper. */
    async insertAuditLog(values: {
      workspaceId: string;
      userId: string | null;
      action: string;
      targetType: string | null;
      targetId: string | null;
      metadata: Record<string, unknown> | null;
    }): Promise<void> {
      await db.insert(auditLogs).values(values);
    },

    /**
     * Newest-first audit trail for a workspace, cursor-paginated by
     * created_at (`before` = the oldest timestamp of the previous page).
     * Fetches limit+1 rows to detect the next page.
     */
    async listAuditLogs(
      workspaceId: string,
      options: { limit?: number; before?: Date } = {},
    ): Promise<{ logs: AuditLogEntry[]; hasMore: boolean }> {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
      const conditions = [eq(auditLogs.workspaceId, workspaceId)];
      if (options.before) conditions.push(lt(auditLogs.createdAt, options.before));
      const rows = await db
        .select({
          id: auditLogs.id,
          userId: auditLogs.userId,
          action: auditLogs.action,
          targetType: auditLogs.targetType,
          targetId: auditLogs.targetId,
          metadata: auditLogs.metadata,
          createdAt: auditLogs.createdAt,
          actorEmail: users.email,
          actorName: users.name,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.userId, users.id))
        .where(and(...conditions))
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit + 1);
      const logs: AuditLogEntry[] = rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        // jsonb selects come back as unknown; entries are small display objects
        metadata: (r.metadata as Record<string, unknown> | null) ?? null,
        createdAt: r.createdAt,
        actorEmail: r.actorEmail,
        actorName: r.actorName,
      }));
      return { logs, hasMore: rows.length > limit };
    },

    // ---- system health / worker self-monitoring ----

    listWorkerHeartbeats(): Promise<WorkerHeartbeatRecord[]> {
      return listWorkerHeartbeatsOp(db);
    },

    getSystemMonitorStats(): Promise<SystemMonitorStats> {
      return getSystemMonitorStatsOp(db);
    },

    async pingDatabase(): Promise<void> {
      await db.execute(sql`select 1`);
    },

    getSystemAlertState(key: string = WORKER_LIVENESS_ALERT_KEY): Promise<SystemAlertStateRecord | null> {
      return getSystemAlertStateOp(db, key);
    },

    ensureSystemAlertState(
      key: string = WORKER_LIVENESS_ALERT_KEY,
      now: Date = new Date(),
    ): Promise<SystemAlertStateRecord> {
      return ensureSystemAlertStateOp(db, key, now);
    },

    transitionSystemAlertStatus(
      key: string,
      status: SystemAlertStatus,
      now: Date = new Date(),
    ): Promise<SystemAlertStateRecord | null> {
      return transitionSystemAlertStatusOp(db, key, status, now);
    },

    async markSystemAlertNotified(
      key: string = WORKER_LIVENESS_ALERT_KEY,
      now: Date = new Date(),
    ): Promise<void> {
      await markSystemAlertNotifiedOp(db, key, now);
    },

    /** Owners and admins of every workspace (targets for worker alerts). */
    async listWorkspaceAdminContacts(): Promise<WorkspaceAdminContact[]> {
      const rows = await db
        .select({
          workspaceId: workspaces.id,
          workspaceName: workspaces.name,
          userId: users.id,
          email: users.email,
          name: users.name,
          role: workspaceMembers.role,
        })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(inArray(workspaceMembers.role, ["owner", "admin"]))
        .orderBy(asc(workspaces.createdAt), asc(workspaceMembers.createdAt));
      return rows;
    },

    // ---- misc ----

    /** Invites that are still pending and not expired (for cleanup/counting). */
    async countActiveInvites(workspaceId: string): Promise<number> {
      const rows = await db
        .select({ id: workspaceInvites.id })
        .from(workspaceInvites)
        .where(
          and(
            eq(workspaceInvites.workspaceId, workspaceId),
            eq(workspaceInvites.status, "pending"),
            gt(workspaceInvites.expiresAt, new Date()),
          ),
        );
      return rows.length;
    },

    // ---- user events (in-app notification bell) ----

    /** Member user ids of a workspace, oldest first (fan-out insertion order). */
    async listMemberUserIds(workspaceId: string, excludeUserId?: string | null): Promise<string[]> {
      const conditions = [eq(workspaceMembers.workspaceId, workspaceId)];
      if (excludeUserId) conditions.push(ne(workspaceMembers.userId, excludeUserId));
      const rows = await db
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(and(...conditions))
        .orderBy(asc(workspaceMembers.createdAt));
      return rows.map((r) => r.userId);
    },

    /** Bulk insert bell events; no-op on an empty batch. */
    async insertUserEvents(values: NewUserEvent[]): Promise<void> {
      if (values.length === 0) return;
      await db.insert(userEvents).values(values);
    },

    /** The caller's own bell events, newest first (cursor = created_at). */
    async listUserEvents(
      userId: string,
      options: { limit?: number; unread?: boolean; before?: Date } = {},
    ): Promise<{ events: UserEvent[]; hasMore: boolean }> {
      const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
      const conditions = [eq(userEvents.userId, userId)];
      if (options.unread) conditions.push(isNull(userEvents.readAt));
      if (options.before) conditions.push(lt(userEvents.createdAt, options.before));
      const rows = await db
        .select()
        .from(userEvents)
        .where(and(...conditions))
        .orderBy(desc(userEvents.createdAt))
        .limit(limit + 1);
      return { events: rows.slice(0, limit), hasMore: rows.length > limit };
    },

    async countUnreadUserEvents(userId: string): Promise<number> {
      const rows = await db
        .select({ id: userEvents.id })
        .from(userEvents)
        .where(and(eq(userEvents.userId, userId), isNull(userEvents.readAt)));
      return rows.length;
    },

    /** Marks one event read; true when it was previously unread (drives the badge). */
    async markUserEventRead(id: string, userId: string): Promise<boolean> {
      const rows = await db
        .update(userEvents)
        .set({ readAt: new Date() })
        .where(and(eq(userEvents.id, id), eq(userEvents.userId, userId), isNull(userEvents.readAt)))
        .returning({ id: userEvents.id });
      return rows.length > 0;
    },

    /** Marks every unread event read; returns how many rows changed. */
    async markAllUserEventsRead(userId: string): Promise<number> {
      const rows = await db
        .update(userEvents)
        .set({ readAt: new Date() })
        .where(and(eq(userEvents.userId, userId), isNull(userEvents.readAt)))
        .returning({ id: userEvents.id });
      return rows.length;
    },

    // ---- REST API personal access tokens ----

    async createApiToken(values: NewApiToken): Promise<ApiToken> {
      const rows = await db.insert(apiTokens).values(values).returning();
      return rows[0]!;
    },

    async getApiTokenByHash(tokenHash: string): Promise<ApiToken | null> {
      const rows = await db.select().from(apiTokens).where(eq(apiTokens.tokenHash, tokenHash)).limit(1);
      return rows[0] ?? null;
    },

    async listApiTokensForUser(userId: string): Promise<ApiToken[]> {
      return db
        .select()
        .from(apiTokens)
        .where(eq(apiTokens.userId, userId))
        .orderBy(desc(apiTokens.createdAt))
        .limit(200);
    },

    async getApiTokenForUser(id: string, userId: string): Promise<ApiToken | null> {
      const rows = await db
        .select()
        .from(apiTokens)
        .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
        .limit(1);
      return rows[0] ?? null;
    },

    async touchApiToken(id: string, ip: string | null): Promise<void> {
      await db
        .update(apiTokens)
        .set({ lastUsedAt: new Date(), lastUsedIp: ip })
        .where(eq(apiTokens.id, id));
    },

    async revokeApiToken(id: string, userId: string): Promise<boolean> {
      const rows = await db
        .update(apiTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
        .returning({ id: apiTokens.id });
      return rows.length > 0;
    },

    // ---- MCP credentials & audit ----

    async createMcpToken(values: NewMcpToken): Promise<McpToken> {
      const rows = await db.insert(mcpTokens).values(values).returning();
      return rows[0]!;
    },

    async getMcpTokenByHash(tokenHash: string): Promise<McpToken | null> {
      const rows = await db.select().from(mcpTokens).where(eq(mcpTokens.tokenHash, tokenHash)).limit(1);
      return rows[0] ?? null;
    },

    async touchMcpToken(id: string, ip: string | null, userAgent: string | null): Promise<void> {
      await db
        .update(mcpTokens)
        .set({ lastUsedAt: new Date(), lastUsedIp: ip, userAgent })
        .where(eq(mcpTokens.id, id));
    },

    async revokeMcpToken(id: string, userId: string): Promise<boolean> {
      const rows = await db
        .update(mcpTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
        .returning({ id: mcpTokens.id });
      return rows.length > 0;
    },

    async getMcpTokenForUser(id: string, userId: string): Promise<McpToken | null> {
      const rows = await db
        .select()
        .from(mcpTokens)
        .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId)))
        .limit(1);
      return rows[0] ?? null;
    },

    /** Revokes every token in a refresh-token family (reuse detection / sign-out). */
    async revokeMcpTokenFamily(familyId: string): Promise<number> {
      const rows = await db
        .update(mcpTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(mcpTokens.familyId, familyId), isNull(mcpTokens.revokedAt)))
        .returning({ id: mcpTokens.id });
      return rows.length;
    },

    async listMcpTokensForUser(userId: string): Promise<McpToken[]> {
      return db
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.userId, userId))
        .orderBy(desc(mcpTokens.createdAt))
        .limit(200);
    },

    async revokeMcpClientTokens(userId: string, clientId: string): Promise<number> {
      const rows = await db
        .update(mcpTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(mcpTokens.userId, userId),
            eq(mcpTokens.clientId, clientId),
            isNull(mcpTokens.revokedAt),
          ),
        )
        .returning({ id: mcpTokens.id });
      return rows.length;
    },

    async createMcpClient(values: NewMcpClient): Promise<McpClient> {
      const rows = await db.insert(mcpClients).values(values).returning();
      return rows[0]!;
    },

    async getMcpClient(clientId: string): Promise<McpClient | null> {
      const rows = await db.select().from(mcpClients).where(eq(mcpClients.clientId, clientId)).limit(1);
      return rows[0] ?? null;
    },

    async createMcpAuthCode(values: NewMcpAuthCode): Promise<McpAuthCode> {
      // Opportunistically prune expired authorization codes; rows are only
      // useful for 60 seconds after consent.
      await db.delete(mcpAuthCodes).where(lt(mcpAuthCodes.expiresAt, new Date()));
      const rows = await db.insert(mcpAuthCodes).values(values).returning();
      return rows[0]!;
    },

    async getMcpAuthCodeByHash(codeHash: string): Promise<McpAuthCode | null> {
      const rows = await db.select().from(mcpAuthCodes).where(eq(mcpAuthCodes.codeHash, codeHash)).limit(1);
      return rows[0] ?? null;
    },

    async consumeMcpAuthCode(id: string): Promise<boolean> {
      const rows = await db
        .update(mcpAuthCodes)
        .set({ usedAt: new Date() })
        .where(and(eq(mcpAuthCodes.id, id), isNull(mcpAuthCodes.usedAt)))
        .returning({ id: mcpAuthCodes.id });
      return rows.length > 0;
    },

    async insertMcpToolCall(values: NewMcpToolCall): Promise<McpToolCall | null> {
      const rows = await db.insert(mcpToolCalls).values(values).returning();
      return rows[0] ?? null;
    },

    // ---- workspace configuration import ----

    /**
     * Applies a validated workspace-config import plan in one transaction:
     * workspace settings, new/matched channels, new/matched monitors, channel
     * links, status pages (branding + groups + ordered components) and
     * maintenance windows. Keys in the plan are resolved to existing or newly
     * inserted row ids inside this transaction — caller-supplied ids are never
     * trusted. Existing rows matched by name/slug are only updated by the
     * planner when its conflict policy decided so (status pages, windows).
     */
    async applyWorkspaceConfigImport(
      plan: WorkspaceConfigApplyPlan,
      workspaceId: string,
      createdBy: string | null,
    ): Promise<void> {
      await db.transaction(async (tx) => {
        if (plan.settingsPatch && Object.keys(plan.settingsPatch).length > 0) {
          await tx.update(workspaces).set(plan.settingsPatch).where(eq(workspaces.id, workspaceId));
        }

        // Channels first: a new monitor may reference one as its escalation
        // channel (FK), and links resolve both sides below.
        const channelIdByKey = new Map<string, string>();
        for (const entry of plan.channels) {
          if (entry.existingId) {
            channelIdByKey.set(entry.key, entry.existingId);
            continue;
          }
          if (!entry.values) continue;
          const rows = await tx
            .insert(notificationChannels)
            .values({ workspaceId, ...entry.values })
            .returning({ id: notificationChannels.id });
          channelIdByKey.set(entry.key, rows[0]!.id);
        }

        const monitorIdByKey = new Map<string, string>();
        for (const entry of plan.monitors) {
          if (entry.existingId) {
            monitorIdByKey.set(entry.key, entry.existingId);
            continue;
          }
          if (!entry.values) continue;
          const escalationChannelId = entry.escalationChannelKey
            ? (channelIdByKey.get(entry.escalationChannelKey) ?? null)
            : null;
          const rows = await tx
            .insert(monitors)
            .values(
              monitorInsertValues(workspaceId, createdBy, entry.values, {
                status: entry.paused ? "paused" : "pending",
                pushToken: entry.pushToken,
                escalationChannelId,
              }),
            )
            .returning({ id: monitors.id });
          monitorIdByKey.set(entry.key, rows[0]!.id);
        }

        if (plan.monitorChannels.length > 0) {
          const links = plan.monitorChannels.map((link) => ({
            monitorId: monitorIdByKey.get(link.monitorKey)!,
            channelId: channelIdByKey.get(link.channelKey)!,
          }));
          await tx.insert(monitorNotificationChannels).values(links).onConflictDoNothing();
        }

        for (const page of plan.statusPages) {
          const branding = {
            name: page.values.name,
            logoUrl: page.values.logoUrl,
            accentColor: page.values.accentColor,
            backgroundColor: page.values.backgroundColor,
            announcement: page.values.announcement,
            showUpcomingMaintenance: page.values.showUpcomingMaintenance,
            autoAnnounceMaintenance: page.values.autoAnnounceMaintenance,
            theme: page.values.theme,
            themeMode: page.values.themeMode,
          };
          let pageId = page.existingId;
          if (pageId) {
            await tx
              .update(statusPages)
              .set(branding)
              .where(and(eq(statusPages.id, pageId), eq(statusPages.workspaceId, workspaceId)));
            // Replace the component layout atomically (join rows first so the
            // group FK's ON DELETE SET NULL can't leave dangling references).
            await tx.delete(statusPageMonitors).where(eq(statusPageMonitors.statusPageId, pageId));
            await tx.delete(statusPageGroups).where(eq(statusPageGroups.statusPageId, pageId));
          } else {
            const rows = await tx
              .insert(statusPages)
              .values({ workspaceId, userId: createdBy, slug: page.slug, ...branding })
              .returning({ id: statusPages.id });
            pageId = rows[0]!.id;
          }

          const groupIdByKey = new Map<string, string>();
          for (const group of page.groups) {
            const rows = await tx
              .insert(statusPageGroups)
              .values({ statusPageId: pageId, name: group.name, position: group.position })
              .returning({ id: statusPageGroups.id });
            groupIdByKey.set(group.key, rows[0]!.id);
          }
          if (page.monitors.length > 0) {
            await tx.insert(statusPageMonitors).values(
              page.monitors.map((assignment) => ({
                statusPageId: pageId,
                monitorId: monitorIdByKey.get(assignment.monitorKey)!,
                groupId: assignment.groupKey ? groupIdByKey.get(assignment.groupKey)! : null,
                position: assignment.position,
              })),
            );
          }
        }

        for (const window of plan.maintenanceWindows) {
          const monitorIds =
            window.monitorKeys === null
              ? null
              : window.monitorKeys.map((key) => monitorIdByKey.get(key)!);
          if (window.existingId) {
            await tx
              .update(maintenanceWindows)
              .set({
                name: window.name,
                startsAt: window.startsAt,
                endsAt: window.endsAt,
                recurrence: window.recurrence,
                monitorIds,
              })
              .where(
                and(
                  eq(maintenanceWindows.id, window.existingId),
                  eq(maintenanceWindows.workspaceId, workspaceId),
                ),
              );
          } else {
            await tx.insert(maintenanceWindows).values({
              workspaceId,
              name: window.name,
              startsAt: window.startsAt,
              endsAt: window.endsAt,
              recurrence: window.recurrence,
              monitorIds,
            });
          }
        }

        for (const template of plan.incidentTemplates) {
          if (template.existingId) {
            await tx
              .update(incidentTemplates)
              .set({
                name: template.name,
                defaultStatus: template.defaultStatus,
                message: template.message,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(incidentTemplates.id, template.existingId),
                  eq(incidentTemplates.workspaceId, workspaceId),
                ),
              );
          } else {
            await tx.insert(incidentTemplates).values({
              workspaceId,
              name: template.name,
              defaultStatus: template.defaultStatus,
              message: template.message,
            });
          }
        }
      });
    },
  };
}
