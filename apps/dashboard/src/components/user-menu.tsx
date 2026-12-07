"use client";

import Link from "next/link";
import { LogOut, Monitor, Moon, Sun, UserRound } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "./theme-toggle";
import { cn } from "@/lib/utils";

const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

/** First two alphanumerics of the e-mail local part, uppercased ("U" fallback). */
function initials(email?: string | null): string {
  const local = email?.split("@")[0] ?? "";
  const letters = local.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
  return letters || "U";
}

/**
 * Account menu in the top bar: signed-in e-mail, theme submenu and log out.
 * Replaces the separate theme toggle + log-out button.
 */
export function UserMenu({ email }: { email?: string | null }) {
  const { theme, select } = useTheme();
  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="user-menu"
          aria-label="Account menu"
          title={email ?? "Account menu"}
          className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-muted text-[11px] font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1"
        >
          {initials(email)}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56">
        <div className="px-1.5 py-1">
          <p className="text-[11px] text-muted-foreground">Signed in as</p>
          <p
            className="truncate text-[12.5px] font-medium"
            title={email ?? undefined}
          >
            {email ?? "Unknown account"}
          </p>
        </div>
        <DropdownMenuSeparator />

        <DropdownMenuItem asChild>
          <Link href="/account">
            <UserRound className="size-4" />
            Account settings
          </Link>
        </DropdownMenuItem>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ThemeIcon className="size-4" />
            Theme
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-40">
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <DropdownMenuItem
                key={value}
                onClick={() => select(value)}
                className={cn(theme === value && "font-medium")}
              >
                <Icon className="size-3.5" />
                {label}
                {theme === value ? (
                  <span
                    aria-hidden="true"
                    className="ml-auto size-1.5 rounded-full bg-foreground"
                  />
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSeparator />

        <form action="/api/auth/logout" method="post">
          <DropdownMenuItem asChild>
            <button type="submit" className="w-full">
              <LogOut className="size-3.5" />
              Log out
            </button>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
