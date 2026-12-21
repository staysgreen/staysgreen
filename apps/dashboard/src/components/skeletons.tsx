import { Skeleton, cn } from "@staysgreen/ui";

/**
 * Suspense fallbacks matching the real page layouts (Geist design system:
 * muted blocks with a shimmer sweep, see .skeleton in
 * packages/ui/src/globals.css). Sized to
 * the actual content so swapping in the data causes no layout shift.
 */

/** Page head: tight title + summary line, actions right. */
export function PageHeaderSkeleton({
  actions = true,
  className,
}: {
  actions?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mb-6 flex flex-wrap items-start justify-between gap-4",
        className,
      )}
    >
      <div className="min-w-0">
        <Skeleton className="h-[22px] w-40 rounded-md" />
        <Skeleton className="mt-3 h-3 w-24" />
      </div>
      {actions && (
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24 rounded-md" />
          <Skeleton className="h-8 w-32 rounded-md" />
        </div>
      )}
    </div>
  );
}

/** Hairline card shell used by every list page. */
export function CardSkeleton({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-card text-card-foreground shadow-sm",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Table skeleton: header row + n data rows with shimmer text blocks. */
export function TableSkeleton({
  rows = 6,
  columns = 5,
  className,
}: {
  rows?: number;
  columns?: number;
  className?: string;
}) {
  return (
    <CardSkeleton className={cn("py-0", className)}>
      {/* column header */}
      <div className="flex h-10 items-center gap-4 border-b border-border px-4">
        {Array.from({ length: columns - 1 }, (_, i) => (
          <Skeleton
            key={i}
            className="h-3 w-16"
            style={{ opacity: 1 - (i % 3) * 0.08 }}
          />
        ))}
        <Skeleton className="ml-auto h-3 w-16" />
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div
          key={row}
          className="flex items-center gap-4 border-b border-border px-4 py-3 last:border-0"
        >
          <Skeleton className="size-[22px] rounded-full" />
          {Array.from({ length: columns - 2 }, (__, col) => (
            <Skeleton
              key={col}
              className="h-3.5 flex-1"
              style={{ maxWidth: `${20 + ((row * 13) % 12)}%` }}
            />
          ))}
          <Skeleton className="ml-auto size-6 rounded-md" />
        </div>
      ))}
    </CardSkeleton>
  );
}

/** First-run onboarding checklist card (dashboard root). */
export function OnboardingChecklistSkeleton() {
  return (
    <div className="mb-6 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-5">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="mt-2 h-5 w-64 max-w-full" />
      <Skeleton className="mt-2 h-3 w-48 max-w-full" />
      <Skeleton className="mt-3 h-7 w-full rounded-full" />
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-lg border border-border px-3 py-3">
            <div className="flex items-start gap-2.5">
              <Skeleton className="size-6 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1">
                <Skeleton className="h-3.5 w-32 max-w-full" />
                <Skeleton className="mt-2 h-3 w-full" />
                <Skeleton className="mt-1.5 h-3 w-4/5" />
              </div>
            </div>
            <Skeleton className="mt-3 ml-[34px] h-7 w-28 rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Monitors list page (table card). */
export function MonitorsPageSkeleton() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <PageHeaderSkeleton />
      <OnboardingChecklistSkeleton />
      <TableSkeleton rows={6} columns={5} />
    </div>
  );
}

/** Status pages list page (same shape as monitors). */
export function StatusPagesPageSkeleton() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <PageHeaderSkeleton />
      <TableSkeleton rows={4} columns={5} />
    </div>
  );
}

/** 4-stat summary row on the monitor detail page. */
function StatRowSkeleton() {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-10 gap-y-4 rounded-lg border border-border bg-card px-4 py-3.5">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Skeleton className="h-[11px] w-16" />
          <Skeleton className="h-[19px] w-12 rounded-md" />
        </div>
      ))}
    </div>
  );
}

/** Uptime card with the bar strip. */
function BarStripSkeleton({ cells = 24 }: { cells?: number }) {
  return (
    <CardSkeleton className="mb-4">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <Skeleton className="h-3.5 w-14" />
        <div className="flex gap-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-7 w-14 rounded-md" />
          ))}
        </div>
      </div>
      <div className="py-4">
        <div className="flex gap-[2px]">
          {Array.from({ length: cells }, (_, i) => (
            <div
              key={i}
              className="skeleton min-w-0 flex-1"
              style={{ height: 28 }}
            />
          ))}
        </div>
      </div>
    </CardSkeleton>
  );
}

/** Analytics cards: response trend, 90-day heatmap and incident summary. */
export function MonitorAnalyticsSkeleton() {
  return (
    <>
      <CardSkeleton className="mb-4">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <Skeleton className="h-3.5 w-28" />
          <div className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-7 w-14 rounded-md" />
            ))}
          </div>
        </div>
        <div className="px-4 py-4">
          <div className="mb-5 flex flex-wrap gap-x-9 gap-y-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Skeleton className="h-[11px] w-16" />
                <Skeleton className="h-[19px] w-14 rounded-md" />
              </div>
            ))}
          </div>
          <Skeleton className="h-[236px] w-full rounded-md" />
        </div>
      </CardSkeleton>
      <CardSkeleton className="mb-4">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-3 w-14" />
        </div>
        <div className="px-4 py-4">
          <div className="mb-4 flex flex-wrap gap-x-9 gap-y-4">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Skeleton className="h-[11px] w-20" />
                <Skeleton className="h-[19px] w-16 rounded-md" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1 sm:grid-cols-[repeat(30,minmax(0,1fr))] sm:gap-1.5">
            {Array.from({ length: 90 }, (_, i) => (
              <div
                key={i}
                className="skeleton aspect-square w-full rounded-[2px]"
              />
            ))}
          </div>
        </div>
      </CardSkeleton>
      <CardSkeleton className="mb-4">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-16" />
        </div>
        <div className="flex flex-wrap gap-x-9 gap-y-4 px-4 py-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Skeleton className="h-[11px] w-20" />
              <Skeleton className="h-[19px] w-16 rounded-md" />
            </div>
          ))}
        </div>
      </CardSkeleton>
    </>
  );
}

/** Monitor detail page: breadcrumb, title, stats, uptime, checks, incidents. */
export function MonitorDetailSkeleton() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <Skeleton className="mb-4 h-3.5 w-40" />
      <div className="mb-1 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Skeleton className="h-[22px] w-44 rounded-md" />
          <Skeleton className="h-[22px] w-16 rounded-full" />
        </div>
        <Skeleton className="h-8 w-28 rounded-md" />
      </div>
      <Skeleton className="mb-8 h-3.5 w-72 max-w-full" />
      <StatRowSkeleton />
      <BarStripSkeleton />
      <MonitorAnalyticsSkeleton />
      <div className="mb-4">
        <TableSkeleton rows={5} columns={3} />
      </div>
      <TableSkeleton rows={2} columns={3} />
    </div>
  );
}

/** Workspaces list: stacked cards + create form card. */
export function WorkspacesPageSkeleton() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <div className="mb-6">
        <Skeleton className="h-[22px] w-36 rounded-md" />
        <Skeleton className="mt-3 h-3 w-72 max-w-full" />
      </div>
      <div className="mb-6 flex flex-col gap-3">
        {[0, 1].map((i) => (
          <CardSkeleton key={i} className="py-0">
            <div className="flex items-center justify-between gap-4 px-4 py-4">
              <div className="min-w-0 flex-1">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="mt-1.5 h-3 w-24" />
              </div>
              <Skeleton className="h-8 w-24 rounded-md" />
            </div>
          </CardSkeleton>
        ))}
      </div>
      <CardSkeleton>
        <div className="px-4 py-5">
          <Skeleton className="mb-3 h-4 w-28" />
          <div className="flex flex-col gap-2 sm:flex-row">
            <Skeleton className="h-9 flex-1 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-md" />
          </div>
        </div>
      </CardSkeleton>
    </div>
  );
}

/** Full-screen status page designer: controls left, preview right. */
export function DesignerSkeleton() {
  return (
    <div className="flex min-h-[calc(100vh-56px)] flex-col lg:flex-row">
      {/* controls */}
      <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-6 lg:max-w-sm lg:border-r lg:border-border">
        <Skeleton className="h-3.5 w-32" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[11px] w-16" />
          <Skeleton className="h-9 rounded-md" />
          <Skeleton className="h-[11px] w-10" />
          <Skeleton className="h-9 rounded-md" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[11px] w-24" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 rounded-md" />
          ))}
        </div>
      </div>
      {/* preview */}
      <div className="flex min-w-0 flex-1 flex-col items-center bg-muted/40 px-4 py-6">
        <Skeleton className="mb-6 h-8 w-40 rounded-md" />
        <CardSkeleton className="w-full max-w-xl">
          <div className="p-6">
            <Skeleton className="mb-4 h-7 w-52" />
            <Skeleton className="mb-6 h-10 w-full rounded-md" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="mb-3">
                <Skeleton className="mb-2 h-4 w-36" />
                <div className="flex gap-[2px]">
                  {Array.from({ length: 20 }, (_, j) => (
                    <div
                      key={j}
                      className="skeleton min-w-0 flex-1"
                      style={{ height: 26 }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </CardSkeleton>
      </div>
    </div>
  );
}

/** Centered single card (login / invite). */
export function CenteredCardSkeleton() {
  return (
    <div className="flex min-h-[calc(100vh-56px)] flex-col items-center justify-center px-4 py-16">
      <div className="mb-6 flex flex-col items-center gap-2.5">
        <Skeleton className="size-7 rounded-md" />
        <Skeleton className="h-3.5 w-20" />
      </div>
      <CardSkeleton className="w-full max-w-sm">
        <div className="px-4 py-6">
          <Skeleton className="mb-4 h-4 w-40" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="mb-2.5 h-9 rounded-md" />
          ))}
        </div>
      </CardSkeleton>
    </div>
  );
}
