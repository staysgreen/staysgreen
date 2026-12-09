/**
 * Optional hook that lets the application decide whether a workspace may
 * change its own check-history retention.
 *
 * When the hook is absent, every workspace can edit retention. An
 * implementation that manages retention centrally can return
 * `editable: false` plus a short explanation for the UI.
 */
export interface RetentionPolicy {
  get(workspaceId: string): Promise<{ editable: boolean; hint?: string | null }>;
}
