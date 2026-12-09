/**
 * Optional hook that lets a deployment decide whether a workspace may change
 * its own check-history retention.
 *
 * The public repository has no implementation: when the hook is absent every
 * workspace can edit retention. A deployment that manages retention centrally
 * installs an implementation that returns `editable: false` plus a short
 * explanation for the UI.
 */
export interface RetentionPolicy {
  get(workspaceId: string): Promise<{ editable: boolean; hint?: string | null }>;
}
