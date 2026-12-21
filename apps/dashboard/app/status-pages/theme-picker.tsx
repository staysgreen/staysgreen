"use client";

import { Check } from "lucide-react";
import {
  STATUS_PAGE_THEMES,
  StatusPageTheme,
  createThemeThumbnailProps,
  type StatusPageThemeId,
} from "@staysgreen/status-page-themes";
import { cn } from "@staysgreen/ui";

/**
 * Visual theme picker: each option renders a miniature live StatusPageTheme
 * (same components/styles as the real preview) in the current preview mode.
 */
export function ThemePicker({
  value,
  previewMode,
  onChange,
  disabled = false,
}: {
  value: StatusPageThemeId;
  previewMode: "light" | "dark";
  onChange: (theme: StatusPageThemeId) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2" role="group" aria-label="Status page theme">
      {STATUS_PAGE_THEMES.map((theme) => {
        const selected = value === theme.id;
        const thumbnail = createThemeThumbnailProps({ theme: theme.id, mode: previewMode });
        return (
          <button
            key={theme.id}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange(theme.id)}
            className={cn(
              "flex w-full items-stretch gap-3 rounded-lg border p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60",
              selected
                ? "border-foreground/40 bg-muted/60"
                : "border-border hover:border-foreground/25 hover:bg-muted/30",
            )}
          >
            <span
              className="spt-thumb relative block h-[76px] w-[104px] shrink-0 overflow-hidden rounded-md border border-border bg-white"
              aria-hidden="true"
            >
              <span
                className="pointer-events-none block origin-top-left"
                style={{ width: 520, transform: "scale(0.2)" }}
                inert
              >
                <StatusPageTheme
                  {...thumbnail}
                  showSubscribe={false}
                  showFooter={false}
                />
              </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col py-0.5">
              <span className="flex items-center gap-1.5">
                <span className="text-[13px] font-medium leading-none">{theme.name}</span>
                <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                  {theme.tagline}
                </span>
                {selected ? (
                  <Check className="ml-auto size-3.5 shrink-0 text-foreground" aria-hidden="true" />
                ) : null}
              </span>
              <span className="mt-1.5 block text-[11.5px] leading-snug text-muted-foreground">
                {theme.description}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
