/**
 * Workspace types and normalization helpers shared by server components and
 * client components. Kept free of `next/headers` (unlike `@/lib/api`) so the
 * command palette and other client code can import it.
 */

export interface Workspace {
  id: string;
  name: string;
  createdAt: string;
  role: string;
  /** Weekly digest e-mail opt-in (server default: false). */
  digestEnabled?: boolean;
  /** Send weekday, 0–6 (0 = Sunday … 6 = Saturday), default 1 = Monday. */
  digestDay?: number;
  /** Raw check-history retention; present on the single-workspace endpoint. */
  retention?: {
    days: number;
    editable: boolean;
    hint?: string | null;
  };
}

/**
 * One entry of `GET /v1/workspaces` — the API nests the workspace under
 * `workspace` and keeps the caller's role beside it.
 */
export interface WorkspaceMembership {
  workspace: Workspace;
  role: string;
}

/**
 * Flattens `GET /v1/workspaces` into the flat `Workspace` shape the UI uses
 * (`{ ...workspace, role }`). Tolerates the nested membership shape, an
 * already-flat list, and garbage, so a contract change can never crash a
 * client render (cmdk calls `.trim()` on item keywords).
 */
export function normalizeWorkspaces(raw: unknown): Workspace[] {
  if (!Array.isArray(raw)) return [];
  const out: Workspace[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const nested = record.workspace;
    if (nested && typeof nested === "object") {
      const workspace = nested as Workspace;
      if (typeof workspace.id !== "string" || typeof workspace.name !== "string") continue;
      const role = typeof record.role === "string" ? record.role : workspace.role;
      out.push({ ...workspace, role: typeof role === "string" ? role : "viewer" });
    } else if (typeof record.id === "string" && typeof record.name === "string") {
      out.push(record as unknown as Workspace);
    }
  }
  return out;
}
