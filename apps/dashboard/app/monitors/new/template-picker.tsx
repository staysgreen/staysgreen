"use client";

import { Check } from "lucide-react";
import { cn } from "@staysgreen/ui";
import {
  MONITOR_TEMPLATES,
  getMonitorTemplate,
  type MonitorTemplateId,
} from "@/lib/monitor-templates";
import { MonitorTemplateIcon } from "@/components/monitor-template-icon";

export interface TemplatePickerProps {
  selectedId: MonitorTemplateId | null;
  onSelect: (id: MonitorTemplateId | null) => void;
}

/**
 * Template/preset picker shown at the top of the new-monitor form. Selection is
 * local state and clearly indicated (aria-pressed, ring, check, summary panel);
 * picking a template only prefills fields — everything below stays editable.
 */
export function TemplatePicker({ selectedId, onSelect }: TemplatePickerProps) {
  const selected = getMonitorTemplate(selectedId);

  return (
    <section className="mb-5 border-b border-border pb-5" aria-labelledby="template-picker-heading">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="template-picker-heading" className="text-[13px] font-medium">
            Start from a template
          </h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Pick a preset to prefill the form. Every field stays editable.
          </p>
        </div>
        {selected ? (
          <button
            type="button"
            onClick={() => onSelect(null)}
            data-testid="template-clear"
            className="shrink-0 rounded-sm text-[12px] text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            Use blank form
          </button>
        ) : null}
      </div>

      <div
        role="group"
        aria-label="Monitor templates"
        className="mt-3 grid grid-cols-2 gap-2"
      >
        {MONITOR_TEMPLATES.map((template) => {
          const active = template.id === selectedId;
          return (
            <button
              key={template.id}
              type="button"
              aria-pressed={active}
              data-testid={`template-${template.id}`}
              onClick={() => onSelect(template.id)}
              className={cn(
                "group flex h-full w-full items-start gap-2 rounded-lg border px-2 py-2.5 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:gap-2.5 sm:px-2.5",
                active
                  ? "border-primary bg-muted/60 ring-1 ring-primary"
                  : "border-border bg-card hover:border-input hover:bg-muted/40",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors sm:size-7",
                  active
                    ? "border-transparent bg-primary text-primary-foreground"
                    : "border-border bg-muted text-muted-foreground group-hover:text-foreground",
                )}
              >
                <MonitorTemplateIcon icon={template.icon} className="size-3 sm:size-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-1">
                  <span className="text-[12px] font-medium leading-tight sm:text-[12.5px]">
                    {template.name}
                  </span>
                  {active ? (
                    <Check className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  ) : null}
                </span>
                <span className="mt-0.5 hidden text-[11.5px] leading-snug text-muted-foreground sm:block">
                  {template.tagline}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {selected ? (
        <div
          className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5"
          data-testid="template-summary"
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] font-medium">
              Selected template: <span className="text-foreground">{selected.name}</span>
            </p>
            <button
              type="button"
              onClick={() => onSelect(selected.id)}
              data-testid="template-reset"
              className="rounded-sm text-[11.5px] text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              Reset to template
            </button>
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">{selected.description}</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11.5px] text-muted-foreground">
            {selected.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-2 text-[11.5px] text-muted-foreground">
          No template selected — fill in the form manually, or pick a preset above.
        </p>
      )}
    </section>
  );
}
