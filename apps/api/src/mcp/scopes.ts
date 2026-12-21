import type { McpExtension } from "./extension";

export interface McpScopeDefinition {
  name: string;
  title: string;
  description: string;
  group: string;
}

export interface McpScopePreset {
  id: string;
  title: string;
  description: string;
  scopes: string[];
}

/** Built-in MCP scopes. Extension scopes are merged in at app startup. */
export const CORE_SCOPES: McpScopeDefinition[] = [
  { name: "account:read", title: "Account read", description: "Read your profile.", group: "Account" },
  { name: "account:write", title: "Account write", description: "Update your profile (not password/login).", group: "Account" },
  { name: "monitors:read", title: "Monitors read", description: "List monitors, checks, incidents and uptime.", group: "Monitoring" },
  { name: "monitors:write", title: "Monitors write", description: "Create, update, import, export and pause monitors.", group: "Monitoring" },
  { name: "incidents:read", title: "Incidents read", description: "Read incident timelines, notes, postmortems and update templates.", group: "Monitoring" },
  { name: "incidents:write", title: "Incidents write", description: "Acknowledge incidents, edit notes/postmortems, add updates and manage templates.", group: "Monitoring" },
  { name: "maintenance:read", title: "Maintenance read", description: "List maintenance windows.", group: "Monitoring" },
  { name: "maintenance:write", title: "Maintenance write", description: "Create, update and delete maintenance windows.", group: "Monitoring" },
  { name: "channels:read", title: "Channels read", description: "List notification channels (secrets redacted).", group: "Notifications" },
  { name: "channels:write", title: "Channels write", description: "Create, update and test notification channels.", group: "Notifications" },
  { name: "notifications:read", title: "Notifications read", description: "Read in-app notifications.", group: "Notifications" },
  { name: "notifications:write", title: "Notifications write", description: "Mark in-app notifications read.", group: "Notifications" },
  { name: "statuspages:read", title: "Status pages read", description: "Read status pages, groups and domains.", group: "Status pages" },
  { name: "statuspages:write", title: "Status pages write", description: "Create, update and configure status pages, groups, domains and logos.", group: "Status pages" },
  { name: "workspace:read", title: "Workspace read", description: "Read workspace settings, members and invites.", group: "Workspace" },
  { name: "workspace:admin", title: "Workspace admin", description: "Change workspace settings, members and invites.", group: "Workspace" },
  { name: "audit:read", title: "Audit log read", description: "Read the workspace audit trail (admin role still required).", group: "Workspace" },
  { name: "secrets:read", title: "Secrets read", description: "Reveal push tokens, webhook URLs/secrets, sensitive HTTP headers/bodies and invite links.", group: "Security" },
  { name: "danger:write", title: "Destructive operations", description: "Allow deletes, bulk actions, token rotation and ownership transfer (confirmation still required).", group: "Security" },
];

export const CORE_PRESETS: McpScopePreset[] = [
  {
    id: "read_only",
    title: "Read-only",
    description: "Inspect monitors, incidents, status pages, channels and workspace data.",
    scopes: [
      "account:read",
      "monitors:read",
      "incidents:read",
      "maintenance:read",
      "channels:read",
      "notifications:read",
      "statuspages:read",
      "workspace:read",
      "audit:read",
    ],
  },
  {
    id: "operator",
    title: "Operator",
    description: "Day-to-day monitoring and status page operations, without admin or destructive actions.",
    scopes: [
      "account:read",
      "account:write",
      "monitors:read",
      "monitors:write",
      "incidents:read",
      "incidents:write",
      "maintenance:read",
      "maintenance:write",
      "channels:read",
      "channels:write",
      "notifications:read",
      "notifications:write",
      "statuspages:read",
      "statuspages:write",
      "workspace:read",
    ],
  },
  {
    id: "admin",
    title: "Admin",
    description: "Operator plus workspace administration, audit logs and secrets.",
    scopes: [
      "account:read",
      "account:write",
      "monitors:read",
      "monitors:write",
      "incidents:read",
      "incidents:write",
      "maintenance:read",
      "maintenance:write",
      "channels:read",
      "channels:write",
      "notifications:read",
      "notifications:write",
      "statuspages:read",
      "statuspages:write",
      "workspace:read",
      "workspace:admin",
      "audit:read",
      "secrets:read",
    ],
  },
  {
    id: "full",
    title: "Full access",
    description: "Everything the authenticated user's workspace role permits, including destructive operations.",
    scopes: [
      "account:read",
      "account:write",
      "monitors:read",
      "monitors:write",
      "incidents:read",
      "incidents:write",
      "maintenance:read",
      "maintenance:write",
      "channels:read",
      "channels:write",
      "notifications:read",
      "notifications:write",
      "statuspages:read",
      "statuspages:write",
      "workspace:read",
      "workspace:admin",
      "audit:read",
      "secrets:read",
      "danger:write",
    ],
  },
];

/** Scopes that imply other scopes (e.g. write includes read). */
export function expandScopes(granted: string[]): Set<string> {
  const set = new Set(granted);
  for (const scope of granted) {
    if (scope.endsWith(":write")) set.add(`${scope.slice(0, -":write".length)}:read`);
    if (scope === "workspace:admin") set.add("workspace:read");
  }
  return set;
}

/** True when every required scope is satisfied (expanding write→read). */
export function hasScopes(granted: string[], required: string[]): boolean {
  if (required.length === 0) return true;
  const effective = expandScopes(granted);
  return required.every((scope) => effective.has(scope));
}

export function isKnownScope(name: string, catalog: McpScopeDefinition[]): boolean {
  return catalog.some((s) => s.name === name);
}

export interface McpCatalog {
  scopes: McpScopeDefinition[];
  presets: McpScopePreset[];
}

/** Merges core scopes/presets with contribution from extensions (dedupe by name/id). */
export function buildMcpCatalog(extensions: McpExtension[]): McpCatalog {
  const scopes = [...CORE_SCOPES];
  const presets = [...CORE_PRESETS];
  const scopeNames = new Set(scopes.map((s) => s.name));
  const presetIds = new Set(presets.map((p) => p.id));
  for (const ext of extensions) {
    for (const scope of ext.scopes ?? []) {
      if (scopeNames.has(scope.name)) continue;
      scopeNames.add(scope.name);
      scopes.push({
        name: scope.name,
        title: scope.title ?? scope.name,
        description: scope.description ?? "",
        group: scope.group ?? ext.name,
      });
    }
    for (const preset of ext.scopePresets ?? []) {
      if (presetIds.has(preset.id)) continue;
      presetIds.add(preset.id);
      presets.push(preset);
    }
  }
  return { scopes, presets };
}
