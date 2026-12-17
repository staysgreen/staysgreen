import { cn } from "../lib/utils";

/** 11px uppercase micro-label caption (Geist stat/stat-group labels). */
export function MicroLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn("micro-label", className)}>{children}</span>;
}

/** Mono value block: micro-label above a tabular mono numeral. */
export function Stat({
  label,
  value,
  className,
}: {
  label: string;
  value: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <MicroLabel>{label}</MicroLabel>
      <span className="font-mono text-[19px] font-medium leading-none tracking-tight">
        {value}
      </span>
    </div>
  );
}
