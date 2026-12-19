export interface McpScopeInfo {
  name: string;
  title: string;
  description: string;
  group: string;
}

export interface McpPresetInfo {
  id: string;
  title: string;
  description: string;
  scopes: string[];
}

export interface McpMeta {
  publicUrl: string;
  issuer: string;
  scopes: McpScopeInfo[];
  presets: McpPresetInfo[];
}

export interface McpTokenItem {
  id: string;
  name: string;
  kind: string;
  workspaceId: string | null;
  scopes: string[];
  tokenPrefix: string;
  clientId: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface McpConnectionItem {
  clientId: string;
  clientName: string | null;
  scopes: string[];
  workspaceIds: Array<string | null>;
  createdAt: string;
  lastUsedAt: string | null;
  tokenCount: number;
}

export interface WorkspaceOption {
  id: string;
  name: string;
  role: string;
}

export function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}
