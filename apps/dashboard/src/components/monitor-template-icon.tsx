import {
  Activity,
  Globe,
  HeartPulse,
  Network,
  Server,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import type { MonitorTemplateIcon as TemplateIconName } from "@/lib/monitor-templates";

const ICONS: Record<TemplateIconName, LucideIcon> = {
  globe: Globe,
  activity: Activity,
  server: Server,
  "shield-check": ShieldCheck,
  network: Network,
  heartbeat: HeartPulse,
};

/** Renders the lucide icon for a monitor template icon key. */
export function MonitorTemplateIcon({
  icon,
  className,
}: {
  icon: TemplateIconName;
  className?: string;
}) {
  const Icon = ICONS[icon];
  return <Icon className={className} aria-hidden="true" />;
}
