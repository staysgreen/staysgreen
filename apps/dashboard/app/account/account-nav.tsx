"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { KeyRound, MonitorSmartphone, ShieldCheck, UserRound } from "lucide-react";
import { cn } from "@staysgreen/ui";

const ITEMS = [
  { href: "/account", label: "Profile", icon: UserRound, exact: true },
  { href: "/account/password", label: "Password", icon: KeyRound },
  { href: "/account/security", label: "Security", icon: ShieldCheck },
  { href: "/account/sessions", label: "Sessions", icon: MonitorSmartphone },
];

/** Sidebar navigation for account-level settings (user, not workspace). */
export function AccountNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Account settings"
      data-testid="account-nav"
      className="flex w-full min-w-0 max-w-full gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0"
    >
      {ITEMS.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname?.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-md px-2 py-2 text-[12.5px] transition-colors md:w-full md:gap-2 md:px-3 md:text-[13px]",
              active
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <Icon className="size-3.5 md:size-4" aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
