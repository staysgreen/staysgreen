"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  Activity,
  ArrowDownUp,
  BellRing,
  Bot,
  FileText,
  History,
  KeyRound,
  Mail,
  Send,
  Settings2,
  Users,
} from "lucide-react";
import { cn } from "@staysgreen/ui";

const NAV_ITEMS = [
  { href: "/settings/general", label: "General", icon: Settings2 },
  { href: "/settings/health", label: "System health", icon: Activity },
  { href: "/settings/members", label: "Members & access", icon: Users },
  { href: "/settings/channels", label: "Notification channels", icon: BellRing },
  { href: "/settings/templates", label: "Incident templates", icon: FileText },
  { href: "/settings/email", label: "E-mail", icon: Mail },
  { href: "/settings/api-tokens", label: "API tokens", icon: KeyRound },
  { href: "/settings/deliveries", label: "Deliveries", icon: Send },
  { href: "/settings/data", label: "Import & export", icon: ArrowDownUp },
  { href: "/settings/activity", label: "Activity", icon: History },
  { href: "/settings/mcp", label: "MCP & AI access", icon: Bot },
] as const;

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Workspace settings navigation: sidebar on md+, scrollable pills on mobile. */
export function SettingsNav({
  canManage,
  mcpEnabled = false,
}: {
  canManage: boolean;
  mcpEnabled?: boolean;
}) {
  const pathname = usePathname();
  const activeMobileRef = useRef<HTMLAnchorElement | null>(null);

  // Keep the active pill visible in the horizontally scrollable mobile nav.
  useEffect(() => {
    activeMobileRef.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [pathname]);

  const items = NAV_ITEMS.filter(
    (item) =>
      (item.href !== "/settings/activity" || canManage) &&
      (item.href !== "/settings/data" || canManage) &&
      (item.href !== "/settings/health" || canManage) &&
      (item.href !== "/settings/mcp" || mcpEnabled),
  );

  return (
    <div data-testid="settings-nav" className="min-w-0 max-w-full">
      <nav aria-label="Settings" className="hidden md:block">
        <ul className="space-y-1">
          {items.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2.5 py-2 text-[13px] transition-colors",
                    active
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <nav
        aria-label="Settings"
        className="-mx-4 flex w-[calc(100%+2rem)] max-w-[calc(100vw-2rem)] gap-1.5 overflow-x-auto px-4 pb-1 md:hidden"
      >
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              ref={active ? activeMobileRef : undefined}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12.5px] transition-colors",
                active
                  ? "border-border bg-muted font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden="true" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
