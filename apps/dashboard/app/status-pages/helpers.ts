/**
 * Pure helpers for the status page designer (unit-tested; no React):
 * per-monitor override editing/validation and the mirrored group-status
 * aggregation shown in the live preview.
 */

export const MAX_DISPLAY_NAME = 100;
export const MAX_DESCRIPTION = 500;

export interface MonitorOverrideDraft {
  displayName: string;
  description: string;
}

export type ValidationErrors = Partial<Record<keyof MonitorOverrideDraft, string>>;

/** Empty draft for a monitor without overrides yet. */
export function emptyOverrideDraft(): MonitorOverrideDraft {
  return { displayName: "", description: "" };
}

/** Convert the stored override shape (nullable) into editable draft strings. */
export function toOverrideDraft(
  override: { displayName?: string | null; description?: string | null } | null | undefined,
): MonitorOverrideDraft {
  return {
    displayName: override?.displayName ?? "",
    description: override?.description ?? "",
  };
}

/** Trim drafts and convert blanks to null for the API payload. */
export function normalizeOverrideDraft(draft: MonitorOverrideDraft): {
  displayName: string | null;
  description: string | null;
} {
  const displayName = draft.displayName.trim();
  const description = draft.description.trim();
  return {
    displayName: displayName ? displayName : null,
    description: description ? description : null,
  };
}

/** True when either override field has non-whitespace content. */
export function hasOverride(draft: MonitorOverrideDraft | undefined): boolean {
  return Boolean(draft && (draft.displayName.trim() || draft.description.trim()));
}

/** Local validation matching the API limits; empty object means valid. */
export function validateOverrideDraft(draft: MonitorOverrideDraft): ValidationErrors {
  const errors: ValidationErrors = {};
  if (draft.displayName.trim().length > MAX_DISPLAY_NAME) {
    errors.displayName = `Display name must be ${MAX_DISPLAY_NAME} characters or fewer.`;
  }
  if (draft.description.trim().length > MAX_DESCRIPTION) {
    errors.description = `Description must be ${MAX_DESCRIPTION} characters or fewer.`;
  }
  return errors;
}

/** Preview/public label: override when set, else the original monitor name. */
export function effectiveName(originalName: string, draft?: MonitorOverrideDraft | null): string {
  const override = draft?.displayName.trim();
  return override ? override : originalName;
}

export type GroupStatus =
  | "operational"
  | "degraded"
  | "partial_outage"
  | "major_outage"
  | "maintenance";

export const GROUP_STATUS_LABELS: Record<GroupStatus, string> = {
  operational: "operational",
  degraded: "degraded",
  partial_outage: "partial outage",
  major_outage: "major outage",
  maintenance: "maintenance",
};

type MemberState = "up" | "down" | "degraded" | "maintenance";

function memberState(member: { status: string; isInMaintenance?: boolean }): MemberState {
  if (member.isInMaintenance || member.status === "maintenance") return "maintenance";
  if (member.status === "up") return "up";
  if (member.status === "down") return "down";
  return "degraded";
}

/** Mirrors apps/statuspage/app/groups.ts deriveGroupStatus. */
export function deriveGroupStatus(
  members: Array<{ status: string; isInMaintenance?: boolean }>,
): GroupStatus {
  if (members.length === 0) return "operational";
  const states = members.map(memberState);
  const downCount = states.filter((s) => s === "down").length;
  if (downCount > 0) return downCount === states.length ? "major_outage" : "partial_outage";
  if (states.some((s) => s === "degraded")) return "degraded";
  if (states.some((s) => s === "maintenance")) return "maintenance";
  return "operational";
}

export function groupStatusLabel(status: GroupStatus): string {
  return GROUP_STATUS_LABELS[status];
}

export function groupStatusClass(status: GroupStatus): string {
  switch (status) {
    case "major_outage":
      return "sp-down";
    case "partial_outage":
      return "sp-partial";
    case "degraded":
      return "sp-degraded";
    case "maintenance":
      return "sp-maintenance";
    default:
      return "sp-ok";
  }
}
