"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Building2, Check, ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@staysgreen/ui";
import type { Workspace } from "@/lib/workspaces";

type SetBusy = (id: string | null) => void;

/**
 * Switches the active workspace cookie, then keeps the user in place where it
 * still makes sense. Detail pages belong to the previous workspace, so they
 * fall back to their list view; everything else is simply re-rendered.
 */
async function switchWorkspace(
  id: string,
  activeId: string | null | undefined,
  pathname: string,
  router: ReturnType<typeof useRouter>,
  setBusy: SetBusy,
): Promise<void> {
  if (id === activeId) return;

  setBusy(id);
  let ok = false;
  try {
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: id }),
    });
    ok = res.ok;
  } catch {
    ok = false;
  } finally {
    setBusy(null);
  }

  if (!ok) {
    toast.error("Could not switch workspace. Please try again.");
    return;
  }

  toast.success("Workspace switched.");

  if (/^\/workspaces\/[^/]+/.test(pathname)) {
    router.push("/workspaces");
  } else if (
    /^\/monitors\/[^/]+/.test(pathname) &&
    pathname !== "/monitors/new"
  ) {
    router.push("/");
  } else if (
    /^\/status-pages\/[^/]+/.test(pathname) &&
    pathname !== "/status-pages/new"
  ) {
    router.push("/status-pages");
  } else {
    router.refresh();
  }
}

/**
 * Top-bar workspace pill that opens a dropdown. Selecting another workspace
 * rewrites the `mos_workspace` cookie and re-renders the current page, so the
 * switch happens without leaving the tab.
 */
export function WorkspaceSwitcher({
  workspaces,
  activeId,
}: {
  workspaces: Workspace[];
  activeId?: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [busyId, setBusyId] = useState<string | null>(null);

  const active =
    workspaces.find((workspace) => workspace.id === activeId) ?? workspaces[0];

  if (workspaces.length === 0 || !active) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="active-workspace"
          aria-label={`Current workspace: ${active.name}`}
          title={`Current workspace: ${active.name}`}
          className="hidden items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1 md:inline-flex"
        >
          <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="max-w-[180px] truncate">{active.name}</span>
          <ChevronsUpDown className="size-3 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        {workspaces.map((workspace) => {
          const isActive = workspace.id === active.id;
          return (
            <DropdownMenuItem
              key={workspace.id}
              disabled={busyId === workspace.id || isActive}
              onSelect={() =>
                void switchWorkspace(
                  workspace.id,
                  active.id,
                  pathname,
                  router,
                  setBusyId,
                )
              }
              className="items-center gap-2"
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                {isActive ? (
                  <Check className="size-3.5" aria-hidden="true" />
                ) : null}
              </span>
              <span className="min-w-0 truncate">{workspace.name}</span>
              <span className="ml-auto text-[11px] text-muted-foreground">
                {workspace.role}
              </span>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => router.push("/workspaces")}
          className="items-center gap-2"
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center">
            <Building2 className="size-3.5" aria-hidden="true" />
          </span>
          Manage workspaces
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Inline workspace list for the mobile drawer. `onSelect` lets the drawer close
 * before the switch navigates or refreshes.
 */
export function WorkspaceSwitcherList({
  workspaces,
  activeId,
  onSelect,
}: {
  workspaces: Workspace[];
  activeId?: string | null;
  onSelect?: (id: string) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [busyId, setBusyId] = useState<string | null>(null);

  const active =
    workspaces.find((workspace) => workspace.id === activeId) ?? workspaces[0];

  if (!active) return null;

  return (
    <div
      data-testid="workspace-switcher-mobile"
      className="flex flex-col gap-0.5"
    >
      <p className="px-2.5 pb-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Workspace
      </p>
      {workspaces.map((workspace) => {
        const isActive = workspace.id === active.id;
        return (
          <button
            key={workspace.id}
            type="button"
            disabled={busyId === workspace.id}
            aria-current={isActive ? "true" : undefined}
            onClick={() => {
              onSelect?.(workspace.id);
              void switchWorkspace(
                workspace.id,
                active.id,
                pathname,
                router,
                setBusyId,
              );
            }}
            className={cn(
              "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] transition-colors",
              isActive
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <Building2 className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{workspace.name}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                {workspace.role}
              </span>
              {isActive ? (
                <Check className="size-3.5" aria-hidden="true" />
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
