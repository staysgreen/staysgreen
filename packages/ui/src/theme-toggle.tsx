"use client";

import { useCallback, useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { cn } from "./lib/utils";
import {
  applyTheme,
  isTheme,
  THEME_EVENT,
  THEME_STORAGE_KEY,
  type Theme,
} from "./theme";

const OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/**
 * Reads the persisted theme ("theme" in localStorage) and exposes a `select`
 * that applies + persists a value. Changes are broadcast through a window
 * event so the header and mobile drawer controls stay in sync.
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (isTheme(stored)) setTheme(stored);

    const onChange = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (isTheme(next)) setTheme(next);
    };
    window.addEventListener(THEME_EVENT, onChange);
    return () => window.removeEventListener(THEME_EVENT, onChange);
  }, []);

  const select = useCallback((t: Theme) => {
    setTheme(t);
    localStorage.setItem(THEME_STORAGE_KEY, t);
    applyTheme(t);
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: t }));
  }, []);

  return { theme, select };
}

/** Light / dark / system switcher, persisted to localStorage ("theme"). */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, select } = useTheme();

  const ActiveIcon =
    theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Theme"
        title="Theme"
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
      >
        <ActiveIcon className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-32">
        {OPTIONS.map(({ value, label, icon: Icon }) => (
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
