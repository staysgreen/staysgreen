export interface ApiScopeInfo {
  name: string;
  title: string;
  description: string;
  group: string;
}

export interface ApiPresetInfo {
  id: string;
  title: string;
  description: string;
  scopes: string[];
}

export interface ApiTokenMeta {
  scopes: ApiScopeInfo[];
  presets: ApiPresetInfo[];
  tokenPrefix?: string;
  authHeader?: string;
  workspaceHeader?: string;
}

export interface ApiTokenItem {
  id: string;
  name: string;
  tokenPrefix: string;
  workspaceId: string | null;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp?: string | null;
  revokedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface WorkspaceOption {
  id: string;
  name: string;
  role: string;
}

/** Deterministic UTC formatter so SSR and client markup always agree. */
export function formatDate(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
