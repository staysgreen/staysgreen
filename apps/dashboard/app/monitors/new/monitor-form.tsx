"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { toast } from "sonner";
import {
  CRON_SYNTAX_HELP,
  nextRunSummary,
  validateCronExpression,
  validateTimeZone,
} from "@staysgreen/schedule";
import type { Monitor, MonitorType, NotificationChannel } from "@/lib/api";
import { NO_ESCALATION_CHANNEL, parseReminderPolicy } from "@/lib/alert-policy";
import {
  MONITOR_TYPE_OPTIONS,
  buildMonitorPayload,
  type HeaderRow,
  type MonitorFormState,
} from "@/lib/monitor-form";
import HttpAssertionsEditor from "@/components/http-assertions-editor";
import {
  assertionsFromMonitor,
  assertionsSerializedSizeError,
  assertionsToPayload,
  hasAssertionErrors,
  validateAssertionRows,
  type AssertionRow,
} from "@/lib/assertions";
import {
  MONITOR_INTERVAL_OPTIONS,
  MONITOR_TIMEOUT_OPTIONS,
  needsAdvancedHttp,
  parseTemplateId,
  resolveMonitorFormValues,
  type MonitorFormValues,
  type MonitorTemplateId,
} from "@/lib/monitor-templates";
import { TemplatePicker } from "./template-picker";

function HeadersEditor({
  rows,
  onChange,
}: {
  rows: HeaderRow[];
  onChange: (rows: HeaderRow[]) => void;
}) {
  return (
    <div className="space-y-1.5">
      {rows.map((row, idx) => (
        <div key={idx} className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
          <Input
            value={row.name}
            placeholder="Header-Name"
            aria-label={`Header name ${idx + 1}`}
            maxLength={64}
            className="w-full font-mono text-[13px] sm:w-44"
            onChange={(e) =>
              onChange(
                rows.map((r, i) =>
                  i === idx ? { ...r, name: e.target.value } : r,
                ),
              )
            }
          />
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Input
              value={row.value}
              placeholder="value"
              aria-label={`Header value ${idx + 1}`}
              maxLength={512}
              className="min-w-0 flex-1 font-mono text-[13px]"
              onChange={(e) =>
                onChange(
                  rows.map((r, i) =>
                    i === idx ? { ...r, value: e.target.value } : r,
                  ),
                )
              }
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Remove header ${idx + 1}`}
              onClick={() => onChange(rows.filter((_, i) => i !== idx))}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={rows.length >= 15}
        onClick={() => onChange([...rows, { name: "", value: "" }])}
      >
        + Add header
      </Button>
    </div>
  );
}

export default function MonitorForm({
  monitor,
  initialTemplateId,
}: {
  monitor?: Monitor;
  /** Optional `?template=` query value used to prefill a new monitor. */
  initialTemplateId?: string | null;
}) {
  const editing = Boolean(monitor);
  const router = useRouter();
  const initialTemplate = editing ? null : parseTemplateId(initialTemplateId);
  const [selectedTemplateId, setSelectedTemplateId] = useState<MonitorTemplateId | null>(
    initialTemplate,
  );
  const [initialValues] = useState<MonitorFormValues | null>(() =>
    editing ? null : resolveMonitorFormValues(initialTemplate),
  );
  const [name, setName] = useState(monitor?.name ?? initialValues?.name ?? "");
  const [type, setType] = useState<MonitorType>(
    monitor?.type ?? initialValues?.type ?? "http",
  );
  const [target, setTarget] = useState(
    monitor?.target ?? initialValues?.target ?? "",
  );
  const [port, setPort] = useState(
    monitor?.port?.toString() ?? initialValues?.port ?? "",
  );
  const [expiryReminderDays, setExpiryReminderDays] = useState(
    monitor?.expiryReminderDays?.toString() ??
      initialValues?.expiryReminderDays ??
      "30",
  );
  const [ignoreTlsErrors, setIgnoreTlsErrors] = useState(
    monitor?.ignoreTlsErrors ?? initialValues?.ignoreTlsErrors ?? false,
  );
  const [interval, setIntervalSec] = useState(
    monitor?.intervalSeconds?.toString() ??
      initialValues?.intervalSeconds ??
      "60",
  );
  const [timeout_, setTimeoutSec] = useState(
    monitor?.timeoutSeconds?.toString() ??
      initialValues?.timeoutSeconds ??
      "30",
  );
  const [failureThreshold, setFailureThreshold] = useState(
    monitor?.failureThreshold?.toString() ??
      initialValues?.failureThreshold ??
      "1",
  );
  const [minFailedRegions, setMinFailedRegions] = useState(
    monitor?.minFailedRegions?.toString() ??
      initialValues?.minFailedRegions ??
      "1",
  );
  const [responseTimeThresholdMs, setResponseTimeThresholdMs] = useState(
    monitor?.responseTimeThresholdMs?.toString() ??
      initialValues?.responseTimeThresholdMs ??
      "",
  );
  const [responseTimeThresholdConsecutive, setResponseTimeThresholdConsecutive] = useState(
    monitor?.responseTimeThresholdConsecutive?.toString() ??
      initialValues?.responseTimeThresholdConsecutive ??
      "3",
  );
  const [notifyEmail, setNotifyEmail] = useState(monitor?.notifyEmail ?? "");
  const [keyword, setKeyword] = useState(
    monitor?.keyword ?? initialValues?.keyword ?? "",
  );
  const [invertKeyword, setInvertKeyword] = useState(
    monitor?.invertKeyword ?? initialValues?.invertKeyword ?? false,
  );
  const [dnsRecordType, setDnsRecordType] = useState(
    monitor?.dnsRecordType ?? initialValues?.dnsRecordType ?? "A",
  );
  const [dnsExpectedValue, setDnsExpectedValue] = useState(
    monitor?.dnsExpectedValue ?? initialValues?.dnsExpectedValue ?? "",
  );
  // http-only advanced request options (collapsible section below); httpHeaders
  // is shared with websocket upgrade-request headers
  const [httpMethod, setHttpMethod] = useState(
    monitor?.httpMethod ?? initialValues?.httpMethod ?? "GET",
  );
  const [httpHeaders, setHttpHeaders] = useState<HeaderRow[]>(
    monitor
      ? Object.entries(monitor.httpHeaders ?? {}).map(([name, value]) => ({
          name,
          value,
        }))
      : (initialValues?.httpHeaders ?? []).map((row) => ({ ...row })),
  );
  const [httpBody, setHttpBody] = useState(
    monitor?.httpBody ?? initialValues?.httpBody ?? "",
  );
  const [httpExpectedStatus, setHttpExpectedStatus] = useState(
    monitor?.httpExpectedStatus ?? initialValues?.httpExpectedStatus ?? "",
  );
  const [assertions, setAssertions] = useState<AssertionRow[]>(() =>
    assertionsFromMonitor(monitor?.httpAssertions),
  );
  const [showAssertionErrors, setShowAssertionErrors] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(
    monitor
      ? Boolean(
          monitor.httpMethod ||
            (monitor.httpHeaders && Object.keys(monitor.httpHeaders).length > 0) ||
            monitor.httpBody ||
            monitor.httpExpectedStatus,
        )
      : initialValues
        ? needsAdvancedHttp(initialValues)
        : false,
  );
  // grpc / whois / smtp type-specific fields
  const [grpcService, setGrpcService] = useState(
    monitor?.grpcService ?? initialValues?.grpcService ?? "",
  );
  const [grpcTls, setGrpcTls] = useState(
    monitor?.grpcTls ?? initialValues?.grpcTls ?? false,
  );
  const [whoisServer, setWhoisServer] = useState(
    monitor?.whoisServer ?? initialValues?.whoisServer ?? "",
  );
  const [smtpStartTls, setSmtpStartTls] = useState(
    monitor?.smtpStartTls ?? initialValues?.smtpStartTls ?? false,
  );
  const [slackWebhookUrl, setSlackWebhookUrl] = useState(
    monitor?.slackWebhookUrl ?? "",
  );
  const [telegramChatId, setTelegramChatId] = useState(
    monitor?.telegramChatId ?? "",
  );
  const [graceSeconds, setGraceSeconds] = useState(
    monitor?.graceSeconds?.toString() ?? initialValues?.graceSeconds ?? "",
  );
  const [cronExpression, setCronExpression] = useState(
    monitor?.cronExpression ?? initialValues?.cronExpression ?? "",
  );
  const [cronTimezone, setCronTimezone] = useState(
    monitor?.cronTimezone ?? initialValues?.cronTimezone ?? "UTC",
  );
  const [maxRunSeconds, setMaxRunSeconds] = useState(
    monitor?.maxRunSeconds?.toString() ?? initialValues?.maxRunSeconds ?? "",
  );
  const [now, setNow] = useState<Date | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [telegramEnabled, setTelegramEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Relational notification channels (multi-select dropdown)
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [channelIds, setChannelIds] = useState<string[]>(
    monitor?.notificationChannelIds ?? [],
  );
  // Alert reminder + escalation policy
  const [alertReminderMinutes, setAlertReminderMinutes] = useState(
    monitor?.alertReminderMinutes != null
      ? String(monitor.alertReminderMinutes)
      : (initialValues?.alertReminderMinutes ?? ""),
  );
  const [maxReminders, setMaxReminders] = useState(
    monitor ? String(monitor.maxReminders ?? 3) : (initialValues?.maxReminders ?? "3"),
  );
  const [escalationChannelId, setEscalationChannelId] = useState(
    monitor?.escalationChannelId ??
      initialValues?.escalationChannelId ??
      NO_ESCALATION_CHANNEL,
  );

  // Client-side next-run preview (mounted-time clock avoids SSR hydration drift).
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    fetch("/api/notification-channels")
      .then((res) => (res.ok ? res.json() : []))
      .then((data: NotificationChannel[]) => {
        const list = Array.isArray(data) ? data : [];
        list.sort((a, b) => a.name.localeCompare(b.name));
        setChannels(list);
      })
      .catch(() => setChannels([]));
    fetch("/api/features")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { telegram?: boolean } | null) =>
        setTelegramEnabled(Boolean(data?.telegram)),
      )
      .catch(() => setTelegramEnabled(null));
  }, []);

  function toggleChannel(id: string, checked: boolean) {
    setChannelIds((prev) =>
      checked ? [...prev, id] : prev.filter((x) => x !== id),
    );
  }

  /**
   * Apply a template preset (or null for the blank form) to every controlled
   * field. Runs only in create mode; all fields remain editable afterwards.
   */
  function applyTemplate(templateId: MonitorTemplateId | null) {
    const values = resolveMonitorFormValues(templateId);
    setSelectedTemplateId(templateId);
    setName(values.name);
    setType(values.type);
    setTarget(values.target);
    setPort(values.port);
    setExpiryReminderDays(values.expiryReminderDays);
    setIgnoreTlsErrors(values.ignoreTlsErrors);
    setIntervalSec(values.intervalSeconds);
    setTimeoutSec(values.timeoutSeconds);
    setFailureThreshold(values.failureThreshold);
    setMinFailedRegions(values.minFailedRegions);
    setResponseTimeThresholdMs(values.responseTimeThresholdMs);
    setResponseTimeThresholdConsecutive(values.responseTimeThresholdConsecutive);
    setKeyword(values.keyword);
    setInvertKeyword(values.invertKeyword);
    setDnsRecordType(values.dnsRecordType);
    setDnsExpectedValue(values.dnsExpectedValue);
    setHttpMethod(values.httpMethod);
    setHttpHeaders(values.httpHeaders.map((row) => ({ ...row })));
    setHttpBody(values.httpBody);
    setHttpExpectedStatus(values.httpExpectedStatus);
    setGraceSeconds(values.graceSeconds);
    setCronExpression(values.cronExpression);
    setCronTimezone(values.cronTimezone);
    setMaxRunSeconds(values.maxRunSeconds);
    setGrpcService(values.grpcService);
    setGrpcTls(values.grpcTls);
    setWhoisServer(values.whoisServer);
    setSmtpStartTls(values.smtpStartTls);
    setAlertReminderMinutes(values.alertReminderMinutes);
    setMaxReminders(values.maxReminders);
    setEscalationChannelId(values.escalationChannelId);
    setAssertions([]);
    setShowAssertionErrors(false);
    setFieldErrors({});
    setAdvancedOpen(needsAdvancedHttp(values));
  }

  function channelTriggerLabel(): string {
    if (channelIds.length === 0) return "Select channels";
    const names = channelIds
      .map((id) => channels.find((ch) => ch.id === id)?.name)
      .filter(Boolean) as string[];
    const first = names[0] ?? `${channelIds.length} selected`;
    return names.length > 1 ? `${first} +${names.length - 1}` : first;
  }

  // Legacy per-monitor fields are only rendered (and only sent) for old
  // monitors that already carry a value — new monitors use channels only.
  const legacyEmail = editing && Boolean(monitor?.notifyEmail);
  const legacySlack = editing && Boolean(monitor?.slackWebhookUrl);
  const legacyTelegram = editing && Boolean(monitor?.telegramChatId);

  const cronTrim = cronExpression.trim();
  const tzTrim = cronTimezone.trim() || "UTC";
  const cronValidation = cronTrim ? validateCronExpression(cronTrim) : null;
  const tzValidation = cronTrim ? validateTimeZone(tzTrim) : null;
  const cronError =
    (type === "push" && cronValidation && !cronValidation.ok
      ? cronValidation.error
      : undefined) ?? fieldErrors.cronExpression?.[0];
  const tzError =
    (type === "push" && tzValidation && !tzValidation.ok
      ? tzValidation.error
      : undefined) ?? fieldErrors.cronTimezone?.[0];
  const nextRun =
    type === "push" && cronTrim && cronValidation?.ok && tzValidation?.ok && now
      ? nextRunSummary(cronTrim, tzTrim, now)
      : null;

  const assertionErrors = showAssertionErrors ? validateAssertionRows(assertions) : {};
  const assertionSizeError =
    type === "http" ? assertionsSerializedSizeError(assertions) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const reminder = parseReminderPolicy({
      alertReminderMinutes,
      maxReminders,
      escalationChannelId,
    });
    if (!reminder.ok) {
      setFormError(reminder.error);
      toast.error(reminder.error);
      return;
    }
    if (type === "http") {
      const errors = validateAssertionRows(assertions);
      if (hasAssertionErrors(errors) || assertionSizeError) {
        setShowAssertionErrors(true);
        const message =
          assertionSizeError ??
          "Fix the highlighted response assertion fields and try again.";
        setFormError(message);
        toast.error(message);
        return;
      }
    }
    if (type === "push") {
      if (cronValidation && !cronValidation.ok) {
        setFieldErrors((prev) => ({
          ...prev,
          cronExpression: [cronValidation.error ?? "Invalid cron expression."],
        }));
        const message = cronValidation.error ?? "Invalid cron expression.";
        setFormError(message);
        toast.error(message);
        return;
      }
      if (cronTrim && tzValidation && !tzValidation.ok) {
        setFieldErrors((prev) => ({
          ...prev,
          cronTimezone: [tzValidation.error ?? "Invalid timezone."],
        }));
        const message = tzValidation.error ?? "Invalid timezone.";
        setFormError(message);
        toast.error(message);
        return;
      }
      if (fieldErrors.cronExpression?.length || fieldErrors.cronTimezone?.length) {
        const message =
          fieldErrors.cronExpression?.[0] ??
          fieldErrors.cronTimezone?.[0] ??
          "Check the schedule fields.";
        setFormError(message);
        toast.error(message);
        return;
      }
    }
    setBusy(true);

    const parsedThresholdMs = Number(responseTimeThresholdMs);
    const responseTimeThresholdMsValue =
      responseTimeThresholdMs.trim() !== "" && Number.isFinite(parsedThresholdMs)
        ? Math.min(60_000, Math.max(50, Math.round(parsedThresholdMs)))
        : null;
    const responseTimeThresholdConsecutiveValue = Math.min(
      10,
      Math.max(1, Math.round(Number(responseTimeThresholdConsecutive) || 3)),
    );

    const state: MonitorFormState = {
      type,
      name,
      target,
      port,
      intervalSeconds: interval,
      timeoutSeconds: timeout_,
      failureThreshold,
      minFailedRegions,
      expiryReminderDays,
      ignoreTlsErrors,
      keyword,
      invertKeyword,
      dnsRecordType,
      dnsExpectedValue,
      httpMethod,
      httpHeaders,
      httpBody,
      httpExpectedStatus,
      graceSeconds,
      cronExpression,
      cronTimezone,
      maxRunSeconds,
      grpcService,
      grpcTls,
      whoisServer,
      smtpStartTls,
      channelIds,
      legacyEmail,
      legacySlack,
      legacyTelegram,
      notifyEmail,
      slackWebhookUrl,
      telegramChatId,
    };
    const payload: Record<string, unknown> = {
      ...buildMonitorPayload(state, { editing }),
      responseTimeThresholdMs: responseTimeThresholdMsValue,
      responseTimeThresholdConsecutive: responseTimeThresholdConsecutiveValue,
      ...reminder.payload,
      ...(type === "http" ? { httpAssertions: assertionsToPayload(assertions) } : {}),
    };

    const res = await fetch(
      editing ? `/api/monitors/${monitor!.id}` : "/api/monitors",
      {
        method: editing ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
    );

    if (!res.ok) {
      const errorBody = (await res.json().catch(() => null)) as
        | {
            error?: string;
            details?: { fieldErrors?: Record<string, string[]>; formErrors?: string[] };
          }
        | null;
      const nextFieldErrors = errorBody?.details?.fieldErrors ?? {};
      setFieldErrors(nextFieldErrors);
      const fieldErrors = Object.values(nextFieldErrors).flat();
      const firstError = fieldErrors[0] ?? errorBody?.details?.formErrors?.[0];
      const message =
        firstError ??
        (editing
          ? "Monitor could not be saved. Check the fields and try again."
          : "Could not create the monitor. Check the fields and try again.");
      setFormError(message);
      toast.error(message);
      setBusy(false);
      return;
    }
    toast.success(editing ? "Monitor saved." : "Monitor created.");
    const saved = (await res.json()) as { id: string };
    router.push(`/monitors/${saved.id}`);
    router.refresh();
  }

  const isPortType = type === "tcp" || type === "grpc" || type === "smtp";
  const tlsToggleDisabled =
    (type === "grpc" && !grpcTls) || (type === "smtp" && !smtpStartTls);

  const targetLabel =
    type === "http"
      ? "URL"
      : type === "websocket"
        ? "WebSocket URL"
        : type === "whois"
          ? "Domain"
          : type === "ssl" || type === "dns"
            ? "Hostname"
            : "Host";

  const targetPlaceholder =
    type === "http"
      ? "https://example.com"
      : type === "websocket"
        ? "wss://example.com/socket"
        : type === "grpc"
          ? "grpc.example.com"
          : type === "smtp"
            ? "smtp.example.com"
            : type === "whois"
              ? "example.com"
              : "example.com";

  return (
    <form onSubmit={submit} aria-busy={busy || undefined}>
      {!editing && (
        <TemplatePicker selectedId={selectedTemplateId} onSelect={applyTemplate} />
      )}
      <div className="mb-4">
        <Label htmlFor="m-name" className="text-[13px]">
          Name
        </Label>
        <Input
          id="m-name"
          data-testid="monitor-name-input"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="My website"
          className="mt-1.5"
        />
      </div>

      <div className="mb-4">
        <Label htmlFor="m-type" className="text-[13px]">
          Type
        </Label>
        <Select
          value={type}
          onValueChange={(v) => setType(v as MonitorType)}
          disabled={editing}
        >
          <SelectTrigger id="m-type" className="mt-1.5 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MONITOR_TYPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {type === "push" && (
        <div className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2.5 text-[12.5px] text-muted-foreground">
          Dead-man&apos;s switch for cron jobs and internal services: your job
          pings the push URL we generate after saving, and we alert when the
          heartbeat stops. No URL or port needed — the monitored side reports in.
        </div>
      )}

      {type !== "push" && (
        <div className="mb-4">
          <Label htmlFor="m-target" className="text-[13px]">
            {targetLabel}
          </Label>
          <Input
            id="m-target"
            data-testid="monitor-target-input"
            required
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={targetPlaceholder}
            pattern={
              type === "websocket"
                ? "wss?://.+"
                : type === "whois"
                  ? ".+\\..+"
                  : undefined
            }
            title={
              type === "websocket"
                ? "Use a ws:// or wss:// URL"
                : type === "whois"
                  ? "Enter a domain name such as example.com"
                  : undefined
            }
            className="mt-1.5 font-mono text-[13px]"
          />
          {type === "ssl" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Connects on port 443 by default — certificate expiry is reported on
              each check.
            </p>
          )}
          {type === "websocket" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Performs a real WebSocket opening handshake (ws:// or wss://) and
              closes cleanly after a valid 101 upgrade.
            </p>
          )}
          {type === "grpc" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Calls <span className="font-mono">grpc.health.v1.Health/Check</span>{" "}
              and expects SERVING.
            </p>
          )}
          {type === "whois" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Queries WHOIS on port 43 and parses the registry expiry date.
              Expired domains are marked down.
            </p>
          )}
          {type === "smtp" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Connects, expects a 220 greeting and verifies EHLO. Optional
              STARTTLS upgrades and re-checks EHLO.
            </p>
          )}
        </div>
      )}

      {isPortType && (
        <div className="mb-4">
          <Label htmlFor="m-port" className="text-[13px]">
            {type === "smtp" ? (
              <>
                Port <span className="text-muted-foreground">(optional)</span>
              </>
            ) : (
              "Port"
            )}
          </Label>
          <Input
            id="m-port"
            data-testid="monitor-port-input"
            type="number"
            min={1}
            max={65535}
            required={type !== "smtp"}
            value={port}
            onChange={(e) => setPort(e.target.value)}
            placeholder={type === "grpc" ? "443" : type === "smtp" ? "25" : "5432"}
            className="mt-1.5 w-32 font-mono text-[13px]"
          />
          {type === "tcp" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Common ports: PostgreSQL 5432 · Redis 6379 · MySQL 3306 · SSH 22
            </p>
          )}
          {type === "smtp" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Leave empty to use port 25.
            </p>
          )}
          {type === "grpc" && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Use 443 with TLS, or the plaintext h2c port (often 50051).
            </p>
          )}
        </div>
      )}

      {type === "grpc" && (
        <>
          <div className="mb-4">
            <Label htmlFor="m-grpc-service" className="text-[13px]">
              Service name{" "}
              <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="m-grpc-service"
              data-testid="grpc-service-input"
              value={grpcService}
              onChange={(e) => setGrpcService(e.target.value)}
              placeholder="my.package.Service"
              maxLength={200}
              className="mt-1.5 font-mono text-[13px]"
            />
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Empty checks overall server health (the protocol&apos;s empty
              service name).
            </p>
          </div>
          <div className="mb-4 flex items-start gap-2">
            <Checkbox
              id="m-grpc-tls"
              className="mt-0.5"
              checked={grpcTls}
              onCheckedChange={(v) => setGrpcTls(v === true)}
            />
            <div>
              <Label
              htmlFor="m-grpc-tls"
              className="block text-[13px] font-normal"
            >
                Use TLS{" "}
                <span className="text-muted-foreground">
                  (disable for plaintext h2c services)
                </span>
              </Label>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Enable for TLS gRPC endpoints (usually port 443); leave off for
                internal plaintext services.
              </p>
            </div>
          </div>
        </>
      )}

      {type === "whois" && (
        <div className="mb-4">
          <Label htmlFor="m-whois-server" className="text-[13px]">
            WHOIS server{" "}
            <span className="text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id="m-whois-server"
            data-testid="whois-server-input"
            value={whoisServer}
            onChange={(e) => setWhoisServer(e.target.value)}
            placeholder="auto (IANA referral)"
            maxLength={253}
            className="mt-1.5 font-mono text-[13px]"
          />
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            Leave empty to resolve the registry server from IANA. Override for
            TLDs or internal WHOIS servers (queried on port 43).
          </p>
        </div>
      )}

      {type === "smtp" && (
        <div className="mb-4 flex items-start gap-2">
          <Checkbox
            id="m-smtp-starttls"
            className="mt-0.5"
            checked={smtpStartTls}
            onCheckedChange={(v) => setSmtpStartTls(v === true)}
          />
          <div>
            <Label
              htmlFor="m-smtp-starttls"
              className="block text-[13px] font-normal"
            >
              StartTLS{" "}
              <span className="text-muted-foreground">
                (upgrade when advertised)
              </span>
            </Label>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              Sends STARTTLS after EHLO, requires a successful TLS upgrade and
              verifies EHLO again. Leave off to check greeting + EHLO only.
            </p>
          </div>
        </div>
      )}

      {(type === "ssl" || type === "whois") && (
        <div className="mb-4">
          <Label htmlFor="m-reminder" className="text-[13px]">
            Reminder days{" "}
            <span className="text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id="m-reminder"
            type="number"
            min={1}
            max={365}
            value={expiryReminderDays}
            onChange={(e) => setExpiryReminderDays(e.target.value)}
            placeholder="30"
            className="mt-1.5 w-32 font-mono text-[13px]"
          />
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            {type === "ssl"
              ? "Warn when the certificate expires within this many days (still monitored as up)."
              : "Warn when the domain expires within this many days (still monitored as up). Expired domains are marked down."}
          </p>
        </div>
      )}

      {(type === "ssl" || type === "websocket" || type === "grpc" || type === "smtp") && (
        <div className="mb-4 flex items-start gap-2">
          <Checkbox
            id="m-ignore-tls"
            className="mt-0.5"
            checked={ignoreTlsErrors}
            disabled={tlsToggleDisabled}
            onCheckedChange={(v) => setIgnoreTlsErrors(v === true)}
          />
          <div>
            <Label
              htmlFor="m-ignore-tls"
              className={`block text-[13px] font-normal ${tlsToggleDisabled ? "text-muted-foreground" : ""}`}
            >
              Ignore TLS errors{" "}
              <span className="text-muted-foreground">
                (accept self-signed / invalid certificates)
              </span>
            </Label>
            {type === "grpc" && !grpcTls && (
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Enable Use TLS to configure certificate verification.
              </p>
            )}
            {type === "smtp" && !smtpStartTls && (
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Enable StartTLS to configure certificate verification.
              </p>
            )}
            {type === "websocket" && (
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Applies to wss:// connections.
              </p>
            )}
          </div>
        </div>
      )}

      {type === "dns" && (
        <>
          <div className="mb-4">
            <Label htmlFor="m-dns-record-type" className="text-[13px]">
              Record type
            </Label>
            <Select value={dnsRecordType} onValueChange={setDnsRecordType}>
              <SelectTrigger id="m-dns-record-type" className="mt-1.5 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="A">A</SelectItem>
                <SelectItem value="AAAA">AAAA</SelectItem>
                <SelectItem value="CNAME">CNAME</SelectItem>
                <SelectItem value="MX">MX</SelectItem>
                <SelectItem value="TXT">TXT</SelectItem>
                <SelectItem value="NS">NS</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="mb-4">
            <Label htmlFor="m-dns-expected" className="text-[13px]">
              Expected value{" "}
              <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="m-dns-expected"
              data-testid="dns-expected-input"
              value={dnsExpectedValue}
              onChange={(e) => setDnsExpectedValue(e.target.value)}
              placeholder={
                dnsRecordType === "MX"
                  ? "10 mail.example.com"
                  : dnsRecordType === "TXT"
                    ? "v=spf1 -all"
                    : "e.g. 93.184.216.34"
              }
              className="mt-1.5 font-mono text-[13px]"
            />
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              {dnsRecordType === "MX" || dnsRecordType === "TXT"
                ? "Up while at least one record contains this value (case-insensitive)."
                : "Up while at least one record equals this value (case-insensitive)."}{" "}
              Empty = any healthy answer counts as up; resolved values are shown
              on the checks list.
            </p>
          </div>
        </>
      )}

      {type === "http" && (
        <div className="mb-4">
          <Label htmlFor="m-keyword" className="text-[13px]">
            Keyword{" "}
            <span className="text-muted-foreground">
              (optional, case sensitive)
            </span>
          </Label>
          <Input
            id="m-keyword"
            data-testid="monitor-keyword-input"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="e.g. 200 OK"
            className="mt-1.5 font-mono text-[13px]"
            aria-describedby="m-keyword-hint"
          />
          <p id="m-keyword-hint" className="mt-1.5 text-[12px] text-muted-foreground">
            The check fails if the response body{" "}
            {invertKeyword ? "contains" : "does not contain"} the keyword.
          </p>
          <label
            htmlFor="m-invert-keyword"
            className="mt-2.5 flex cursor-pointer items-center gap-2 text-[13px]"
          >
            <Checkbox
              id="m-invert-keyword"
              checked={invertKeyword}
              onCheckedChange={(v) => setInvertKeyword(v === true)}
            />
            Invert match (fail when the keyword IS present)
          </label>
        </div>
      )}

      {type === "websocket" && (
        <div className="mb-4">
          <Label className="text-[13px]">
            Request headers{" "}
            <span className="text-muted-foreground">(optional, max 15)</span>
          </Label>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Sent on the WebSocket upgrade request. Handshake headers
            (Connection, Upgrade, Sec-WebSocket-*) are managed automatically.
          </p>
          <div className="mt-2">
            <HeadersEditor rows={httpHeaders} onChange={setHttpHeaders} />
          </div>
        </div>
      )}

      {type === "http" && (
        <div className="mb-4">
          <p className="text-[13px] font-medium">
            Response assertions{" "}
            <span className="font-normal text-muted-foreground">(optional)</span>
          </p>
          <p className="mb-2 mt-1 text-[12px] text-muted-foreground">
            Evaluated after the status assertion on the final response (after
            redirects), in order. JSON paths support{" "}
            <code className="font-mono">$</code>,{" "}
            <code className="font-mono">.key</code>,{" "}
            <code className="font-mono">[0]</code> and{" "}
            <code className="font-mono">[&#39;key&#39;]</code>. Regexes scan the
            first 1 MiB of the body with a 100 ms timeout.
          </p>
          <HttpAssertionsEditor
            rows={assertions}
            onChange={setAssertions}
            errors={assertionErrors}
          />
          {assertionSizeError && (
            <p role="alert" className="mt-2 text-[12px] text-down-text">
              {assertionSizeError}
            </p>
          )}
        </div>
      )}

      {type === "http" && (
        <div className="mb-4">
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1"
            aria-expanded={advancedOpen}
            aria-controls="m-http-advanced"
            data-testid="advanced-http-toggle"
            onClick={() => setAdvancedOpen(!advancedOpen)}
          >
            <span className="inline-flex size-3.5 items-center justify-center" aria-hidden="true">
              {advancedOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </span>
            Advanced HTTP options
          </button>
          {advancedOpen && (
            <div id="m-http-advanced" className="mt-3 space-y-3 rounded-md border border-border p-3">
              <div>
                <Label htmlFor="m-http-method">Method</Label>
                <Select value={httpMethod} onValueChange={setHttpMethod}>
                  <SelectTrigger id="m-http-method" className="mt-1.5 w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["GET", "POST", "PUT", "PATCH", "HEAD", "OPTIONS", "DELETE"].map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Headers (max 15)</Label>
                <div className="mt-1.5">
                  <HeadersEditor rows={httpHeaders} onChange={setHttpHeaders} />
                </div>
              </div>

              <div>
                <Label htmlFor="m-http-body">Request body</Label>
                <textarea
                  id="m-http-body"
                  rows={4}
                  value={httpBody}
                  maxLength={8192}
                  disabled={httpMethod === "GET" || httpMethod === "HEAD"}
                  aria-describedby="m-http-body-hint"
                  className="mt-1.5 w-full rounded-md border border-input bg-background p-2 font-mono text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                  onChange={(e) => setHttpBody(e.target.value)}
                />
                <p id="m-http-body-hint" className="mt-1 text-xs text-muted-foreground">
                  Not allowed for GET/HEAD. Content-Type defaults to
                  application/json when the body parses as JSON, else text/plain;
                  charset=utf-8 — set a Content-Type header to override.
                </p>
              </div>

              <div>
                <Label htmlFor="m-http-expected-status">Expected status</Label>
                <Input
                  id="m-http-expected-status"
                  data-testid="http-expected-status-input"
                  value={httpExpectedStatus}
                  placeholder="2xx"
                  maxLength={200}
                  className="mt-1.5 w-full font-mono text-[13px] sm:w-56"
                  aria-describedby="m-http-expected-status-hint"
                  onChange={(e) => setHttpExpectedStatus(e.target.value)}
                />
                <p id="m-http-expected-status-hint" className="mt-1 text-xs text-muted-foreground">
                  Comma-separated: a code (200), a class (2xx), an inclusive
                  range (200-299) or a mix (204,301). Empty = 2xx.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {type === "push" && (
        <div className="mb-4 space-y-3.5 rounded-md border border-border bg-muted/25 p-3.5">
          <div>
            <p className="text-[13px] font-medium">Heartbeat schedule</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Leave the cron expression empty for simple interval + grace
              heartbeats. With a schedule, the monitor only goes down after an
              expected run is missed by the grace period.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
            <div className="min-w-0">
              <Label htmlFor="m-cron" className="text-[13px]">
                Cron schedule <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="m-cron"
                data-testid="push-cron-input"
                value={cronExpression}
                onChange={(e) => {
                  setCronExpression(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, cronExpression: [] }));
                }}
                placeholder="0 2 * * *"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={Boolean(cronError)}
                aria-describedby={cronError ? "m-cron-error" : "m-cron-help"}
                className="mt-1.5 font-mono text-[13px]"
              />
              <p id="m-cron-help" className="mt-1 text-[11.5px] text-muted-foreground">
                {CRON_SYNTAX_HELP}
              </p>
              {cronError && (
                <p id="m-cron-error" role="alert" className="mt-1.5 text-[12px] text-down-text">
                  {cronError}
                </p>
              )}
            </div>
            <div className="min-w-0">
              <Label htmlFor="m-cron-tz" className="text-[13px]">
                Timezone
              </Label>
              <Input
                id="m-cron-tz"
                data-testid="push-cron-tz-input"
                list="iana-timezones"
                value={cronTimezone}
                onChange={(e) => {
                  setCronTimezone(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, cronTimezone: [] }));
                }}
                placeholder="UTC"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={Boolean(tzError)}
                aria-describedby={tzError ? "m-cron-tz-error" : "m-cron-tz-help"}
                className="mt-1.5 font-mono text-[13px]"
              />
              <datalist id="iana-timezones">
                {["UTC", "Europe/Berlin", "Europe/Istanbul", "Europe/London", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Tokyo", "Asia/Singapore", "Australia/Sydney"].map((tz) => (
                  <option key={tz} value={tz} />
                ))}
              </datalist>
              <p id="m-cron-tz-help" className="mt-1 text-[11.5px] text-muted-foreground">
                IANA timezone, default UTC.
              </p>
              {tzError && (
                <p id="m-cron-tz-error" role="alert" className="mt-1.5 text-[12px] text-down-text">
                  {tzError}
                </p>
              )}
            </div>
          </div>

          {nextRun && (
            <div
              data-testid="push-next-run"
              className="flex flex-col gap-0.5 rounded-md border border-border bg-background/60 px-2.5 py-2 text-[12.5px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-2"
            >
              <span className="font-medium">Next expected run</span>
              <span className="break-words text-muted-foreground">{nextRun.label}</span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <Label htmlFor="m-grace" className="text-[13px]">
                Grace period <span className="text-muted-foreground">(seconds, optional)</span>
              </Label>
              <Input
                id="m-grace"
                data-testid="monitor-grace-input"
                type="number"
                min={0}
                max={86400}
                value={graceSeconds}
                onChange={(e) => setGraceSeconds(e.target.value)}
                placeholder={interval || "60"}
                aria-describedby="m-grace-hint"
                className="mt-1.5 w-full font-mono text-[13px] sm:w-32"
              />
              <p id="m-grace-hint" className="mt-1 text-[11.5px] text-muted-foreground">
                {cronTrim
                  ? `Tolerance after each expected run before the monitor is marked down (${graceSeconds ? `${graceSeconds}s` : `${interval || "60"}s default`}).`
                  : `Extra tolerance beyond the interval (${interval || "60"}s interval + ${graceSeconds ? `${graceSeconds}s` : `${interval || "60"}s default`} grace).`}
              </p>
              {fieldErrors.graceSeconds?.[0] && (
                <p role="alert" className="mt-1 text-[12px] text-down-text">
                  {fieldErrors.graceSeconds[0]}
                </p>
              )}
            </div>
            <div className="min-w-0">
              <Label htmlFor="m-max-run" className="text-[13px]">
                Max run duration <span className="text-muted-foreground">(seconds, optional)</span>
              </Label>
              <Input
                id="m-max-run"
                data-testid="push-max-run-input"
                type="number"
                min={1}
                max={86400}
                value={maxRunSeconds}
                onChange={(e) => setMaxRunSeconds(e.target.value)}
                placeholder={`${Number(interval || 60) + Number(graceSeconds || interval || 60)}`}
                aria-describedby="m-max-run-hint"
                className="mt-1.5 w-full font-mono text-[13px] sm:w-32"
              />
              <p id="m-max-run-hint" className="mt-1 text-[11.5px] text-muted-foreground">
                A started run (?event=start) with no finish ping within this
                window marks the monitor down. Default: interval + grace.
              </p>
              {fieldErrors.maxRunSeconds?.[0] && (
                <p role="alert" className="mt-1 text-[12px] text-down-text">
                  {fieldErrors.maxRunSeconds[0]}
                </p>
              )}
            </div>
          </div>

          <p className="text-[11.5px] text-muted-foreground">
            The interval below controls how often the worker re-evaluates the
            monitor and is also the default grace period.
          </p>
        </div>
      )}

      <div className="mb-4 flex gap-3">
        <div className="min-w-0 flex-1">
          <Label htmlFor="m-interval" className="text-[13px]">
            Interval
          </Label>
          <Select value={interval} onValueChange={setIntervalSec}>
            <SelectTrigger
              id="m-interval"
              data-testid="monitor-interval-select"
              className="mt-1.5 w-full font-mono text-[13px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONITOR_INTERVAL_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {type !== "push" && (
          <div className="min-w-0 flex-1">
            <Label htmlFor="m-timeout" className="text-[13px]">
              Timeout
            </Label>
            <Select value={timeout_} onValueChange={setTimeoutSec}>
              <SelectTrigger
                id="m-timeout"
                data-testid="monitor-timeout-select"
                className="mt-1.5 w-full font-mono text-[13px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONITOR_TIMEOUT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <div className="mb-4">
        <Label htmlFor="m-failure-threshold" className="text-[13px]">
          Retry / failure threshold
        </Label>
        <Input
          id="m-failure-threshold"
          data-testid="failure-threshold-input"
          type="number"
          min={1}
          max={10}
          required
          value={failureThreshold}
          onChange={(e) => setFailureThreshold(e.target.value)}
          className="mt-1.5 w-24 font-mono text-[13px]"
          aria-describedby="m-failure-threshold-hint"
        />
        <p id="m-failure-threshold-hint" className="mt-1 text-[11.5px] text-muted-foreground">
          Consecutive failed checks required before the monitor is marked down
          (1 = alert on the first failure; 3–5 recommended for flaky targets).
          {type !== "push" && Number(minFailedRegions) > 1
            ? " Applied per region when regional probes are enabled."
            : ""}
        </p>
      </div>

      {type !== "push" && (
        <div className="mb-4">
          <Label htmlFor="m-min-failed-regions" className="text-[13px]">
            Confirming regions
          </Label>
          <Input
            id="m-min-failed-regions"
            data-testid="min-failed-regions-input"
            type="number"
            min={1}
            max={10}
            required
            value={minFailedRegions}
            onChange={(e) => setMinFailedRegions(e.target.value)}
            className="mt-1.5 w-24 font-mono text-[13px]"
          />
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            How many distinct regions must be failing at the same time before
            this monitor goes down and opens an incident. 1 alerts on any
            region&apos;s failure; 2–3 avoids one-sided network false positives
            when you run workers with{" "}
            <code className="font-mono">PROBE_REGION</code> set. Each region
            uses the failure threshold above.
          </p>
        </div>
      )}

      <fieldset className="mb-4 rounded-md border border-border px-3 pt-2 pb-3">
        <legend className="px-1 text-[13px] font-medium">Response time degradation</legend>
        <p id="m-response-time-help" className="mb-3 text-[11.5px] text-muted-foreground">
          Optional. Mark the monitor degraded — and open a performance incident
          — when successful checks stay slower than the threshold for several
          consecutive checks. Slow checks still count as available for uptime.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="m-response-threshold-ms" className="text-[13px]">
              Slow threshold (ms)
            </Label>
            <Input
              id="m-response-threshold-ms"
              data-testid="response-time-threshold-input"
              type="number"
              min={50}
              max={60000}
              step={1}
              inputMode="numeric"
              value={responseTimeThresholdMs}
              onChange={(e) => setResponseTimeThresholdMs(e.target.value)}
              placeholder="Disabled (e.g. 1500)"
              aria-describedby="m-response-threshold-ms-help"
              className="mt-1.5 font-mono text-[13px]"
            />
            <p id="m-response-threshold-ms-help" className="mt-1 text-[11.5px] text-muted-foreground">
              Leave empty to disable. Allowed range 50–60,000 ms.
            </p>
          </div>
          <div>
            <Label htmlFor="m-response-threshold-consecutive" className="text-[13px]">
              Consecutive slow checks
            </Label>
            <Input
              id="m-response-threshold-consecutive"
              data-testid="response-time-consecutive-input"
              type="number"
              min={1}
              max={10}
              step={1}
              inputMode="numeric"
              value={responseTimeThresholdConsecutive}
              onChange={(e) => setResponseTimeThresholdConsecutive(e.target.value)}
              aria-describedby="m-response-threshold-consecutive-help"
              className="mt-1.5 w-24 font-mono text-[13px]"
            />
            <p id="m-response-threshold-consecutive-help" className="mt-1 text-[11.5px] text-muted-foreground">
              1–10 checks (default 3). A fast success restores the monitor to up.
            </p>
          </div>
        </div>
        {type === "push" && (
          <p className="mt-2.5 text-[11.5px] text-muted-foreground">
            Heartbeat monitors do not measure response time, so this setting is
            ignored for them.
          </p>
        )}
      </fieldset>

      <div className="mb-6 rounded-lg border border-border p-4">
        <p className="text-[13px] font-medium">Alert reminders &amp; escalation</p>
        <p className="mt-1 mb-3 text-[12px] text-muted-foreground">
          Re-notify unacknowledged incidents at a fixed interval; stops immediately on acknowledge or resolve.
          The escalation channel is notified with the first reminder. Snoozed monitors skip reminders until
          the snooze expires.
        </p>
        <div className="mb-4 flex flex-wrap gap-3">
          <div className="min-w-[150px] flex-1">
            <Label htmlFor="m-alert-reminder" className="text-[13px]">
              Reminder frequency (minutes)
            </Label>
            <Input
              id="m-alert-reminder"
              data-testid="reminder-minutes-input"
              type="number"
              min={1}
              max={1440}
              value={alertReminderMinutes}
              onChange={(e) => setAlertReminderMinutes(e.target.value)}
              placeholder="Off"
              className="mt-1.5 w-full font-mono text-[13px]"
            />
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              Leave empty = off (1–1440 minutes).
            </p>
          </div>
          <div className="min-w-[120px] flex-1">
            <Label htmlFor="m-max-reminders" className="text-[13px]">
              Max reminders
            </Label>
            <Input
              id="m-max-reminders"
              data-testid="max-reminders-input"
              type="number"
              min={1}
              max={10}
              value={maxReminders}
              onChange={(e) => setMaxReminders(e.target.value)}
              className="mt-1.5 w-full font-mono text-[13px]"
            />
            <p className="mt-1 text-[11.5px] text-muted-foreground">1–10 (default 3).</p>
          </div>
        </div>
        <div>
          <Label htmlFor="m-escalation-channel" className="text-[13px]">
            Escalation channel <span className="text-muted-foreground">(optional)</span>
          </Label>
          <Select value={escalationChannelId} onValueChange={setEscalationChannelId}>
            <SelectTrigger
              id="m-escalation-channel"
              data-testid="escalation-channel-select"
              className="mt-1.5 w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_ESCALATION_CHANNEL}>No escalation channel</SelectItem>
              {channels.map((channel) => (
                <SelectItem key={channel.id} value={channel.id}>
                  <span className="mr-1.5 text-[10.5px] uppercase text-muted-foreground">{channel.type}</span>
                  {channel.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            Notified in addition to the monitor&apos;s channels with the first reminder (requires a reminder interval).
          </p>
        </div>
      </div>

      <h2 className="mb-4 text-[13px] font-medium">Notifications</h2>
      <p className="-mt-2 mb-4 text-[12px] text-muted-foreground">
        Sent when an incident opens and when it resolves. Manage destinations in{" "}
        <a href="/settings/channels" className="underline underline-offset-4">
          Notification channels
        </a>
        .
      </p>

      <div className="mb-6">
        <Label id="m-channels-label" className="text-[13px]">Channels</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="mt-1.5 w-full justify-between font-normal"
              data-testid="channel-select-trigger"
              aria-labelledby="m-channels-label m-channels-value"
            >
              <span id="m-channels-value" className="truncate">
                {channelTriggerLabel()}
              </span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-64" align="start">
            <DropdownMenuLabel>Notification channels</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {channels.length === 0 ? (
              <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground">
                No channels yet — create one under Notification channels.
              </p>
            ) : (
              channels.map((channel) => (
                <DropdownMenuCheckboxItem
                  key={channel.id}
                  checked={channelIds.includes(channel.id)}
                  onCheckedChange={(checked) =>
                    toggleChannel(channel.id, checked === true)
                  }
                  onSelect={(e) => e.preventDefault()}
                >
                  <span className="mr-2 text-[11px] uppercase text-muted-foreground">
                    {channel.type}
                  </span>
                  {channel.name}
                </DropdownMenuCheckboxItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {legacyEmail && (
        <div className="mb-4">
          <Label htmlFor="m-notify-email" className="text-[13px]">
            Legacy notification e-mail{" "}
            <span className="text-muted-foreground">
              (per-monitor, still delivered)
            </span>
          </Label>
          <Input
            id="m-notify-email"
            type="email"
            value={notifyEmail}
            onChange={(e) => setNotifyEmail(e.target.value)}
            placeholder="alerts@example.com"
            className="mt-1.5 font-mono text-[13px]"
          />
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            Old per-monitor field — consider migrating to a channel. Leave empty
            to clear it.
          </p>
        </div>
      )}

      {legacySlack && (
        <div className="mb-4">
          <Label htmlFor="m-slack-webhook" className="text-[13px]">
            Legacy Slack webhook URL{" "}
            <span className="text-muted-foreground">
              (per-monitor, still delivered)
            </span>
          </Label>
          <Input
            id="m-slack-webhook"
            type="url"
            value={slackWebhookUrl}
            onChange={(e) => setSlackWebhookUrl(e.target.value)}
            placeholder="https://hooks.slack.com/services/T000/B000/XXXX"
            className="mt-1.5 font-mono text-[13px]"
          />
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            Old per-monitor field — consider migrating to a channel. Leave empty
            to clear it.
          </p>
        </div>
      )}

      {legacyTelegram && (
        <div className="mb-6">
          <Label htmlFor="m-telegram-chat" className="text-[13px]">
            Legacy Telegram chat ID{" "}
            <span className="text-muted-foreground">
              (per-monitor, still delivered)
            </span>
          </Label>
          <Input
            id="m-telegram-chat"
            value={telegramChatId}
            onChange={(e) => setTelegramChatId(e.target.value)}
            placeholder="-1001234567890"
            className="mt-1.5 font-mono text-[13px]"
          />
          {telegramEnabled === false && (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Telegram is currently disabled on this server — the bot token
              (TELEGRAM_BOT_TOKEN) is not set.
            </p>
          )}
        </div>
      )}

      {formError && (
        <p
          role="alert"
          className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive"
        >
          {formError}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="ghost" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create monitor"}
        </Button>
      </div>
    </form>
  );
}
