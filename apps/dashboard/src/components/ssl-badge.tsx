import { cn } from "@staysgreen/ui";

const DAY_MS = 86_400_000;

/**
 * "Expires in N days" pill for ssl certificates and whois domains. Green while
 * valid and outside the reminder window, amber inside it, red once expired.
 */
export function SslBadge({
  sslExpiresAt,
  reminderDays,
  subject = "certificate",
  className,
}: {
  sslExpiresAt: string | null;
  reminderDays: number | null;
  /** What the expiry applies to (default certificate). */
  subject?: "certificate" | "domain";
  className?: string;
}) {
  if (!sslExpiresAt) return null;

  const expiry = new Date(sslExpiresAt).getTime();
  if (Number.isNaN(expiry)) return null;

  const daysLeft = Math.ceil((expiry - Date.now()) / DAY_MS);
  const expired = daysLeft <= 0;
  const warn = !expired && reminderDays != null && daysLeft <= reminderDays;
  const label = expired ? `${subject} expired` : `expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`;
  const tone = expired
    ? "border-down/20 bg-down/10 text-down-text"
    : warn
      ? "border-pending/20 bg-pending/10 text-pending-text"
      : "border-up/20 bg-up/10 text-up-text";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
        tone,
        className,
      )}
      title={`${subject === "domain" ? "Domain" : "Certificate"} expiry: ${new Date(sslExpiresAt).toUTCString()}`}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", expired ? "bg-down" : warn ? "bg-pending" : "bg-up")}
      />
      {label}
    </span>
  );
}
