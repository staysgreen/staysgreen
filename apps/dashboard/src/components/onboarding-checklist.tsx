"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Activity,
  ArrowRight,
  BellRing,
  Check,
  PanelTop,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Badge, MicroLabel, buttonVariants, cn } from "@staysgreen/ui";
import { toast } from "sonner";
import {
  ONBOARDING_DISMISSED_COOKIE,
  addDismissedWorkspace,
  readCookieValue,
  type OnboardingProgress,
  type OnboardingStepIcon,
} from "@/lib/onboarding";

const STEP_ICONS: Record<OnboardingStepIcon, LucideIcon> = {
  activity: Activity,
  bell: BellRing,
  panel: PanelTop,
  users: Users,
};

const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 3600;

/**
 * First-run setup checklist for the dashboard. Progress is passed in (derived
 * server-side from live workspace counts); dismissing stores the workspace id
 * in a browser cookie so this workspace is not nagged again on this browser.
 */
export function OnboardingChecklist({
  progress,
  workspaceId,
}: {
  progress: OnboardingProgress;
  workspaceId: string;
}) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  const { steps, completedCount, totalCount, percent, nextStep } = progress;

  function dismiss() {
    const existing = readCookieValue(document.cookie, ONBOARDING_DISMISSED_COOKIE);
    const value = addDismissedWorkspace(existing, workspaceId);
    document.cookie = `${ONBOARDING_DISMISSED_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
    setDismissed(true);
    toast("Setup checklist hidden.");
  }

  return (
    <section
      aria-labelledby="onboarding-title"
      data-testid="onboarding-checklist"
      className="mb-6 rounded-xl bg-card text-card-foreground ring-1 ring-foreground/10"
    >
      <div className="px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <MicroLabel className="block">Getting started</MicroLabel>
            <h2
              id="onboarding-title"
              className="mt-1 text-[15px] font-semibold tracking-tight sm:text-base"
            >
              Finish setting up your workspace
            </h2>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {completedCount} of {totalCount} steps complete
              {nextStep ? ` · Next: ${nextStep.title}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss setup checklist"
            data-testid="onboarding-dismiss"
            className="-mr-1.5 shrink-0 rounded-md px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            Skip
          </button>
        </div>

        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${completedCount} of ${totalCount} steps complete`}
          className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      <ol className="mt-4 grid gap-2 px-4 pb-4 sm:grid-cols-2 sm:px-5 sm:pb-5">
        {steps.map((step) => {
          const StepIcon = STEP_ICONS[step.icon];
          const isNext = nextStep?.id === step.id;
          return (
            <li
              key={step.id}
              data-testid={`onboarding-step-${step.id}`}
              data-complete={step.complete ? "true" : "false"}
              className={cn(
                "flex min-w-0 flex-col rounded-lg border px-3 py-3 transition-colors",
                step.complete
                  ? "border-border bg-muted/30"
                  : isNext
                    ? "border-foreground/20 bg-card shadow-xs"
                    : "border-border bg-card",
              )}
            >
              <div className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border",
                    step.complete
                      ? "border-transparent bg-up/15 text-up-text"
                      : "border-border bg-muted text-muted-foreground",
                  )}
                >
                  {step.complete ? (
                    <Check className="size-3.5" />
                  ) : (
                    <StepIcon className="size-3" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3
                      className={cn(
                        "text-[13px] font-medium leading-snug",
                        step.complete && "text-muted-foreground",
                      )}
                    >
                      {step.title}
                    </h3>
                    {isNext ? (
                      <Badge
                        variant="secondary"
                        className="h-4 px-1.5 text-[10px] tracking-wide uppercase"
                      >
                        Next
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    {step.description}
                  </p>
                </div>
              </div>

              <div className="mt-2.5 pl-[34px]">
                {step.complete ? (
                  <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-up-text">
                    <Check className="size-3" aria-hidden="true" />
                    Completed
                  </span>
                ) : (
                  <Link
                    href={step.href}
                    data-testid={`onboarding-action-${step.id}`}
                    className={cn(
                      buttonVariants({ variant: isNext ? "default" : "outline", size: "sm" }),
                      "group",
                    )}
                  >
                    {step.actionLabel}
                    <ArrowRight
                      className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
