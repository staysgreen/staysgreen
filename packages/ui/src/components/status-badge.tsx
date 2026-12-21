import { cn } from "../lib/utils";

export type MonitorStatus = "up" | "degraded" | "down" | "paused" | "pending" | "maintenance";

const STATUS: Record<
  MonitorStatus,
  { label: string; dot: string; text: string; ring: string }
> = {
  up: {
    label: "up",
    dot: "bg-up",
    text: "text-up-text",
    ring: "border-up/20 bg-up/10",
  },
  degraded: {
    label: "degraded",
    dot: "bg-degraded",
    text: "text-degraded-text",
    ring: "border-degraded/25 bg-degraded/10",
  },
  down: {
    label: "down",
    dot: "bg-down",
    text: "text-down-text",
    ring: "border-down/20 bg-down/10",
  },
  paused: {
    label: "paused",
    dot: "bg-paused",
    text: "text-muted-foreground",
    ring: "border-border bg-muted",
  },
  pending: {
    label: "pending",
    dot: "bg-pending",
    text: "text-pending-text",
    ring: "border-pending/20 bg-pending/10",
  },
  maintenance: {
    label: "maintenance",
    dot: "bg-maintenance",
    text: "text-maintenance-text",
    ring: "border-maintenance/20 bg-maintenance/10",
  },
};

/** Geist status: a small dot + neutral label in a hairline pill. Color = meaning only. */
export function StatusBadge({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  const s = STATUS[(status as MonitorStatus) in STATUS ? (status as MonitorStatus) : "pending"];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
        s.ring,
        s.text,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", s.dot)}
      />
      {s.label}
    </span>
  );
}
