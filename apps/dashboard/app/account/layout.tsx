import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@staysgreen/ui";
import { getAccountProfile } from "@/lib/account";
import { AccountNav } from "./account-nav";

export const metadata: Metadata = {
  title: "Account",
};

export const dynamic = "force-dynamic";

/**
 * Account settings are scoped to the signed-in user, not the active workspace;
 * workspace configuration lives under /settings instead.
 */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const account = await getAccountProfile();
  if (!account) redirect("/login");

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 md:py-10">
      <header className="mb-6">
        <h1 className="text-[22px] font-semibold leading-none">Account</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
          <span>
            Signed in as <span className="font-mono text-foreground">{account.email}</span>
          </span>
          {account.emailVerified ? (
            <Badge variant="outline" className="text-[11px] text-up-text" data-testid="email-verified-badge">
              Verified
            </Badge>
          ) : (
            <span className="inline-flex items-center gap-2">
              <Badge variant="outline" className="text-[11px] text-pending-text" data-testid="email-unverified-badge">
                Unverified
              </Badge>
              <Link
                href="/verify-email"
                className="rounded-sm text-[12.5px] font-medium text-foreground underline underline-offset-2 hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                Verify e-mail
              </Link>
            </span>
          )}
        </div>
      </header>
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8">
        <aside className="min-w-0">
          <AccountNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
