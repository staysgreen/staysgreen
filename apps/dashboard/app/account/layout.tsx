import { redirect } from "next/navigation";
import { getAccountProfile } from "@/lib/account";
import { AccountNav } from "./account-nav";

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
        <p className="mt-2 text-[13px] text-muted-foreground">
          Signed in as <span className="font-mono">{account.email}</span>
        </p>
      </header>
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8">
        <aside>
          <AccountNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
