"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  LogOut,
  Menu,
  PanelTop,
  Search,
  Settings,
  Wrench,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { ThemeToggle, buttonVariants, cn } from "@staysgreen/ui";
import { BrandLockup } from "./brand";
import { openCommandPalette } from "./command-palette";
import { WorkspaceSwitcherList } from "./workspace-switcher";
import type { Workspace } from "@/lib/workspaces";

const LINKS = [
  {
    href: "/",
    label: "Monitors",
    icon: Activity,
    match: (p: string) => p === "/" || p.startsWith("/monitors"),
  },
  {
    href: "/status-pages",
    label: "Status pages",
    icon: PanelTop,
    match: (p: string) => p.startsWith("/status-pages"),
  },
  {
    href: "/maintenance",
    label: "Maintenance",
    icon: Wrench,
    match: (p: string) => p.startsWith("/maintenance"),
  },
  {
    href: "/settings",
    label: "Settings",
    icon: Settings,
    match: (p: string) => p.startsWith("/settings"),
  },
];

/**
 * Hamburger navigation for small screens: a side drawer with the top tabs,
 * search, theme and logout. Radix Dialog supplies the focus trap, scroll lock,
 * Escape handling and focus restore; the panel slides in from the left.
 */
export function MobileNav({
  workspaces,
  activeId,
}: {
  workspaces?: Workspace[];
  activeId?: string | null;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Close whenever the route changes.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <div className="md:hidden">
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger asChild>
          <button
            type="button"
            aria-label="Open menu"
            data-testid="mobile-nav-trigger"
            className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1"
          >
            <Menu className="size-4.5" />
          </button>
        </DialogPrimitive.Trigger>

        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30 duration-150 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
          <DialogPrimitive.Content
            id="mobile-nav-panel"
            data-testid="mobile-nav-panel"
            className="fixed inset-y-0 left-0 z-50 flex w-[300px] max-w-[85vw] flex-col border-r border-border bg-background shadow-xl outline-none duration-200 data-open:animate-in data-open:slide-in-from-left data-closed:animate-out data-closed:slide-out-to-left"
          >
            <DialogPrimitive.Title className="sr-only">
              Navigation
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Main navigation, search, theme and log out.
            </DialogPrimitive.Description>

            <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border px-4">
              <BrandLockup />
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  aria-label="Close menu"
                  className="ml-auto inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1"
                >
                  <X className="size-4.5" />
                </button>
              </DialogPrimitive.Close>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openCommandPalette();
                }}
                className="flex h-11 w-full items-center gap-2.5 rounded-lg border border-border bg-card px-3 text-[13px] text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1"
              >
                <Search className="size-4 shrink-0" aria-hidden="true" />
                Search monitors, pages…
              </button>

              <WorkspaceSwitcherList
                workspaces={workspaces ?? []}
                activeId={activeId}
                onSelect={() => setOpen(false)}
              />

              <nav aria-label="Primary" className="flex flex-col">
                {LINKS.map((link) => {
                  const active = link.match(pathname);
                  const Icon = link.icon;
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center gap-3 rounded-lg px-2.5 py-2.5 text-[14px] transition-colors",
                        active
                          ? "bg-muted font-medium text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      {link.label}
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <ThemeToggle className="size-10" />
              <form action="/api/auth/logout" method="post" className="ml-auto">
                <button
                  type="submit"
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "h-10",
                  )}
                >
                  <LogOut className="size-3.5" />
                  Log out
                </button>
              </form>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}
