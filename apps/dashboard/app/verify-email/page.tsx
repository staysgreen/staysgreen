import { getAccountProfile } from "@/lib/account";
import { getPublicFeatures } from "@/lib/features";
import { AuthShell } from "@/components/auth-shell";
import { VerifyEmailStatus } from "./verify-email-status";
import { VerifyEmailToken } from "./verify-email-token";

export const dynamic = "force-dynamic";

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const token = (await searchParams).token?.trim() || null;
  const [account, features] = await Promise.all([getAccountProfile(), getPublicFeatures()]);

  return (
    <AuthShell>
      {token ? (
        <VerifyEmailToken
          token={token}
          accountEmail={account?.email ?? null}
          emailAvailable={features.email}
        />
      ) : (
        <VerifyEmailStatus account={account} emailAvailable={features.email} />
      )}
    </AuthShell>
  );
}
