import { describe, expect, it } from "vitest";
import {
  ONBOARDING_DISMISSED_COOKIE,
  addDismissedWorkspace,
  deriveOnboardingSteps,
  getOnboardingProgress,
  isWorkspaceDismissed,
  parseDismissedWorkspaces,
  readCookieValue,
  serializeDismissedWorkspaces,
  shouldShowOnboarding,
  type OnboardingSnapshot,
} from "./onboarding";

const WS_ID = "66666666-6666-6666-6666-666666666666";

function snapshot(overrides: Partial<OnboardingSnapshot> = {}): OnboardingSnapshot {
  const { counts, ...rest } = overrides;
  return {
    workspaceId: WS_ID,
    canWrite: true,
    canManage: true,
    ...rest,
    counts: {
      monitors: 0,
      channels: 0,
      statusPages: 0,
      members: 1,
      pendingInvites: 0,
      ...(counts ?? {}),
    },
  };
}

describe("deriveOnboardingSteps", () => {
  it("returns all four incomplete steps for a fresh owner workspace", () => {
    const steps = deriveOnboardingSteps(snapshot());
    expect(steps.map((s) => s.id)).toEqual(["monitor", "channel", "status-page", "invite"]);
    expect(steps.every((s) => !s.complete)).toBe(true);
    for (const step of steps) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.description.length).toBeGreaterThan(0);
      expect(step.actionLabel.length).toBeGreaterThan(0);
      expect(step.href.startsWith("/")).toBe(true);
    }
  });

  it("derives completion from workspace counts", () => {
    const steps = deriveOnboardingSteps(
      snapshot({
        counts: { monitors: 2, channels: 1, statusPages: 1, members: 1, pendingInvites: 0 },
      }),
    );
    const byId = Object.fromEntries(steps.map((s) => [s.id, s.complete]));
    expect(byId).toEqual({
      monitor: true,
      channel: true,
      "status-page": true,
      invite: false,
    });
  });

  it("marks the invite step complete when a pending invite exists", () => {
    const steps = deriveOnboardingSteps(
      snapshot({ counts: { monitors: 1, channels: 0, statusPages: 0, members: 1, pendingInvites: 1 } }),
    );
    expect(steps.find((s) => s.id === "invite")?.complete).toBe(true);
  });

  it("marks the invite step complete when another member has joined", () => {
    const steps = deriveOnboardingSteps(
      snapshot({ counts: { monitors: 1, channels: 0, statusPages: 0, members: 2, pendingInvites: 0 } }),
    );
    expect(steps.find((s) => s.id === "invite")?.complete).toBe(true);
  });

  it("omits the invite step for members who cannot manage the workspace", () => {
    const steps = deriveOnboardingSteps(snapshot({ canManage: false }));
    expect(steps.map((s) => s.id)).toEqual(["monitor", "channel", "status-page"]);
  });

  it("returns no steps for viewers (read-only)", () => {
    const steps = deriveOnboardingSteps(snapshot({ canWrite: false, canManage: false }));
    expect(steps).toEqual([]);
    expect(shouldShowOnboarding(steps, false)).toBe(false);
  });
});

describe("getOnboardingProgress", () => {
  it("computes counts, percent and the first incomplete step", () => {
    const steps = deriveOnboardingSteps(
      snapshot({ counts: { monitors: 1, channels: 1, statusPages: 0, members: 1, pendingInvites: 0 } }),
    );
    const progress = getOnboardingProgress(steps);
    expect(progress.completedCount).toBe(2);
    expect(progress.totalCount).toBe(4);
    expect(progress.percent).toBe(50);
    expect(progress.allComplete).toBe(false);
    expect(progress.nextStep?.id).toBe("status-page");
  });

  it("is 100% complete when every step is done", () => {
    const steps = deriveOnboardingSteps(
      snapshot({ counts: { monitors: 1, channels: 1, statusPages: 1, members: 2, pendingInvites: 0 } }),
    );
    const progress = getOnboardingProgress(steps);
    expect(progress.completedCount).toBe(4);
    expect(progress.percent).toBe(100);
    expect(progress.allComplete).toBe(true);
    expect(progress.nextStep).toBeNull();
  });

  it("handles an empty step list", () => {
    expect(getOnboardingProgress([])).toEqual({
      steps: [],
      completedCount: 0,
      totalCount: 0,
      percent: 0,
      allComplete: false,
      nextStep: null,
    });
  });
});

describe("shouldShowOnboarding", () => {
  it("shows when incomplete and not dismissed", () => {
    expect(shouldShowOnboarding(deriveOnboardingSteps(snapshot()), false)).toBe(true);
  });

  it("hides when dismissed even if incomplete", () => {
    expect(shouldShowOnboarding(deriveOnboardingSteps(snapshot()), true)).toBe(false);
  });

  it("hides once every step is complete", () => {
    const steps = deriveOnboardingSteps(
      snapshot({ counts: { monitors: 1, channels: 1, statusPages: 1, members: 1, pendingInvites: 1 } }),
    );
    expect(shouldShowOnboarding(steps, false)).toBe(false);
  });
});

describe("dismissal cookie helpers", () => {
  it("parses plain and percent-encoded values and dedupes", () => {
    expect(parseDismissedWorkspaces(null)).toEqual([]);
    expect(parseDismissedWorkspaces("")).toEqual([]);
    expect(parseDismissedWorkspaces("a,b")).toEqual(["a", "b"]);
    expect(parseDismissedWorkspaces("a%2Cb%2Ca")).toEqual(["a", "b"]);
    expect(parseDismissedWorkspaces("a, b ,, a")).toEqual(["a", "b"]);
    expect(parseDismissedWorkspaces("%E0%A4%A")).toEqual(["%E0%A4%A"]);
  });

  it("serializes to an encoded comma-separated list", () => {
    expect(serializeDismissedWorkspaces(["a", "b"])).toBe("a%2Cb");
    expect(serializeDismissedWorkspaces(["a", "a", "b"])).toBe("a%2Cb");
    expect(parseDismissedWorkspaces(serializeDismissedWorkspaces(["x", "y"]))).toEqual(["x", "y"]);
  });

  it("adds a workspace id without duplicates", () => {
    const cookie = addDismissedWorkspace(null, WS_ID);
    expect(cookie).toBe(encodeURIComponent(WS_ID));
    expect(isWorkspaceDismissed(cookie, WS_ID)).toBe(true);
    expect(isWorkspaceDismissed(cookie, "other-workspace")).toBe(false);
    expect(addDismissedWorkspace(cookie, WS_ID)).toBe(cookie);
  });

  it("keeps the list bounded for cookie size", () => {
    const ids = Array.from({ length: 25 }, (_, i) => `ws-${i}`);
    const parsed = parseDismissedWorkspaces(serializeDismissedWorkspaces(ids));
    expect(parsed).toHaveLength(20);
    expect(parsed[0]).toBe("ws-5");
    expect(parsed[19]).toBe("ws-24");
  });

  it("exposes the cookie name used by the server and client", () => {
    expect(ONBOARDING_DISMISSED_COOKIE).toBe("mos_onboarding_dismissed");
  });

  it("reads a named cookie value from document.cookie", () => {
    const header = "theme=dark; mos_onboarding_dismissed=ws-1%2Cws-2; other=x=y";
    expect(readCookieValue(header, "mos_onboarding_dismissed")).toBe("ws-1%2Cws-2");
    expect(readCookieValue(header, "theme")).toBe("dark");
    expect(readCookieValue(header, "other")).toBe("x=y");
    expect(readCookieValue(header, "missing")).toBeUndefined();
    expect(readCookieValue("", "mos_onboarding_dismissed")).toBeUndefined();
  });
});
