import { cache } from "react";
import { apiFetch } from "@/lib/api";
import { getWorkspaceId } from "@/lib/session";
import { normalizeWorkspaces, type Workspace } from "@/lib/workspaces";

export interface ActiveWorkspace {
  workspace: Workspace | null;
  workspaces: Workspace[];
}

/**
 * Resolves the workspace the UI should act on: the `mos_workspace` cookie when
 * it still points at one of the caller's workspaces, otherwise the first one
 * (mirroring the API's fallback). Cached per request so the layout and page in
 * the same render never fetch the list twice.
 */
export const getActiveWorkspace = cache(async (): Promise<ActiveWorkspace> => {
  const [selected, res] = await Promise.all([
    getWorkspaceId(),
    apiFetch("/v1/workspaces"),
  ]);
  const workspaces = res.ok ? normalizeWorkspaces(await res.json()) : [];
  const selectedWorkspace = selected
    ? workspaces.find((w) => w.id === selected)
    : undefined;
  const workspace = selectedWorkspace ?? workspaces[0] ?? null;
  return { workspace, workspaces };
});
