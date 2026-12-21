/**
 * Workspace configuration export/import (format v1).
 *
 * Unlike the per-monitor transfer in monitor-transfer.ts, this payload covers
 * the whole portable workspace configuration: settings, monitors, notification
 * channels, monitor↔channel assignments, status pages (branding, groups,
 * monitor ordering/group assignments) and maintenance windows.
 *
 * Deliberately excluded: runtime data (checks, incidents, audit logs,
 * subscribers, invitations, members, sessions), internal IDs, status-page
 * custom domains (DNS ownership has to be re-verified), and secrets unless
 * `includeSecrets: true` was explicitly requested on export.
 *
 * References inside the payload never use database UUIDs. The exporter assigns
 * deterministic keys (`monitor-1`, `channel-1`, `group-1`, …) and every
 * cross-reference (channel assignments, status-page components, maintenance
 * window scopes) points at those keys. The importer validates every reference,
 * then remaps keys to existing rows (matched by name/slug) or newly created
 * rows inside one transaction.
 */
import { z } from "zod";
import type {
  IncidentTemplate,
  MaintenanceWindow,
  Monitor,
  NotificationChannel,
  StatusPage,
  StatusPageGroup,
} from "@staysgreen/db";
import {
  monitorCoreSchema,
  notificationChannelConfigShape,
  validateNotificationChannelConfig,
} from "./validation";
import {
  STATUS_PAGE_THEME_IDS,
  STATUS_PAGE_THEME_MODES,
  normalizeStatusPageTheme,
  normalizeStatusPageThemeMode,
} from "@staysgreen/status-page-themes/registry";
import { CHANNEL_SECRET_FIELDS } from "./channel-secrets";

export const WORKSPACE_CONFIG_VERSION = 1;
/** Hard request-body limit for imports (and size guard for pasted JSON). */
export const WORKSPACE_CONFIG_MAX_BYTES = 2 * 1024 * 1024;
export const WORKSPACE_CONFIG_LIMITS = {
  monitors: 1000,
  notificationChannels: 200,
  monitorChannels: 5000,
  statusPages: 100,
  statusPageGroups: 100,
  statusPageMonitors: 200,
  maintenanceWindows: 500,
  incidentTemplates: 200,
} as const;

const MONITOR_REDACTABLE_FIELDS = ["pushToken", "slackWebhookUrl", "httpHeaders", "httpBody"] as const;

export type MonitorRedactedField = (typeof MONITOR_REDACTABLE_FIELDS)[number];
export type ChannelRedactedField = (typeof CHANNEL_SECRET_FIELDS)[number];

/** Header names treated as credentials when exporting without secrets. */
const SENSITIVE_HEADER_RE = /authorization|cookie|token|secret|api[-_]?key/i;

// ---- payload types ----

export type WorkspaceSettingsConfig = {
  retentionDays: number | null;
  digestEnabled: boolean;
  digestDay: number;
};

export interface WorkspaceConfig {
  version: 1;
  exportedAt: string;
  secretsIncluded: boolean;
  workspace: {
    name: string;
    settings: WorkspaceSettingsConfig;
  };
  monitors: ExportedWorkspaceMonitor[];
  notificationChannels: ExportedWorkspaceChannel[];
  monitorChannels: Array<{ monitorKey: string; channelKey: string }>;
  statusPages: ExportedWorkspaceStatusPage[];
  maintenanceWindows: ExportedWorkspaceMaintenanceWindow[];
  incidentTemplates: ExportedIncidentTemplate[];
}

export interface ExportedWorkspaceMonitor {
  key: string;
  name: string;
  type: Monitor["type"];
  target: string;
  port: number | null;
  intervalSeconds: number;
  timeoutSeconds: number;
  failureThreshold: number;
  minFailedRegions: number;
  responseTimeThresholdMs: number | null;
  responseTimeThresholdConsecutive: number;
  paused: boolean;
  keyword: string | null;
  invertKeyword: boolean;
  httpMethod: string | null;
  httpHeaders: Record<string, string> | null;
  httpBody: string | null;
  httpExpectedStatus: string | null;
  httpAssertions: Monitor["httpAssertions"];
  expiryReminderDays: number | null;
  ignoreTlsErrors: boolean;
  graceSeconds: number | null;
  cronExpression: string | null;
  cronTimezone: string | null;
  maxRunSeconds: number | null;
  dnsRecordType: string | null;
  dnsExpectedValue: string | null;
  grpcService: string | null;
  grpcTls: boolean;
  whoisServer: string | null;
  smtpStartTls: boolean;
  notifyEmail: string | null;
  slackWebhookUrl: string | null;
  telegramChatId: string | null;
  alertReminderMinutes: number | null;
  maxReminders: number;
  /** Reference to a channel key in notificationChannels (remapped on import). */
  escalationChannelKey: string | null;
  pushToken: string | null;
  redactedFields: MonitorRedactedField[];
}

export interface ExportedWorkspaceChannel {
  key: string;
  name: string;
  type: NotificationChannel["type"];
  notifyOn: NotificationChannel["notifyOn"];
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
  redactedFields: ChannelRedactedField[];
}

export interface ExportedWorkspaceStatusPage {
  slug: string;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  announcement: string | null;
  showUpcomingMaintenance: boolean;
  autoAnnounceMaintenance: boolean;
  theme: (typeof STATUS_PAGE_THEME_IDS)[number];
  themeMode: (typeof STATUS_PAGE_THEME_MODES)[number];
  groups: Array<{ key: string; name: string; position: number }>;
  monitors: Array<{ monitorKey: string; groupKey: string | null; position: number }>;
}

export interface ExportedWorkspaceMaintenanceWindow {
  name: string;
  startsAt: string;
  endsAt: string;
  recurrence: MaintenanceWindow["recurrence"];
  /** null = every monitor in the workspace. */
  monitorKeys: string[] | null;
}

export interface ExportedIncidentTemplate {
  name: string;
  defaultStatus: IncidentTemplate["defaultStatus"];
  message: string;
}

export interface WorkspaceConfigExportSource {
  workspace: {
    name: string;
    retentionDays: number | null;
    digestEnabled: boolean;
    digestDay: number;
  };
  monitors: Monitor[];
  notificationChannels: NotificationChannel[];
  /** monitorId → linked channel ids. */
  monitorChannelMap: Map<string, string[]>;
  statusPages: Array<{
    page: StatusPage;
    groups: StatusPageGroup[];
    monitorAssignments: Array<{ monitorId: string; groupId: string | null; position: number }>;
  }>;
  maintenanceWindows: MaintenanceWindow[];
  incidentTemplates: IncidentTemplate[];
}

// ---- Zod schemas (strict) ----

const configKeySchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "key must use letters, digits, '.', '_' or '-'");
const positionSchema = z.number().int().min(0).max(100_000);
const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "must be a hex color like #1a7f4b");
const instantSchema = z
  .string()
  .min(10)
  .max(64)
  .refine((v) => !Number.isNaN(Date.parse(v)), "must be an ISO 8601 datetime");
const workspaceSlugSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{2,62}$/, "slug must be 3-63 chars: lowercase letters, digits, dashes");

const configMonitorSchema = monitorCoreSchema
  .extend({
    key: configKeySchema,
    paused: z.boolean().default(false),
    pushToken: z.guid().nullable().default(null),
    escalationChannelKey: configKeySchema.nullable().default(null),
    redactedFields: z.array(z.enum(MONITOR_REDACTABLE_FIELDS)).default([]),
  })
  .strict()
  .superRefine((monitor, ctx) => {
    if (monitor.type !== "push" && monitor.pushToken != null) {
      ctx.addIssue({
        code: "custom",
        path: ["pushToken"],
        message: "pushToken is only valid for push monitors",
      });
    }
  });

const configChannelSchema = z
  .strictObject({
    ...notificationChannelConfigShape,
    key: configKeySchema,
    redactedFields: z.array(z.enum(CHANNEL_SECRET_FIELDS)).default([]),
  })
  .superRefine((channel, ctx) =>
    validateNotificationChannelConfig(channel, ctx, { redactedFields: channel.redactedFields }),
  );

const statusPageGroupConfigSchema = z.strictObject({
  key: configKeySchema,
  name: z.string().min(1).max(60),
  position: positionSchema,
});

const statusPageMonitorConfigSchema = z.strictObject({
  monitorKey: configKeySchema,
  groupKey: configKeySchema.nullable(),
  position: positionSchema,
});

const statusPageConfigSchema = z
  .strictObject({
    slug: workspaceSlugSchema,
    name: z.string().min(1).max(100),
    logoUrl: z.string().min(1).max(2048).nullable(),
    accentColor: hexColorSchema.nullable(),
    backgroundColor: hexColorSchema.nullable(),
    announcement: z.string().max(500).nullable(),
    showUpcomingMaintenance: z.boolean(),
    // Default true keeps older v1 documents (without the field) importable.
    autoAnnounceMaintenance: z.boolean().default(true),
    // Defaults keep older v1 documents (without themes) importable.
    theme: z.enum(STATUS_PAGE_THEME_IDS).default("classic"),
    themeMode: z.enum(STATUS_PAGE_THEME_MODES).default("system"),
    groups: z.array(statusPageGroupConfigSchema).max(WORKSPACE_CONFIG_LIMITS.statusPageGroups),
    monitors: z.array(statusPageMonitorConfigSchema).max(WORKSPACE_CONFIG_LIMITS.statusPageMonitors),
  })
  .superRefine((page, ctx) => {
    const groupKeys = new Set<string>();
    page.groups.forEach((group, index) => {
      if (groupKeys.has(group.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["groups", index, "key"],
          message: `duplicate group key "${group.key}"`,
        });
      }
      groupKeys.add(group.key);
    });
    const monitorKeys = new Set<string>();
    page.monitors.forEach((entry, index) => {
      if (monitorKeys.has(entry.monitorKey)) {
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "monitorKey"],
          message: `monitor key "${entry.monitorKey}" is listed more than once on this status page`,
        });
      }
      monitorKeys.add(entry.monitorKey);
    });
  });

const maintenanceWindowConfigSchema = z
  .strictObject({
    name: z.string().min(1).max(100),
    startsAt: instantSchema,
    endsAt: instantSchema,
    recurrence: z.enum(["none", "weekly"]),
    monitorKeys: z.array(configKeySchema).max(200).nullable(),
  })
  .refine((w) => Date.parse(w.endsAt) > Date.parse(w.startsAt), {
    message: "endsAt must be after startsAt",
    path: ["endsAt"],
  })
  .refine(
    (w) =>
      w.recurrence !== "weekly" ||
      Date.parse(w.endsAt) - Date.parse(w.startsAt) < 604_800_000,
    { message: "a weekly window must be shorter than 7 days", path: ["endsAt"] },
  );

const incidentTemplateConfigSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  defaultStatus: z.enum(["investigating", "identified", "monitoring", "resolved"]),
  message: z.string().trim().min(1).max(2000),
});

const workspaceConfigSchema = z
  .strictObject({
    version: z.number().int(),
    exportedAt: instantSchema,
    secretsIncluded: z.boolean(),
    workspace: z.strictObject({
      name: z.string().min(1).max(100),
      settings: z.strictObject({
        retentionDays: z.number().int().min(1).max(3650).nullable(),
        digestEnabled: z.boolean(),
        digestDay: z.number().int().min(0).max(6),
      }),
    }),
    monitors: z.array(configMonitorSchema).max(WORKSPACE_CONFIG_LIMITS.monitors),
    notificationChannels: z
      .array(configChannelSchema)
      .max(WORKSPACE_CONFIG_LIMITS.notificationChannels),
    monitorChannels: z
      .array(z.strictObject({ monitorKey: configKeySchema, channelKey: configKeySchema }))
      .max(WORKSPACE_CONFIG_LIMITS.monitorChannels),
    statusPages: z.array(statusPageConfigSchema).max(WORKSPACE_CONFIG_LIMITS.statusPages),
    maintenanceWindows: z
      .array(maintenanceWindowConfigSchema)
      .max(WORKSPACE_CONFIG_LIMITS.maintenanceWindows),
    incidentTemplates: z
      .array(incidentTemplateConfigSchema)
      .max(WORKSPACE_CONFIG_LIMITS.incidentTemplates)
      .default([]),
  })
  .superRefine((config, ctx) => {
    if (config.version !== WORKSPACE_CONFIG_VERSION) {
      ctx.addIssue({
        code: "custom",
        path: ["version"],
        message: `unsupported workspace configuration version ${config.version} (expected ${WORKSPACE_CONFIG_VERSION})`,
      });
    }
    const monitorKeys = new Set<string>();
    config.monitors.forEach((monitor, index) => {
      if (monitorKeys.has(monitor.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "key"],
          message: `duplicate monitor key "${monitor.key}"`,
        });
      }
      monitorKeys.add(monitor.key);
    });
    const channelKeys = new Set<string>();
    config.notificationChannels.forEach((channel, index) => {
      if (channelKeys.has(channel.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["notificationChannels", index, "key"],
          message: `duplicate channel key "${channel.key}"`,
        });
      }
      channelKeys.add(channel.key);
    });
    const pageSlugs = new Set<string>();
    config.statusPages.forEach((page, index) => {
      if (pageSlugs.has(page.slug)) {
        ctx.addIssue({
          code: "custom",
          path: ["statusPages", index, "slug"],
          message: `duplicate status page slug "${page.slug}"`,
        });
      }
      pageSlugs.add(page.slug);
    });
    const templateNames = new Set<string>();
    config.incidentTemplates.forEach((template, index) => {
      if (templateNames.has(template.name)) {
        ctx.addIssue({
          code: "custom",
          path: ["incidentTemplates", index, "name"],
          message: `duplicate incident template name "${template.name}"`,
        });
      }
      templateNames.add(template.name);
    });
    const links = new Set<string>();
    config.monitorChannels.forEach((link, index) => {
      const pair = `${link.monitorKey}\u0000${link.channelKey}`;
      if (links.has(pair)) {
        ctx.addIssue({
          code: "custom",
          path: ["monitorChannels", index],
          message: `duplicate assignment for monitor "${link.monitorKey}" and channel "${link.channelKey}"`,
        });
      }
      links.add(pair);
    });
  });

// ---- validation ----

export interface ConfigIssue {
  path: string;
  message: string;
}

/** Turn Zod issues into flat, UI-friendly `{ path, message }` entries. */
export function formatZodIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): ConfigIssue[] {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map((part) => String(part)).join(".") : "(root)",
    message: issue.message,
  }));
}

export type ParseWorkspaceConfigResult =
  | { success: true; data: WorkspaceConfig }
  | { success: false; errors: ConfigIssue[] };

/** Strictly validate an unknown JSON value as a workspace configuration. */
export function parseWorkspaceConfig(raw: unknown): ParseWorkspaceConfigResult {
  const parsed = workspaceConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return { success: false, errors: formatZodIssues(parsed.error.issues) };
  }
  return { success: true, data: parsed.data as WorkspaceConfig };
}

// ---- export (serializer) ----

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function timeOf(value: Date | string | null | undefined): number {
  if (value == null) return 0;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function toExportedMonitor(
  monitor: Monitor,
  key: string,
  includeSecrets: boolean,
  escalationChannelKey: string | null,
): ExportedWorkspaceMonitor {
  const isHttp = monitor.type === "http";
  const isWebsocket = monitor.type === "websocket";
  const isPush = monitor.type === "push";
  const isDns = monitor.type === "dns";
  const isGrpc = monitor.type === "grpc";
  const isWhois = monitor.type === "whois";
  const isSmtp = monitor.type === "smtp";

  let pushToken = monitor.pushToken ?? null;
  let slackWebhookUrl = monitor.slackWebhookUrl ?? null;
  let httpHeaders: Record<string, string> | null = null;
  if (monitor.httpHeaders && typeof monitor.httpHeaders === "object" && !Array.isArray(monitor.httpHeaders)) {
    httpHeaders = { ...(monitor.httpHeaders as Record<string, string>) };
  }
  let httpBody = monitor.httpBody ?? null;
  const redactedFields: MonitorRedactedField[] = [];

  if (!includeSecrets) {
    if (pushToken != null) {
      pushToken = null;
      redactedFields.push("pushToken");
    }
    if (slackWebhookUrl != null) {
      slackWebhookUrl = null;
      redactedFields.push("slackWebhookUrl");
    }
    if (httpHeaders) {
      let removed = false;
      const filtered: Record<string, string> = {};
      for (const [name, value] of Object.entries(httpHeaders)) {
        if (SENSITIVE_HEADER_RE.test(name)) removed = true;
        else filtered[name] = value;
      }
      if (removed) {
        httpHeaders = Object.keys(filtered).length > 0 ? filtered : null;
        redactedFields.push("httpHeaders");
      }
    }
    if (httpBody != null) {
      httpBody = null;
      redactedFields.push("httpBody");
    }
  }

  return {
    key,
    name: monitor.name,
    type: monitor.type,
    target: monitor.target,
    port: monitor.port ?? null,
    intervalSeconds: monitor.intervalSeconds,
    timeoutSeconds: monitor.timeoutSeconds,
    failureThreshold: monitor.failureThreshold,
    minFailedRegions: monitor.minFailedRegions ?? 1,
    responseTimeThresholdMs: monitor.responseTimeThresholdMs ?? null,
    responseTimeThresholdConsecutive: monitor.responseTimeThresholdConsecutive ?? 3,
    paused: monitor.status === "paused",
    // Type-specific fields are sanitized so the export is always re-importable.
    keyword: isHttp ? (monitor.keyword ?? null) : null,
    invertKeyword: isHttp ? (monitor.invertKeyword ?? false) : false,
    httpMethod: isHttp ? (monitor.httpMethod ?? "GET") : null,
    httpHeaders: isHttp || isWebsocket ? httpHeaders : null,
    httpBody: isHttp ? httpBody : null,
    httpExpectedStatus: isHttp ? (monitor.httpExpectedStatus ?? null) : null,
    httpAssertions: isHttp ? (monitor.httpAssertions ?? null) : null,
    expiryReminderDays: monitor.expiryReminderDays ?? null,
    ignoreTlsErrors: monitor.ignoreTlsErrors ?? false,
    graceSeconds: isPush ? (monitor.graceSeconds ?? null) : null,
    cronExpression: isPush ? (monitor.cronExpression ?? null) : null,
    cronTimezone:
      isPush && monitor.cronExpression ? (monitor.cronTimezone ?? "UTC") : null,
    maxRunSeconds: isPush ? (monitor.maxRunSeconds ?? null) : null,
    dnsRecordType: isDns ? (monitor.dnsRecordType ?? null) : null,
    dnsExpectedValue: isDns ? (monitor.dnsExpectedValue ?? null) : null,
    grpcService: isGrpc ? (monitor.grpcService ?? null) : null,
    grpcTls: isGrpc ? (monitor.grpcTls ?? false) : false,
    whoisServer: isWhois ? (monitor.whoisServer ?? null) : null,
    smtpStartTls: isSmtp ? (monitor.smtpStartTls ?? false) : false,
    notifyEmail: monitor.notifyEmail ?? null,
    slackWebhookUrl,
    telegramChatId: monitor.telegramChatId ?? null,
    alertReminderMinutes: monitor.alertReminderMinutes ?? null,
    maxReminders: monitor.maxReminders ?? 3,
    escalationChannelKey,
    pushToken: isPush ? pushToken : null,
    redactedFields,
  };
}

function toExportedChannel(
  channel: NotificationChannel,
  key: string,
  includeSecrets: boolean,
): ExportedWorkspaceChannel {
  const redactedFields: ChannelRedactedField[] = [];
  const raw = {
    slackWebhookUrl: channel.type === "slack" ? (channel.slackWebhookUrl ?? null) : null,
    telegramChatId: channel.type === "telegram" ? (channel.telegramChatId ?? null) : null,
    emailTo: channel.type === "email" ? (channel.emailTo ?? null) : null,
    webhookUrl: channel.type === "webhook" ? (channel.webhookUrl ?? null) : null,
    webhookSecret: channel.type === "webhook" ? (channel.webhookSecret ?? null) : null,
    discordWebhookUrl: channel.type === "discord" ? (channel.discordWebhookUrl ?? null) : null,
    ntfyServerUrl: channel.type === "ntfy" ? (channel.ntfyServerUrl ?? null) : null,
    ntfyTopic: channel.type === "ntfy" ? (channel.ntfyTopic ?? null) : null,
    ntfyToken: channel.type === "ntfy" ? (channel.ntfyToken ?? null) : null,
    ntfyPriority: channel.type === "ntfy" ? (channel.ntfyPriority ?? null) : null,
    ntfyTags: channel.type === "ntfy" ? (channel.ntfyTags ?? null) : null,
    gotifyServerUrl: channel.type === "gotify" ? (channel.gotifyServerUrl ?? null) : null,
    gotifyAppToken: channel.type === "gotify" ? (channel.gotifyAppToken ?? null) : null,
    gotifyPriority: channel.type === "gotify" ? (channel.gotifyPriority ?? null) : null,
    teamsWebhookUrl: channel.type === "teams" ? (channel.teamsWebhookUrl ?? null) : null,
    pagerdutyRoutingKey:
      channel.type === "pagerduty" ? (channel.pagerdutyRoutingKey ?? null) : null,
  };
  if (!includeSecrets) {
    for (const field of CHANNEL_SECRET_FIELDS) {
      if (raw[field] != null) {
        raw[field] = null;
        redactedFields.push(field);
      }
    }
  }
  return {
    key,
    name: channel.name,
    type: channel.type,
    notifyOn: channel.notifyOn ?? "all",
    ...raw,
    redactedFields,
  };
}

/** Serialize a workspace's configuration to the portable v1 document. */
export function buildWorkspaceConfig(
  source: WorkspaceConfigExportSource,
  options: { includeSecrets: boolean; now?: Date },
): WorkspaceConfig {
  const includeSecrets = options.includeSecrets;

  const sortedChannels = [...source.notificationChannels].sort(
    (a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id),
  );
  const channelKeyById = new Map<string, string>();
  const channelOrder = new Map<string, number>();
  const notificationChannels = sortedChannels.map((channel, index) => {
    const key = `channel-${index + 1}`;
    channelKeyById.set(channel.id, key);
    channelOrder.set(channel.id, index);
    return toExportedChannel(channel, key, includeSecrets);
  });

  const sortedMonitors = [...source.monitors].sort(
    (a, b) =>
      compareStrings(a.name, b.name) ||
      timeOf(a.createdAt) - timeOf(b.createdAt) ||
      compareStrings(a.id, b.id),
  );
  const monitorKeyById = new Map<string, string>();
  const monitors = sortedMonitors.map((monitor, index) => {
    const key = `monitor-${index + 1}`;
    monitorKeyById.set(monitor.id, key);
    const escalationChannelKey = monitor.escalationChannelId
      ? (channelKeyById.get(monitor.escalationChannelId) ?? null)
      : null;
    return toExportedMonitor(monitor, key, includeSecrets, escalationChannelKey);
  });

  const monitorChannels: Array<{ monitorKey: string; channelKey: string }> = [];
  for (const monitor of sortedMonitors) {
    const monitorKey = monitorKeyById.get(monitor.id)!;
    const channelIds = [...new Set(source.monitorChannelMap.get(monitor.id) ?? [])]
      .filter((id) => channelKeyById.has(id))
      .sort((a, b) => (channelOrder.get(a) ?? 0) - (channelOrder.get(b) ?? 0));
    for (const channelId of channelIds) {
      monitorChannels.push({ monitorKey, channelKey: channelKeyById.get(channelId)! });
    }
  }

  const sortedPages = [...source.statusPages].sort(
    (a, b) =>
      compareStrings(a.page.slug, b.page.slug) || compareStrings(a.page.id, b.page.id),
  );
  const statusPages: ExportedWorkspaceStatusPage[] = sortedPages.map(({ page, groups, monitorAssignments }) => {
    const sortedGroups = [...groups].sort(
      (a, b) =>
        a.position - b.position ||
        timeOf(a.createdAt) - timeOf(b.createdAt) ||
        compareStrings(a.id, b.id),
    );
    const groupKeyById = new Map<string, string>();
    const exportedGroups = sortedGroups.map((group, index) => {
      const key = `group-${index + 1}`;
      groupKeyById.set(group.id, key);
      return { key, name: group.name, position: group.position };
    });
    const exportedAssignments = [...monitorAssignments]
      .sort((a, b) => {
        const keyA = monitorKeyById.get(a.monitorId) ?? "";
        const keyB = monitorKeyById.get(b.monitorId) ?? "";
        return a.position - b.position || compareStrings(keyA, keyB);
      })
      .flatMap((assignment) => {
        const monitorKey = monitorKeyById.get(assignment.monitorId);
        if (!monitorKey) return [];
        return [
          {
            monitorKey,
            groupKey: assignment.groupId ? (groupKeyById.get(assignment.groupId) ?? null) : null,
            position: assignment.position,
          },
        ];
      });
    return {
      slug: page.slug,
      name: page.name,
      logoUrl: page.logoUrl ?? null,
      accentColor: page.accentColor ?? null,
      backgroundColor: page.backgroundColor ?? null,
      announcement: page.announcement ?? null,
      showUpcomingMaintenance: page.showUpcomingMaintenance ?? false,
      autoAnnounceMaintenance: page.autoAnnounceMaintenance ?? true,
      theme: normalizeStatusPageTheme(page.theme),
      themeMode: normalizeStatusPageThemeMode(page.themeMode),
      groups: exportedGroups,
      monitors: exportedAssignments,
    };
  });

  const maintenanceWindows: ExportedWorkspaceMaintenanceWindow[] = [...source.maintenanceWindows]
    .sort(
      (a, b) =>
        timeOf(a.startsAt) - timeOf(b.startsAt) ||
        compareStrings(a.name, b.name) ||
        compareStrings(a.id, b.id),
    )
    .map((window) => {
      let monitorKeys: string[] | null = null;
      if (window.monitorIds != null && window.monitorIds.length > 0) {
        monitorKeys = [...new Set(window.monitorIds)]
          .map((id) => monitorKeyById.get(id))
          .filter((key): key is string => key !== undefined)
          .sort((a, b) => compareStrings(a, b));
      }
      return {
        name: window.name,
        startsAt: new Date(window.startsAt).toISOString(),
        endsAt: new Date(window.endsAt).toISOString(),
        recurrence: window.recurrence,
        monitorKeys,
      };
    });

  const incidentTemplates: ExportedIncidentTemplate[] = [...source.incidentTemplates]
    .sort((a, b) => compareStrings(a.name, b.name) || timeOf(a.createdAt) - timeOf(b.createdAt))
    .map((template) => ({
      name: template.name,
      defaultStatus: template.defaultStatus,
      message: template.message,
    }));

  return {
    version: WORKSPACE_CONFIG_VERSION,
    exportedAt: (options.now ?? new Date()).toISOString(),
    secretsIncluded: includeSecrets,
    workspace: {
      name: source.workspace.name,
      settings: {
        retentionDays: source.workspace.retentionDays,
        digestEnabled: source.workspace.digestEnabled,
        digestDay: source.workspace.digestDay,
      },
    },
    monitors,
    notificationChannels,
    monitorChannels,
    statusPages,
    maintenanceWindows,
    incidentTemplates,
  };
}

// ---- import planning (validation + deterministic remapping) ----

export interface WorkspaceConfigImportContext {
  workspaceId: string;
  currentSettings: WorkspaceSettingsConfig;
  retentionPolicy?: { editable: boolean; hint?: string | null } | null;
  monitors: Monitor[];
  notificationChannels: NotificationChannel[];
  monitorChannelMap: Map<string, string[]>;
  statusPages: Array<{
    page: StatusPage;
    groups: StatusPageGroup[];
    monitorAssignments: Array<{ monitorId: string; groupId: string | null; position: number }>;
  }>;
  maintenanceWindows: MaintenanceWindow[];
  incidentTemplates: IncidentTemplate[];
  /** Slugs that exist in another workspace (globally unique). */
  foreignStatusPageSlugs?: Iterable<string>;
  /** Existing push-token owners across the instance (token → monitor id). */
  pushTokenOwners?: Map<string, string>;
}

export interface MonitorImportValues {
  name: string;
  type: Monitor["type"];
  target: string;
  port: number | null;
  intervalSeconds: number;
  timeoutSeconds: number;
  failureThreshold: number;
  minFailedRegions: number;
  responseTimeThresholdMs: number | null;
  responseTimeThresholdConsecutive: number;
  keyword: string | null;
  invertKeyword: boolean;
  httpMethod: string | null;
  httpHeaders: Record<string, string> | null;
  httpBody: string | null;
  httpExpectedStatus: string | null;
  httpAssertions: Monitor["httpAssertions"];
  expiryReminderDays: number | null;
  ignoreTlsErrors: boolean;
  graceSeconds: number | null;
  cronExpression: string | null;
  cronTimezone: string | null;
  maxRunSeconds: number | null;
  dnsRecordType: string | null;
  dnsExpectedValue: string | null;
  grpcService: string | null;
  grpcTls: boolean;
  whoisServer: string | null;
  smtpStartTls: boolean;
  notifyEmail: string | null;
  slackWebhookUrl: string | null;
  telegramChatId: string | null;
  alertReminderMinutes: number | null;
  maxReminders: number;
}

export interface ChannelImportValues {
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
  notifyOn: NotificationChannel["notifyOn"];
}

export interface ApplyMonitorEntry {
  key: string;
  existingId: string | null;
  values: MonitorImportValues | null;
  paused: boolean;
  pushToken: string | null;
  escalationChannelKey: string | null;
}

export interface ApplyChannelEntry {
  key: string;
  existingId: string | null;
  values: ChannelImportValues | null;
}

export interface ApplyStatusPageEntry {
  existingId: string | null;
  slug: string;
  values: {
    name: string;
    logoUrl: string | null;
    accentColor: string | null;
    backgroundColor: string | null;
    announcement: string | null;
    showUpcomingMaintenance: boolean;
    autoAnnounceMaintenance: boolean;
    theme: (typeof STATUS_PAGE_THEME_IDS)[number];
    themeMode: (typeof STATUS_PAGE_THEME_MODES)[number];
  };
  groups: Array<{ key: string; name: string; position: number }>;
  monitors: Array<{ monitorKey: string; groupKey: string | null; position: number }>;
}

export interface ApplyMaintenanceWindowEntry {
  existingId: string | null;
  name: string;
  startsAt: Date;
  endsAt: Date;
  recurrence: MaintenanceWindow["recurrence"];
  monitorKeys: string[] | null;
}

export interface ApplyIncidentTemplateEntry {
  existingId: string | null;
  name: string;
  defaultStatus: IncidentTemplate["defaultStatus"];
  message: string;
}

export interface WorkspaceConfigApplyPlan {
  settingsPatch: {
    digestEnabled?: boolean;
    digestDay?: number;
    retentionDays?: number | null;
  } | null;
  monitors: ApplyMonitorEntry[];
  channels: ApplyChannelEntry[];
  monitorChannels: Array<{ monitorKey: string; channelKey: string }>;
  statusPages: ApplyStatusPageEntry[];
  maintenanceWindows: ApplyMaintenanceWindowEntry[];
  incidentTemplates: ApplyIncidentTemplateEntry[];
}

export interface SectionSummary {
  created: number;
  updated: number;
  skipped: number;
}

export interface ImportSummary {
  settings: { updated: boolean };
  monitors: SectionSummary;
  channels: SectionSummary;
  monitorChannels: SectionSummary;
  statusPages: SectionSummary;
  maintenanceWindows: SectionSummary;
  incidentTemplates: SectionSummary;
  totals: { created: number; updated: number; skipped: number };
}

export interface WorkspaceConfigImportPlan {
  ok: boolean;
  errors: ConfigIssue[];
  warnings: ConfigIssue[];
  summary: ImportSummary;
  apply: WorkspaceConfigApplyPlan;
}

function emptySummary(): ImportSummary {
  const zero = (): SectionSummary => ({ created: 0, updated: 0, skipped: 0 });
  return {
    settings: { updated: false },
    monitors: zero(),
    channels: zero(),
    monitorChannels: zero(),
    statusPages: zero(),
    maintenanceWindows: zero(),
    incidentTemplates: zero(),
    totals: { created: 0, updated: 0, skipped: 0 },
  };
}

function toMonitorImportValues(monitor: ExportedWorkspaceMonitor): MonitorImportValues {
  const target = monitor.type === "push" ? "push" : monitor.target;
  return {
    name: monitor.name,
    type: monitor.type,
    target,
    port: monitor.port,
    intervalSeconds: monitor.intervalSeconds,
    timeoutSeconds: monitor.timeoutSeconds,
    failureThreshold: monitor.failureThreshold,
    minFailedRegions: monitor.minFailedRegions ?? 1,
    responseTimeThresholdMs: monitor.responseTimeThresholdMs,
    responseTimeThresholdConsecutive: monitor.responseTimeThresholdConsecutive,
    keyword: monitor.keyword,
    invertKeyword: monitor.invertKeyword,
    httpMethod: monitor.httpMethod,
    httpHeaders: monitor.httpHeaders,
    httpBody: monitor.httpBody,
    httpExpectedStatus: monitor.httpExpectedStatus,
    httpAssertions: monitor.httpAssertions ?? null,
    expiryReminderDays: monitor.expiryReminderDays,
    ignoreTlsErrors: monitor.ignoreTlsErrors,
    graceSeconds: monitor.graceSeconds,
    cronExpression: monitor.cronExpression,
    cronTimezone: monitor.cronTimezone,
    maxRunSeconds: monitor.maxRunSeconds,
    dnsRecordType: monitor.dnsRecordType,
    dnsExpectedValue: monitor.dnsExpectedValue,
    grpcService: monitor.grpcService,
    grpcTls: monitor.grpcTls,
    whoisServer: monitor.whoisServer,
    smtpStartTls: monitor.smtpStartTls,
    notifyEmail: monitor.notifyEmail,
    slackWebhookUrl: monitor.slackWebhookUrl,
    telegramChatId: monitor.telegramChatId,
    alertReminderMinutes: monitor.alertReminderMinutes,
    maxReminders: monitor.maxReminders,
  };
}

function toChannelImportValues(channel: ExportedWorkspaceChannel): ChannelImportValues {
  return {
    name: channel.name,
    type: channel.type,
    slackWebhookUrl: channel.slackWebhookUrl,
    telegramChatId: channel.telegramChatId,
    emailTo: channel.emailTo,
    webhookUrl: channel.webhookUrl,
    webhookSecret: channel.webhookSecret,
    discordWebhookUrl: channel.discordWebhookUrl,
    ntfyServerUrl: channel.ntfyServerUrl,
    ntfyTopic: channel.ntfyTopic,
    ntfyToken: channel.ntfyToken,
    ntfyPriority: channel.ntfyPriority,
    ntfyTags: channel.ntfyTags,
    gotifyServerUrl: channel.gotifyServerUrl,
    gotifyAppToken: channel.gotifyAppToken,
    gotifyPriority: channel.gotifyPriority,
    teamsWebhookUrl: channel.teamsWebhookUrl,
    pagerdutyRoutingKey: channel.pagerdutyRoutingKey,
    notifyOn: channel.notifyOn,
  };
}

function channelConfigDiffers(existing: NotificationChannel, imported: ExportedWorkspaceChannel): boolean {
  if ((existing.notifyOn ?? "all") !== imported.notifyOn) return true;
  switch (imported.type) {
    case "slack":
      return (existing.slackWebhookUrl ?? null) !== imported.slackWebhookUrl;
    case "telegram":
      return (existing.telegramChatId ?? null) !== imported.telegramChatId;
    case "email":
      return (existing.emailTo ?? null) !== imported.emailTo;
    case "webhook":
      return (
        (existing.webhookUrl ?? null) !== imported.webhookUrl ||
        (existing.webhookSecret ?? null) !== imported.webhookSecret
      );
    case "discord":
      return (existing.discordWebhookUrl ?? null) !== imported.discordWebhookUrl;
    case "ntfy":
      return (
        (existing.ntfyServerUrl ?? null) !== imported.ntfyServerUrl ||
        (existing.ntfyTopic ?? null) !== imported.ntfyTopic ||
        (existing.ntfyToken ?? null) !== imported.ntfyToken ||
        (existing.ntfyPriority ?? null) !== imported.ntfyPriority ||
        (existing.ntfyTags ?? null) !== imported.ntfyTags
      );
    case "gotify":
      return (
        (existing.gotifyServerUrl ?? null) !== imported.gotifyServerUrl ||
        (existing.gotifyAppToken ?? null) !== imported.gotifyAppToken ||
        (existing.gotifyPriority ?? null) !== imported.gotifyPriority
      );
    case "teams":
      return (existing.teamsWebhookUrl ?? null) !== imported.teamsWebhookUrl;
    case "pagerduty":
      return (existing.pagerdutyRoutingKey ?? null) !== imported.pagerdutyRoutingKey;
  }
}

/**
 * Validate cross-references/conflicts against the current workspace state and
 * build a deterministic create/skip/update plan. Pure: performs no I/O and
 * never mutates `config` or `context`.
 */
export function planWorkspaceConfigImport(
  config: WorkspaceConfig,
  context: WorkspaceConfigImportContext,
): WorkspaceConfigImportPlan {
  const errors: ConfigIssue[] = [];
  const warnings: ConfigIssue[] = [];
  const summary = emptySummary();
  const apply: WorkspaceConfigApplyPlan = {
    settingsPatch: null,
    monitors: [],
    channels: [],
    monitorChannels: [],
    statusPages: [],
    maintenanceWindows: [],
    incidentTemplates: [],
  };

  // ---- workspace settings ----
  const importedSettings = config.workspace.settings;
  const currentSettings = context.currentSettings;
  const settingsPatch: NonNullable<WorkspaceConfigApplyPlan["settingsPatch"]> = {};
  if (importedSettings.digestEnabled !== currentSettings.digestEnabled) {
    settingsPatch.digestEnabled = importedSettings.digestEnabled;
  }
  if (importedSettings.digestDay !== currentSettings.digestDay) {
    settingsPatch.digestDay = importedSettings.digestDay;
  }
  if (importedSettings.retentionDays !== currentSettings.retentionDays) {
    if (context.retentionPolicy && !context.retentionPolicy.editable) {
      warnings.push({
        path: "workspace.settings.retentionDays",
        message:
          context.retentionPolicy.hint ??
          "Retention is managed by this deployment; keeping the current retention setting.",
      });
    } else {
      settingsPatch.retentionDays = importedSettings.retentionDays;
    }
  }
  if (Object.keys(settingsPatch).length > 0) {
    summary.settings.updated = true;
    apply.settingsPatch = settingsPatch;
  }

  // ---- monitors ----
  const existingMonitorsByName = new Map<string, Monitor[]>();
  for (const monitor of context.monitors) {
    const list = existingMonitorsByName.get(monitor.name) ?? [];
    list.push(monitor);
    existingMonitorsByName.set(monitor.name, list);
  }
  const warnedDuplicateMonitors = new Set<string>();
  const monitorConfigKeys = new Set(config.monitors.map((m) => m.key));
  const channelConfigKeys = new Set(config.notificationChannels.map((c) => c.key));
  const monitorExistingIds = new Map<string, string>();
  const claimedPushTokens = new Set(context.pushTokenOwners?.keys() ?? []);

  config.monitors.forEach((monitor, index) => {
    if (monitor.escalationChannelKey !== null && !channelConfigKeys.has(monitor.escalationChannelKey)) {
      errors.push({
        path: `monitors.${index}.escalationChannelKey`,
        message: `Unknown channel key "${monitor.escalationChannelKey}".`,
      });
    }
    const matches = existingMonitorsByName.get(monitor.name) ?? [];
    const existing = matches[0];
    if (existing) {
      if (matches.length > 1 && !warnedDuplicateMonitors.has(monitor.name)) {
        warnedDuplicateMonitors.add(monitor.name);
        warnings.push({
          path: `monitors.${index}`,
          message: `Multiple existing monitors are named "${monitor.name}"; reusing the first match.`,
        });
      }
      if (existing.type !== monitor.type) {
        warnings.push({
          path: `monitors.${index}`,
          message: `Monitor "${monitor.name}" already exists with type ${existing.type}; keeping the existing monitor.`,
        });
      }
      summary.monitors.skipped += 1;
      monitorExistingIds.set(monitor.key, existing.id);
      apply.monitors.push({
        key: monitor.key,
        existingId: existing.id,
        values: null,
        paused: false,
        pushToken: null,
        escalationChannelKey: null,
      });
      return;
    }

    let pushToken: string | null = null;
    if (monitor.type === "push" && monitor.pushToken) {
      if (claimedPushTokens.has(monitor.pushToken)) {
        warnings.push({
          path: `monitors.${index}.pushToken`,
          message: `Monitor "${monitor.name}": push token is already in use; a new token will be generated.`,
        });
      } else {
        pushToken = monitor.pushToken;
        claimedPushTokens.add(monitor.pushToken);
      }
    }
    if (monitor.redactedFields.length > 0) {
      warnings.push({
        path: `monitors.${index}`,
        message: `Monitor "${monitor.name}": redacted fields (${monitor.redactedFields.join(", ")}) are not included; configure them after import.`,
      });
    }
    summary.monitors.created += 1;
    apply.monitors.push({
      key: monitor.key,
      existingId: null,
      values: toMonitorImportValues(monitor),
      paused: monitor.paused,
      pushToken,
      escalationChannelKey: monitor.escalationChannelKey,
    });
  });

  // ---- notification channels ----
  const existingChannelsByName = new Map<string, NotificationChannel[]>();
  for (const channel of context.notificationChannels) {
    const list = existingChannelsByName.get(channel.name) ?? [];
    list.push(channel);
    existingChannelsByName.set(channel.name, list);
  }
  const warnedDuplicateChannels = new Set<string>();
  const channelExistingIds = new Map<string, string>();

  config.notificationChannels.forEach((channel, index) => {
    const matches = existingChannelsByName.get(channel.name) ?? [];
    const existing = matches[0];
    if (existing) {
      if (matches.length > 1 && !warnedDuplicateChannels.has(channel.name)) {
        warnedDuplicateChannels.add(channel.name);
        warnings.push({
          path: `notificationChannels.${index}`,
          message: `Multiple existing channels are named "${channel.name}"; reusing the first match.`,
        });
      }
      channelExistingIds.set(channel.key, existing.id);
      apply.channels.push({
        key: channel.key,
        existingId: existing.id,
        values: null,
      });
      if (existing.type !== channel.type) {
        errors.push({
          path: `notificationChannels.${index}`,
          message: `Channel "${channel.name}" already exists with a different type (${existing.type}); rename one of them and retry.`,
        });
        return;
      }
      summary.channels.skipped += 1;
      if (channelConfigDiffers(existing, channel)) {
        warnings.push({
          path: `notificationChannels.${index}`,
          message: `Channel "${channel.name}" already exists with different settings; keeping the existing channel.`,
        });
      }
      return;
    }

    if (channel.redactedFields.length > 0) {
      warnings.push({
        path: `notificationChannels.${index}`,
        message: `Channel "${channel.name}": redacted fields (${channel.redactedFields.join(", ")}) are not included; set them after import.`,
      });
    }
    summary.channels.created += 1;
    apply.channels.push({
      key: channel.key,
      existingId: null,
      values: toChannelImportValues(channel),
    });
  });

  // ---- monitor ↔ channel assignments ----
  const existingLinkSet = new Set<string>();
  for (const [monitorId, channelIds] of context.monitorChannelMap) {
    for (const channelId of channelIds) existingLinkSet.add(`${monitorId}\u0000${channelId}`);
  }
  const seenLinks = new Set<string>();
  config.monitorChannels.forEach((link, index) => {
    if (!monitorConfigKeys.has(link.monitorKey)) {
      errors.push({
        path: `monitorChannels.${index}.monitorKey`,
        message: `Unknown monitor key "${link.monitorKey}".`,
      });
      return;
    }
    if (!config.notificationChannels.some((channel) => channel.key === link.channelKey)) {
      errors.push({
        path: `monitorChannels.${index}.channelKey`,
        message: `Unknown channel key "${link.channelKey}".`,
      });
      return;
    }
    const pair = `${link.monitorKey}\u0000${link.channelKey}`;
    if (seenLinks.has(pair)) {
      errors.push({
        path: `monitorChannels.${index}`,
        message: `Duplicate assignment for monitor "${link.monitorKey}" and channel "${link.channelKey}".`,
      });
      return;
    }
    seenLinks.add(pair);
    const monitorId = monitorExistingIds.get(link.monitorKey);
    const channelId = channelExistingIds.get(link.channelKey);
    const alreadyLinked =
      monitorId !== undefined &&
      channelId !== undefined &&
      existingLinkSet.has(`${monitorId}\u0000${channelId}`);
    if (alreadyLinked) {
      summary.monitorChannels.skipped += 1;
    } else {
      summary.monitorChannels.created += 1;
      apply.monitorChannels.push({ monitorKey: link.monitorKey, channelKey: link.channelKey });
    }
  });

  // ---- status pages ----
  const existingPagesBySlug = new Map(context.statusPages.map((entry) => [entry.page.slug, entry]));
  const foreignSlugs = new Set(context.foreignStatusPageSlugs ?? []);
  const seenPageSlugs = new Set<string>();

  config.statusPages.forEach((page, pageIndex) => {
    if (seenPageSlugs.has(page.slug)) {
      errors.push({
        path: `statusPages.${pageIndex}.slug`,
        message: `Duplicate status page slug "${page.slug}".`,
      });
      return;
    }
    seenPageSlugs.add(page.slug);
    if (foreignSlugs.has(page.slug)) {
      errors.push({
        path: `statusPages.${pageIndex}.slug`,
        message: `Status page slug "${page.slug}" is already used by another workspace.`,
      });
      return;
    }

    let pageInvalid = false;
    const groupKeys = new Set<string>();
    page.groups.forEach((group, groupIndex) => {
      if (groupKeys.has(group.key)) {
        errors.push({
          path: `statusPages.${pageIndex}.groups.${groupIndex}.key`,
          message: `Duplicate group key "${group.key}".`,
        });
        pageInvalid = true;
      }
      groupKeys.add(group.key);
    });
    const assignedMonitorKeys = new Set<string>();
    page.monitors.forEach((assignment, monitorIndex) => {
      if (!monitorConfigKeys.has(assignment.monitorKey)) {
        errors.push({
          path: `statusPages.${pageIndex}.monitors.${monitorIndex}.monitorKey`,
          message: `Unknown monitor key "${assignment.monitorKey}".`,
        });
        pageInvalid = true;
      }
      if (assignment.groupKey !== null && !groupKeys.has(assignment.groupKey)) {
        errors.push({
          path: `statusPages.${pageIndex}.monitors.${monitorIndex}.groupKey`,
          message: `Unknown group key "${assignment.groupKey}".`,
        });
        pageInvalid = true;
      }
      if (assignedMonitorKeys.has(assignment.monitorKey)) {
        errors.push({
          path: `statusPages.${pageIndex}.monitors.${monitorIndex}.monitorKey`,
          message: `Monitor key "${assignment.monitorKey}" is listed more than once on this status page.`,
        });
        pageInvalid = true;
      }
      assignedMonitorKeys.add(assignment.monitorKey);
    });
    if (pageInvalid) return;

    const values = {
      name: page.name,
      logoUrl: page.logoUrl,
      accentColor: page.accentColor,
      backgroundColor: page.backgroundColor,
      announcement: page.announcement,
      showUpcomingMaintenance: page.showUpcomingMaintenance,
      autoAnnounceMaintenance: page.autoAnnounceMaintenance ?? true,
      theme: page.theme,
      themeMode: page.themeMode,
    };
    const groups = page.groups.map((group) => ({
      key: group.key,
      name: group.name,
      position: group.position,
    }));
    const monitors = page.monitors.map((assignment) => ({
      monitorKey: assignment.monitorKey,
      groupKey: assignment.groupKey,
      position: assignment.position,
    }));
    const existing = existingPagesBySlug.get(page.slug);
    if (!existing) {
      summary.statusPages.created += 1;
      apply.statusPages.push({ existingId: null, slug: page.slug, values, groups, monitors });
      return;
    }

    const existingPage = existing.page;
    const brandingEqual =
      existingPage.name === values.name &&
      (existingPage.logoUrl ?? null) === values.logoUrl &&
      (existingPage.accentColor ?? null) === values.accentColor &&
      (existingPage.backgroundColor ?? null) === values.backgroundColor &&
      (existingPage.announcement ?? null) === values.announcement &&
      (existingPage.showUpcomingMaintenance ?? false) === values.showUpcomingMaintenance &&
      (existingPage.autoAnnounceMaintenance ?? true) === values.autoAnnounceMaintenance &&
      (existingPage.theme ?? "classic") === values.theme &&
      (existingPage.themeMode ?? "system") === values.themeMode;

    const tupleKey = (name: string, position: number) => `${position}\u0000${name}`;
    const existingGroupTuples = existing.groups
      .map((group) => tupleKey(group.name, group.position))
      .sort(compareStrings);
    const importedGroupTuples = groups
      .map((group) => tupleKey(group.name, group.position))
      .sort(compareStrings);
    const groupsEqual =
      existingGroupTuples.length === importedGroupTuples.length &&
      existingGroupTuples.every((tuple, i) => tuple === importedGroupTuples[i]);

    const importedGroupByKey = new Map(groups.map((group) => [group.key, group]));
    const existingGroupById = new Map(existing.groups.map((group) => [group.id, group]));
    const importedAssignments = page.monitors.map((assignment) => {
      const monitorId = monitorExistingIds.get(assignment.monitorKey) ?? null;
      const group = assignment.groupKey ? importedGroupByKey.get(assignment.groupKey) : undefined;
      return {
        monitorId,
        position: assignment.position,
        groupName: group?.name ?? null,
        groupPosition: group?.position ?? null,
      };
    });
    const allMonitorsExisting = importedAssignments.every((entry) => entry.monitorId !== null);
    const existingAssignments = existing.monitorAssignments.map((assignment) => {
      const group = assignment.groupId ? existingGroupById.get(assignment.groupId) : undefined;
      return {
        monitorId: assignment.monitorId,
        position: assignment.position,
        groupName: group?.name ?? null,
        groupPosition: group?.position ?? null,
      };
    });
    const assignTuple = (entry: {
      monitorId: string | null;
      position: number;
      groupName: string | null;
      groupPosition: number | null;
    }) =>
      `${entry.monitorId}\u0000${entry.position}\u0000${entry.groupName ?? ""}\u0000${entry.groupPosition ?? ""}`;
    const existingAssignmentTuples = existingAssignments.map(assignTuple).sort(compareStrings);
    const importedAssignmentTuples = importedAssignments.map(assignTuple).sort(compareStrings);
    const assignmentsEqual =
      allMonitorsExisting &&
      existingAssignmentTuples.length === importedAssignmentTuples.length &&
      existingAssignmentTuples.every((tuple, i) => tuple === importedAssignmentTuples[i]);

    if (brandingEqual && groupsEqual && assignmentsEqual) {
      summary.statusPages.skipped += 1;
      return;
    }
    summary.statusPages.updated += 1;
    apply.statusPages.push({
      existingId: existing.page.id,
      slug: page.slug,
      values,
      groups,
      monitors,
    });
  });

  // ---- maintenance windows ----
  const existingWindowsByName = new Map<string, MaintenanceWindow[]>();
  for (const window of context.maintenanceWindows) {
    const list = existingWindowsByName.get(window.name) ?? [];
    list.push(window);
    existingWindowsByName.set(window.name, list);
  }
  const warnedDuplicateWindows = new Set<string>();

  config.maintenanceWindows.forEach((window, index) => {
    if (window.monitorKeys !== null) {
      let invalid = false;
      window.monitorKeys.forEach((key, keyIndex) => {
        if (!monitorConfigKeys.has(key)) {
          errors.push({
            path: `maintenanceWindows.${index}.monitorKeys.${keyIndex}`,
            message: `Unknown monitor key "${key}".`,
          });
          invalid = true;
        }
      });
      if (invalid) return;
      if (window.monitorKeys.length === 0) {
        warnings.push({
          path: `maintenanceWindows.${index}.monitorKeys`,
          message: `Maintenance window "${window.name}" does not reference any monitors; skipped.`,
        });
        summary.maintenanceWindows.skipped += 1;
        return;
      }
    }

    const startsAt = new Date(window.startsAt);
    const endsAt = new Date(window.endsAt);
    const matches = existingWindowsByName.get(window.name) ?? [];
    const existing = matches[0];
    if (existing) {
      if (matches.length > 1 && !warnedDuplicateWindows.has(window.name)) {
        warnedDuplicateWindows.add(window.name);
        warnings.push({
          path: `maintenanceWindows.${index}`,
          message: `Multiple existing maintenance windows are named "${window.name}"; reusing the first match.`,
        });
      }
      const existingScope =
        existing.monitorIds == null || existing.monitorIds.length === 0
          ? null
          : [...new Set(existing.monitorIds)].sort(compareStrings);
      let importedScope: string[] | null = null;
      let allExistingMonitors = true;
      if (window.monitorKeys !== null) {
        const ids: string[] = [];
        for (const key of window.monitorKeys) {
          const id = monitorExistingIds.get(key);
          if (id === undefined) {
            allExistingMonitors = false;
            break;
          }
          ids.push(id);
        }
        importedScope = allExistingMonitors ? [...new Set(ids)].sort(compareStrings) : null;
      }
      const sameScope =
        window.monitorKeys === null
          ? existingScope === null
          : allExistingMonitors &&
            existingScope !== null &&
            importedScope !== null &&
            existingScope.length === importedScope.length &&
            existingScope.every((id, i) => id === importedScope![i]);
      const equal =
        existing.startsAt.getTime() === startsAt.getTime() &&
        existing.endsAt.getTime() === endsAt.getTime() &&
        existing.recurrence === window.recurrence &&
        sameScope;
      if (equal) {
        summary.maintenanceWindows.skipped += 1;
        return;
      }
      summary.maintenanceWindows.updated += 1;
      apply.maintenanceWindows.push({
        existingId: existing.id,
        name: window.name,
        startsAt,
        endsAt,
        recurrence: window.recurrence,
        monitorKeys: window.monitorKeys,
      });
      return;
    }

    summary.maintenanceWindows.created += 1;
    apply.maintenanceWindows.push({
      existingId: null,
      name: window.name,
      startsAt,
      endsAt,
      recurrence: window.recurrence,
      monitorKeys: window.monitorKeys,
    });
  });

  // ---- incident update templates ----
  const existingTemplatesByName = new Map(context.incidentTemplates.map((tpl) => [tpl.name, tpl]));
  config.incidentTemplates.forEach((template) => {
    const existing = existingTemplatesByName.get(template.name);
    if (!existing) {
      summary.incidentTemplates.created += 1;
      apply.incidentTemplates.push({
        existingId: null,
        name: template.name,
        defaultStatus: template.defaultStatus,
        message: template.message,
      });
      return;
    }
    const equal =
      existing.defaultStatus === template.defaultStatus && existing.message === template.message;
    if (equal) {
      summary.incidentTemplates.skipped += 1;
      return;
    }
    summary.incidentTemplates.updated += 1;
    apply.incidentTemplates.push({
      existingId: existing.id,
      name: template.name,
      defaultStatus: template.defaultStatus,
      message: template.message,
    });
  });

  const sections = [
    summary.monitors,
    summary.channels,
    summary.monitorChannels,
    summary.statusPages,
    summary.maintenanceWindows,
    summary.incidentTemplates,
  ];
  summary.totals = {
    created: sections.reduce((total, section) => total + section.created, 0),
    updated:
      sections.reduce((total, section) => total + section.updated, 0) +
      (summary.settings.updated ? 1 : 0),
    skipped: sections.reduce((total, section) => total + section.skipped, 0),
  };

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary,
    apply,
  };
}
