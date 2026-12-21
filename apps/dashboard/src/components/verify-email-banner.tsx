"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MailWarning } from "lucide-react";

/**
 * Non-blocking reminder shown under the top bar while the signed-in account's
 * e-mail is unverified. Hidden on the verify-email page itself.
 */
export function VerifyEmailBanner() {
  const pathname = usePathname();
  if (pathname === "/verify-email" || pathname?.startsWith("/verify-email/")) return null;

  return (
    <div data-testid="verify-email-banner" className="border-t border-border bg-pending/10">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5 text-[12px] sm:px-4">
        <p className="flex items-center gap-1.5 text-pending-text">
          <MailWarning className="size-3.5 shrink-0" aria-hidden />
          Your e-mail address is not verified yet.
        </p>
        <Link
          href="/verify-email"
          className="rounded-sm font-medium text-pending-text underline underline-offset-2 hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          Verify e-mail
        </Link>
      </div>
    </div>
  );
}
