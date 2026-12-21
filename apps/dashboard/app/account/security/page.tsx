import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getAccountProfile } from "@/lib/account";
import { TwoFactorSettings, type TwoFactorStatus } from "./two-factor-settings";

export const dynamic = "force-dynamic";

export default async function AccountSecurityPage() {
  const account = await getAccountProfile();
  if (!account) redirect("/login");

  const res = await apiFetch("/v1/auth/2fa/status");
  const raw = res.ok
    ? ((await res.json().catch(() => null)) as Partial<TwoFactorStatus> | null)
    : null;
  const status: TwoFactorStatus = {
    enabled: raw?.enabled === true,
    enabledAt: typeof raw?.enabledAt === "string" ? raw.enabledAt : null,
    recoveryCodesRemaining:
      typeof raw?.recoveryCodesRemaining === "number" && raw.recoveryCodesRemaining >= 0
        ? raw.recoveryCodesRemaining
        : 0,
    hasPassword: typeof raw?.hasPassword === "boolean" ? raw.hasPassword : account.hasPassword,
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[18px] font-semibold">Security</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Protect your account with a second sign-in step.
        </p>
      </div>
      <TwoFactorSettings initialStatus={status} />
    </section>
  );
}
