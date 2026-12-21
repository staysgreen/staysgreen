/**
 * First-run onboarding checklist: pure data + progress helpers shared by the
 * dashboard server page and the client checklist component.
 *
 * Nothing is persisted server-side: completion is derived from live workspace
 * rows returned by `GET /v1/onboarding`. Only the "dismissed" flag lives in a
 * browser cookie, scoped per workspace so switching workspaces shows that
 * workspace's own checklist state.
 */

export type OnboardingStepId = "monitor" | "channel" | "status-page" | "invite";

export type OnboardingStepIcon = "activity" | "bell" | "panel" | "users";

export interface OnboardingCounts {
  monitors: number;
  channels: number;
  statusPages: number;
  members: number;
  pendingInvites: number;
}

/** Response shape of `GET /v1/onboarding` (see apps/api/src/app.ts). */
export interface OnboardingSnapshot {
  workspaceId: string;
  canWrite: boolean;
  canManage: boolean;
  counts: OnboardingCounts;
}

export interface OnboardingStepDefinition {
  id: OnboardingStepId;
  title: string;
  description: string;
  actionLabel: string;
  href: string;
  icon: OnboardingStepIcon;
}

export interface OnboardingStep extends OnboardingStepDefinition {
  complete: boolean;
}

export interface OnboardingProgress {
  steps: OnboardingStep[];
  completedCount: number;
  totalCount: number;
  /** 0–100, rounded to the nearest percent (0 when there are no steps). */
  percent: number;
  allComplete: boolean;
  /** First incomplete step in display order, if any. */
  nextStep: OnboardingStep | null;
}

const MONITOR_STEP: OnboardingStepDefinition = {
  id: "monitor",
  title: "Create your first monitor",
  description:
    "Watch a website, API, TCP port, DNS record or SSL certificate — or start from a template.",
  actionLabel: "Create monitor",
  href: "/monitors/new?template=website",
  icon: "activity",
};

const CHANNEL_STEP: OnboardingStepDefinition = {
  id: "channel",
  title: "Connect a notification channel",
  description:
    "Send alerts to Slack, e-mail, Discord, Telegram or a webhook when something goes down.",
  actionLabel: "Add channel",
  href: "/settings/channels?new=1",
  icon: "bell",
};

const STATUS_PAGE_STEP: OnboardingStepDefinition = {
  id: "status-page",
  title: "Publish a status page",
  description:
    "Share live uptime and incident history on a public page, optionally on your own domain.",
  actionLabel: "Create status page",
  href: "/status-pages/new",
  icon: "panel",
};

const INVITE_STEP: OnboardingStepDefinition = {
  id: "invite",
  title: "Invite a teammate",
  description:
    "Bring in an admin, member or read-only viewer so incidents reach the whole team.",
  actionLabel: "Invite teammate",
  href: "/settings/members?invite=1#invite",
  icon: "users",
};

/**
 * Steps available to the caller, in recommended order. Viewers get no steps
 * (read-only users cannot complete any of them); the invite step is only
 * available to owner/admin roles that can manage members.
 */
export function deriveOnboardingSteps(snapshot: OnboardingSnapshot): OnboardingStep[] {
  if (!snapshot.canWrite) return [];
  const { counts } = snapshot;
  const steps: OnboardingStep[] = [
    { ...MONITOR_STEP, complete: counts.monitors > 0 },
    { ...CHANNEL_STEP, complete: counts.channels > 0 },
    { ...STATUS_PAGE_STEP, complete: counts.statusPages > 0 },
  ];
  if (snapshot.canManage) {
    steps.push({
      ...INVITE_STEP,
      complete: counts.members > 1 || counts.pendingInvites > 0,
    });
  }
  return steps;
}

export function getOnboardingProgress(steps: OnboardingStep[]): OnboardingProgress {
  const totalCount = steps.length;
  const completedCount = steps.filter((step) => step.complete).length;
  const nextStep = steps.find((step) => !step.complete) ?? null;
  return {
    steps,
    completedCount,
    totalCount,
    percent: totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100),
    allComplete: totalCount > 0 && completedCount === totalCount,
    nextStep,
  };
}

/** Show only while there is something left to do and the user has not dismissed it. */
export function shouldShowOnboarding(steps: OnboardingStep[], dismissed: boolean): boolean {
  return !dismissed && steps.length > 0 && steps.some((step) => !step.complete);
}

// ---- dismissal persistence (cookie, one list of workspace ids) ----

export const ONBOARDING_DISMISSED_COOKIE = "mos_onboarding_dismissed";

/** Keep the cookie bounded even if a user switches across many workspaces. */
const MAX_DISMISSED_WORKSPACES = 20;

/** Parse the cookie into a deduplicated list of workspace ids (encoded or raw). */
export function parseDismissedWorkspaces(value: string | null | undefined): string[] {
  if (!value) return [];
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // malformed percent-encoding: fall back to the raw value
    decoded = value;
  }
  return [
    ...new Set(
      decoded
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
}

/** Serialize workspace ids for the cookie value (URL-encoded, bounded). */
export function serializeDismissedWorkspaces(ids: string[]): string {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))].slice(
    -MAX_DISMISSED_WORKSPACES,
  );
  return encodeURIComponent(unique.join(","));
}

export function isWorkspaceDismissed(
  cookieValue: string | null | undefined,
  workspaceId: string,
): boolean {
  return parseDismissedWorkspaces(cookieValue).includes(workspaceId);
}

export function addDismissedWorkspace(
  cookieValue: string | null | undefined,
  workspaceId: string,
): string {
  const ids = parseDismissedWorkspaces(cookieValue);
  if (!ids.includes(workspaceId)) ids.push(workspaceId);
  return serializeDismissedWorkspaces(ids);
}

/** Read one value from a `document.cookie` string (browser-side dismissal). */
export function readCookieValue(cookieHeader: string, name: string): string | undefined {
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return undefined;
}
