/**
 * Pure helpers for the status-page subscriber admin UI (search/filter/
 * pagination query strings, date formatting, page math, error mapping).
 * Kept free of React/Next imports so they are unit-testable with Vitest.
 */

export type SubscriberStatus = "confirmed" | "pending" | "unsubscribed";
export type SubscriberStatusFilter = SubscriberStatus | "all";

export interface StatusPageSubscriber {
  id: string;
  statusPageId: string;
  email: string;
  status: SubscriberStatus;
  confirmedAt: string | null;
  unsubscribedAt: string | null;
  createdAt: string;
}

export interface SubscriberCounts {
  all: number;
  confirmed: number;
  pending: number;
  unsubscribed: number;
}

export interface SubscribersResponse {
  items: StatusPageSubscriber[];
  total: number;
  counts: SubscriberCounts;
  status: SubscriberStatusFilter;
  q: string | null;
  limit: number;
  offset: number;
}

export const SUBSCRIBERS_PAGE_SIZE = 25;

export function buildSubscribersQuery(input: {
  status?: SubscriberStatusFilter;
  q?: string;
  page?: number;
}): string {
  const params = new URLSearchParams();
  const status = input.status ?? "all";
  if (status !== "all") params.set("status", status);
  const q = input.q?.trim();
  if (q) params.set("q", q);
  const page = Math.max(0, input.page ?? 0);
  params.set("limit", String(SUBSCRIBERS_PAGE_SIZE));
  params.set("offset", String(page * SUBSCRIBERS_PAGE_SIZE));
  return params.toString();
}

export function buildExportPath(
  pageId: string,
  input: { status?: SubscriberStatusFilter; q?: string } = {},
): string {
  const params = new URLSearchParams();
  if (input.status && input.status !== "all") params.set("status", input.status);
  const q = input.q?.trim();
  if (q) params.set("q", q);
  const qs = params.toString();
  return `/api/status-pages/${encodeURIComponent(pageId)}/subscribers/export${qs ? `?${qs}` : ""}`;
}

export function subscribersPageCount(total: number, pageSize = SUBSCRIBERS_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}

export function subscriberRange(
  total: number,
  page: number,
  pageSize = SUBSCRIBERS_PAGE_SIZE,
): { from: number; to: number } {
  if (total <= 0) return { from: 0, to: 0 };
  const from = Math.min(total, page * pageSize + 1);
  const to = Math.min(total, (page + 1) * pageSize);
  return { from, to };
}

export function formatSubscriberDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Compact YYYY-MM-DD (UTC) for dense table cells. */
export function formatSubscriberDay(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().slice(0, 10);
}

export function subscriberStatusLabel(status: SubscriberStatus): string {
  if (status === "confirmed") return "Confirmed";
  if (status === "pending") return "Pending";
  return "Unsubscribed";
}

export function subscriberStatusBadgeClass(status: SubscriberStatus): string {
  if (status === "confirmed") return "border-up/30 bg-up/10 text-up-text";
  if (status === "pending") return "border-pending/30 bg-pending/10 text-pending-text";
  return "border-border bg-muted/60 text-muted-foreground";
}

/** Human-friendly message for API error codes (never shows raw SMTP details). */
export function subscriberActionError(code: string | undefined): string {
  switch (code) {
    case "forbidden":
      return "You need owner or admin access for this action.";
    case "not_found":
      return "This subscriber no longer exists. Refresh the list.";
    case "rate_limited":
      return "Too many confirmation e-mails for this subscriber. Try again in a few minutes.";
    case "email_suppressed":
      return "This address is on the suppression list. Remove it in Settings → E-mail first.";
    case "smtp_not_configured":
      return "E-mail is disabled on this server (SMTP_HOST is not set).";
    case "statuspage_url_not_configured":
      return "STATUSPAGE_PUBLIC_URL is not set, so confirmation links cannot be sent.";
    case "already_confirmed":
      return "This subscriber has already confirmed.";
    case "unsubscribed":
      return "This subscriber has unsubscribed. Ask them to subscribe again.";
    case "hard_bounce":
    case "soft_bounce":
    case "auth_failed":
    case "connection_failed":
    case "delivery_failed":
      return "The SMTP server could not deliver the message. Check server e-mail settings.";
    default:
      return "Something went wrong. Please try again.";
  }
}

export function emailTestError(code: string | undefined): string {
  switch (code) {
    case "smtp_not_configured":
      return "E-mail is disabled on this server. Set SMTP_HOST and restart the API.";
    case "auth_failed":
      return "SMTP authentication failed. Check SMTP_USER and SMTP_PASS.";
    case "connection_failed":
      return "Could not connect to the SMTP server. Check SMTP_HOST, SMTP_PORT and TLS settings.";
    case "hard_bounce":
    case "soft_bounce":
      return "The SMTP server rejected the test message. Check the recipient address and SMTP settings.";
    case "not_found":
      return "Your account could not be loaded. Refresh and try again.";
    default:
      return "Could not send the test e-mail. Check the API logs for details.";
  }
}
